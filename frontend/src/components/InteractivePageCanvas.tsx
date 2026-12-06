import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Circle,
  Crop,
  Eraser,
  Highlighter,
  ImagePlus,
  Link2,
  Minus,
  MousePointer,
  Pencil,
  PenTool,
  Plus,
  QrCode,
  Square,
  Stamp,
  Strikethrough,
  TextCursorInput,
  Trash2,
  Type,
  Underline,
  X,
} from 'lucide-react';
import { pdfxApi } from '../api/client';
import { renderPdfPageToCanvas } from '../utils/pdfjs';
import type {
  CanvasTool,
  DocumentManifest,
  DraftOverlayItem,
  DraftRedactionBox,
  FormBuilderTool,
  FormFieldInfo,
  StudioMode,
  TextSpanInfo,
} from '../types/pdfx';

interface InteractivePageCanvasProps {
  manifest: DocumentManifest;
  pdfDoc: PDFDocumentProxy | null;
  activePageIndex: number;
  onSelectPage: (index: number) => void;
  studioMode: StudioMode;

  // Canvas Mode state
  canvasTool: CanvasTool;
  onChangeCanvasTool: (tool: CanvasTool) => void;
  activeColor: string;
  onChangeActiveColor: (hex: string) => void;
  stampPreset: { label: string; sublabel: string; color: string };
  draftOverlays: DraftOverlayItem[];
  onChangeDraftOverlays: React.Dispatch<React.SetStateAction<DraftOverlayItem[]>>;
  selectedOverlayId: string | null;
  onSelectOverlayId: (id: string | null) => void;
  onCommitDraftOverlays: () => void;
  onOpenSignaturePad: () => void;

  // Existing Text Span Editing
  pageSpans: TextSpanInfo[];
  loadingSpans: boolean;
  onEditTextSpan: (payload: {
    page_index: number;
    nx: number;
    ny: number;
    nw: number;
    nh: number;
    original_text: string;
    new_text: string;
    font_name: 'helv' | 'tiro' | 'cour';
    font_size: number;
    bold: boolean;
    italic: boolean;
    color_hex: string;
    fill_bg_hex: string;
  }) => Promise<void>;

  // Visual Crop Margins
  cropMargins: { left_pt: number; top_pt: number; right_pt: number; bottom_pt: number };

  // AcroForm Mode state
  formTool: FormBuilderTool;
  onChangeFormTool: (tool: FormBuilderTool) => void;
  dirtyFormValues: Record<string, string | boolean>;
  onChangeDirtyFormValue: (field: FormFieldInfo, val: string | boolean) => void;
  selectedFieldXref: number | null;
  onSelectFieldXref: (xref: number | null) => void;
  onSaveDirtyForms: () => void;
  onRequestCreateFieldAtRect: (rect: { nx: number; ny: number; nw: number; nh: number }) => void;

  // Redact Mode state
  redactionBoxes: DraftRedactionBox[];
  onChangeRedactionBoxes: React.Dispatch<React.SetStateAction<DraftRedactionBox[]>>;
  redactionLabel: string;
  redactionFillHex: string;

  busy: boolean;
}

export const InteractivePageCanvas: React.FC<InteractivePageCanvasProps> = ({
  manifest,
  pdfDoc,
  activePageIndex,
  onSelectPage,
  studioMode,
  canvasTool,
  onChangeCanvasTool,
  activeColor,
  onChangeActiveColor,
  stampPreset,
  draftOverlays,
  onChangeDraftOverlays,
  selectedOverlayId,
  onSelectOverlayId,
  onCommitDraftOverlays,
  onOpenSignaturePad,
  pageSpans,
  loadingSpans,
  onEditTextSpan,
  cropMargins,
  formTool,
  onChangeFormTool,
  dirtyFormValues,
  onChangeDirtyFormValue,
  selectedFieldXref,
  onSelectFieldXref,
  onSaveDirtyForms,
  onRequestCreateFieldAtRect,
  redactionBoxes,
  onChangeRedactionBoxes,
  redactionLabel,
  redactionFillHex,
  busy,
}) => {
  const [zoom, setZoom] = useState(0.85);
  const [sheetSize, setSheetSize] = useState({ widthPx: 520, heightPx: 673 });
  const stageScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const computeFit = () => {
      const el = stageScrollRef.current;
      if (!el || !pageInfo) return;
      const availW = el.clientWidth - 52;
      if (availW > 160) {
        const fitZ = Math.max(0.42, Math.min(1.25, availW / Math.max(pageInfo.width_pt, 1)));
        setZoom(Math.round(fitZ * 100) / 100);
      }
    };
    computeFit();
    const timer = setTimeout(computeFit, 80);
    return () => clearTimeout(timer);
  }, [manifest.doc_id]);
  const [cursorPt, setCursorPt] = useState<{ x: number; y: number } | null>(null);

  // Dragging marquee to create new item / field / redaction
  const [dragRect, setDragRect] = useState<{
    startX: number;
    startY: number;
    curX: number;
    curY: number;
  } | null>(null);

  // Active freehand ink stroke points [[nx, ny], ...]
  const [activeInkPoints, setActiveInkPoints] = useState<number[][] | null>(null);

  // Moving or resizing existing DraftOverlayItem
  const [itemDrag, setItemDrag] = useState<{
    id: string;
    mode: 'move' | 'resize';
    startClientX: number;
    startClientY: number;
    origNx: number;
    origNy: number;
    origNw: number;
    origNh: number;
    origPoints?: number[][];
  } | null>(null);

  // Selected existing PDF text span for surgical inline editing
  const [editingSpan, setEditingSpan] = useState<{
    span: TextSpanInfo;
    newText: string;
    fontName: 'helv' | 'tiro' | 'cour';
    fontSize: number;
    bold: boolean;
    italic: boolean;
    colorHex: string;
    bgHex: string;
  } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const imageUploadRef = useRef<HTMLInputElement | null>(null);

  const pageInfo = manifest.pages[activePageIndex] || manifest.pages[0];

  useEffect(() => {
    setEditingSpan(null);
  }, [activePageIndex, manifest.revision, studioMode, canvasTool]);

  useEffect(() => {
    let cancelled = false;
    const render = async () => {
      if (!pdfDoc || !canvasRef.current || !pageInfo) return;
      try {
        const dims = await renderPdfPageToCanvas(
          pdfDoc,
          pageInfo.number,
          canvasRef.current,
          zoom,
          renderTaskRef
        );
        if (!cancelled) {
          setSheetSize(dims);
        }
      } catch {
        // Ignore cancelled render task
      }
    };
    void render();
    return () => {
      cancelled = true;
    };
  }, [pdfDoc, pageInfo?.number, zoom, manifest.revision]);

  // Handle moving/resizing draft overlay items
  useEffect(() => {
    if (!itemDrag) return;
    const handleMove = (e: PointerEvent) => {
      const dxNorm = (e.clientX - itemDrag.startClientX) / Math.max(sheetSize.widthPx, 1);
      const dyNorm = (e.clientY - itemDrag.startClientY) / Math.max(sheetSize.heightPx, 1);
      onChangeDraftOverlays((prev) =>
        prev.map((it) => {
          if (it.id !== itemDrag.id) return it;
          if (itemDrag.mode === 'move') {
            const nextNx = Math.max(0, Math.min(1 - it.nw, itemDrag.origNx + dxNorm));
            const nextNy = Math.max(0, Math.min(1 - it.nh, itemDrag.origNy + dyNorm));
            const actualDx = nextNx - itemDrag.origNx;
            const actualDy = nextNy - itemDrag.origNy;
            return {
              ...it,
              nx: nextNx,
              ny: nextNy,
              points: itemDrag.origPoints
                ? itemDrag.origPoints.map(([px, py]) => [
                    Math.max(0, Math.min(1, px + actualDx)),
                    Math.max(0, Math.min(1, py + actualDy)),
                  ])
                : it.points,
            };
          }
          return {
            ...it,
            nw: Math.max(0.03, Math.min(1 - it.nx, itemDrag.origNw + dxNorm)),
            nh: Math.max(0.02, Math.min(1 - it.ny, itemDrag.origNh + dyNorm)),
          };
        })
      );
    };
    const handleUp = () => setItemDrag(null);
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [itemDrag, sheetSize.widthPx, sheetSize.heightPx, onChangeDraftOverlays]);

  const toNormPoint = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = overlayRef.current!;
    const r = el.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(r.width, 1)));
    const ny = Math.max(0, Math.min(1, (e.clientY - r.top) / Math.max(r.height, 1)));
    return { nx, ny };
  };

  const isInkMode = studioMode === 'canvas' && canvasTool === 'ink';

  const isMarqueeMode =
    studioMode === 'redact' ||
    (studioMode === 'forms' && formTool !== 'inspect') ||
    (studioMode === 'canvas' &&
      [
        'add-text',
        'highlight',
        'underline',
        'strikeout',
        'rect',
        'ellipse',
        'stamp',
        'qr',
        'link',
      ].includes(canvasTool));

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.target !== overlayRef.current) return;
    onSelectOverlayId(null);
    if (isInkMode) {
      e.currentTarget.setPointerCapture(e.pointerId);
      const { nx, ny } = toNormPoint(e);
      setActiveInkPoints([[nx, ny]]);
      return;
    }
    if (!isMarqueeMode) return;
    const { nx, ny } = toNormPoint(e);
    setDragRect({ startX: nx, startY: ny, curX: nx, curY: ny });
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!overlayRef.current || !pageInfo) return;
    const { nx, ny } = toNormPoint(e);
    setCursorPt({
      x: Math.round(nx * pageInfo.width_pt * 10) / 10,
      y: Math.round(ny * pageInfo.height_pt * 10) / 10,
    });
    if (activeInkPoints) {
      setActiveInkPoints((prev) => (prev ? [...prev, [nx, ny]] : null));
      return;
    }
    if (dragRect) {
      setDragRect((prev) => (prev ? { ...prev, curX: nx, curY: ny } : null));
    }
  };

  const handleStagePointerUp = () => {
    if (activeInkPoints) {
      const pts = activeInkPoints;
      setActiveInkPoints(null);
      if (pts.length < 2) return;
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      const id = `ink-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const item: DraftOverlayItem = {
        id,
        kind: 'ink',
        page_index: activePageIndex,
        nx: minX,
        ny: minY,
        nw: Math.max(0.015, maxX - minX),
        nh: Math.max(0.015, maxY - minY),
        text: 'Freehand Ink',
        sublabel: '',
        points: pts,
        font_family: 'helv',
        font_size: 12,
        bold: false,
        italic: false,
        color_hex: activeColor,
        fill_hex: null,
        stroke_width: 2.5,
        opacity: 1,
        rotation: 0,
        data_url: '',
      };
      onChangeDraftOverlays((prev) => [...prev, item]);
      onSelectOverlayId(id);
      return;
    }
    if (!dragRect) return;
    const x0 = Math.min(dragRect.startX, dragRect.curX);
    const y0 = Math.min(dragRect.startY, dragRect.curY);
    let nw = Math.abs(dragRect.curX - dragRect.startX);
    let nh = Math.abs(dragRect.curY - dragRect.startY);
    setDragRect(null);

    if (studioMode === 'redact') {
      if (nw < 0.01 || nh < 0.008) return;
      const newBox: DraftRedactionBox = {
        id: `red-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        page_index: activePageIndex,
        nx: x0,
        ny: y0,
        nw,
        nh,
        overlay_text: redactionLabel,
        fill_hex: redactionFillHex,
        text_hex: '#FFFFFF',
      };
      onChangeRedactionBoxes((prev) => [...prev, newBox]);
      return;
    }

    if (studioMode === 'forms' && formTool !== 'inspect') {
      if (nw < 0.02) nw = formTool === 'draw-checkbox' ? 0.032 : 0.28;
      if (nh < 0.015) {
        nh =
          formTool === 'draw-checkbox'
            ? 0.025
            : formTool === 'draw-textarea'
            ? 0.09
            : 0.034;
      }
      onRequestCreateFieldAtRect({
        nx: Math.min(x0, 1 - nw),
        ny: Math.min(y0, 1 - nh),
        nw,
        nh,
      });
      return;
    }

    if (studioMode === 'canvas') {
      const id = `ov-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      if (canvasTool === 'add-text') {
        if (nw < 0.04) nw = 0.34;
        if (nh < 0.02) nh = 0.045;
        const item: DraftOverlayItem = {
          id,
          kind: 'text',
          page_index: activePageIndex,
          nx: Math.min(x0, 1 - nw),
          ny: Math.min(y0, 1 - nh),
          nw,
          nh,
          text: 'Double-click or edit in Inspector',
          sublabel: '',
          font_family: 'helv',
          font_size: 13,
          bold: false,
          italic: false,
          color_hex: activeColor,
          fill_hex: null,
          stroke_width: 1.5,
          opacity: 1,
          rotation: 0,
          data_url: '',
        };
        onChangeDraftOverlays((prev) => [...prev, item]);
        onSelectOverlayId(id);
      } else if (canvasTool === 'stamp') {
        if (nw < 0.05) nw = 0.26;
        if (nh < 0.03) nh = 0.068;
        const item: DraftOverlayItem = {
          id,
          kind: 'stamp',
          page_index: activePageIndex,
          nx: Math.min(x0, 1 - nw),
          ny: Math.min(y0, 1 - nh),
          nw,
          nh,
          text: stampPreset.label,
          sublabel: stampPreset.sublabel,
          font_family: 'helv',
          font_size: 16,
          bold: true,
          italic: false,
          color_hex: stampPreset.color,
          fill_hex: null,
          stroke_width: 2,
          opacity: 0.92,
          rotation: 0,
          data_url: '',
        };
        onChangeDraftOverlays((prev) => [...prev, item]);
        onSelectOverlayId(id);
      } else if (canvasTool === 'qr') {
        if (nw < 0.04) nw = 0.16;
        if (nh < 0.04) nh = 0.125;
        const defaultUrl = 'https://github.com/AsimAftab/PDFX';
        const item: DraftOverlayItem = {
          id,
          kind: 'qr',
          page_index: activePageIndex,
          nx: Math.min(x0, 1 - nw),
          ny: Math.min(y0, 1 - nh),
          nw,
          nh,
          text: defaultUrl,
          sublabel: '',
          url: defaultUrl,
          font_family: 'helv',
          font_size: 10,
          bold: false,
          italic: false,
          color_hex: '#0A0A0A',
          fill_hex: null,
          stroke_width: 1,
          opacity: 1,
          rotation: 0,
          data_url: '',
        };
        onChangeDraftOverlays((prev) => [...prev, item]);
        onSelectOverlayId(id);
        void pdfxApi.getQrPreviewDataUrl(defaultUrl, '#0A0A0A').then((dataUrl) => {
          onChangeDraftOverlays((prev) =>
            prev.map((x) => (x.id === id ? { ...x, data_url: dataUrl } : x))
          );
        });
      } else if (canvasTool === 'link') {
        if (nw < 0.04) nw = 0.28;
        if (nh < 0.02) nh = 0.038;
        const item: DraftOverlayItem = {
          id,
          kind: 'link',
          page_index: activePageIndex,
          nx: Math.min(x0, 1 - nw),
          ny: Math.min(y0, 1 - nh),
          nw,
          nh,
          text: 'Open Link ↗',
          sublabel: '',
          url: 'https://example.com',
          font_family: 'helv',
          font_size: 11,
          bold: true,
          italic: false,
          color_hex: activeColor,
          fill_hex: null,
          stroke_width: 1,
          opacity: 1,
          rotation: 0,
          data_url: '',
        };
        onChangeDraftOverlays((prev) => [...prev, item]);
        onSelectOverlayId(id);
      } else if (
        ['highlight', 'underline', 'strikeout', 'rect', 'ellipse'].includes(canvasTool)
      ) {
        if (nw < 0.015 || nh < 0.008) return;
        const item: DraftOverlayItem = {
          id,
          kind: canvasTool as DraftOverlayItem['kind'],
          page_index: activePageIndex,
          nx: x0,
          ny: y0,
          nw,
          nh,
          text: '',
          sublabel: '',
          font_family: 'helv',
          font_size: 12,
          bold: false,
          italic: false,
          color_hex: canvasTool === 'highlight' && activeColor === '#0F172A' ? '#FACC15' : activeColor,
          fill_hex: null,
          stroke_width: 2,
          opacity: canvasTool === 'highlight' ? 0.42 : 1,
          rotation: 0,
          data_url: '',
        };
        onChangeDraftOverlays((prev) => [...prev, item]);
        onSelectOverlayId(id);
      }
    }
  };

  const handleInsertUploadedImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      const id = `img-${Date.now()}`;
      const item: DraftOverlayItem = {
        id,
        kind: 'image',
        page_index: activePageIndex,
        nx: 0.25,
        ny: 0.25,
        nw: 0.34,
        nh: 0.18,
        text: file.name,
        sublabel: '',
        font_family: 'helv',
        font_size: 12,
        bold: false,
        italic: false,
        color_hex: activeColor,
        fill_hex: null,
        stroke_width: 1,
        opacity: 1,
        rotation: 0,
        data_url: reader.result,
      };
      onChangeDraftOverlays((prev) => [...prev, item]);
      onSelectOverlayId(id);
      onChangeCanvasTool('select');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const pageFields = manifest.fields.filter((f) => f.page_index === activePageIndex);
  const pageOverlays = draftOverlays.filter((it) => it.page_index === activePageIndex);
  const pageRedactions = redactionBoxes.filter((b) => b.page_index === activePageIndex);
  const dirtyFormCount = Object.keys(dirtyFormValues).length;

  return (
    <section className="stage-pane">
      {/* CONTEXTUAL STAGE TOOLBAR */}
      <div className="stage-toolbar">
        <div className="tool-cluster">
          {studioMode === 'canvas' && (
            <>
              <button
                className={`tool-btn ${canvasTool === 'select' ? 'active' : ''}`}
                onClick={() => onChangeCanvasTool('select')}
                title="Select & Move Overlays"
              >
                <MousePointer size={13} /> Select
              </button>
              <button
                className={`tool-btn ${canvasTool === 'edit-text' ? 'active' : ''}`}
                onClick={() => onChangeCanvasTool('edit-text')}
                title="Click any existing PDF text line to rewrite it in-place"
              >
                <TextCursorInput size={13} /> Edit PDF Text
              </button>
              <button
                className={`tool-btn ${canvasTool === 'add-text' ? 'active' : ''}`}
                onClick={() => onChangeCanvasTool('add-text')}
              >
                <Type size={13} /> Add Text
              </button>
              <button
                className={`tool-btn ${canvasTool === 'ink' ? 'active' : ''}`}
                onClick={() => onChangeCanvasTool('ink')}
                title="Freehand Vector Ink Pen"
              >
                <Pencil size={13} /> Ink Pen
              </button>
              <button
                className={`tool-btn ${canvasTool === 'highlight' ? 'active' : ''}`}
                onClick={() => {
                  onChangeCanvasTool('highlight');
                  onChangeActiveColor('#FACC15');
                }}
              >
                <Highlighter size={13} /> Highlight
              </button>
              <button
                className={`tool-btn ${canvasTool === 'underline' ? 'active' : ''}`}
                onClick={() => onChangeCanvasTool('underline')}
                title="Underline"
              >
                <Underline size={13} />
              </button>
              <button
                className={`tool-btn ${canvasTool === 'strikeout' ? 'active' : ''}`}
                onClick={() => onChangeCanvasTool('strikeout')}
                title="Strikeout"
              >
                <Strikethrough size={13} />
              </button>
              <button
                className={`tool-btn ${canvasTool === 'rect' ? 'active' : ''}`}
                onClick={() => onChangeCanvasTool('rect')}
                title="Rectangle"
              >
                <Square size={13} /> Box
              </button>
              <button
                className={`tool-btn ${canvasTool === 'ellipse' ? 'active' : ''}`}
                onClick={() => onChangeCanvasTool('ellipse')}
                title="Ellipse / Callout Circle"
              >
                <Circle size={13} />
              </button>
              <button
                className={`tool-btn ${canvasTool === 'stamp' ? 'active' : ''}`}
                onClick={() => onChangeCanvasTool('stamp')}
              >
                <Stamp size={13} /> Stamp
              </button>
              <button
                className={`tool-btn ${canvasTool === 'qr' ? 'active' : ''}`}
                onClick={() => onChangeCanvasTool('qr')}
                title="Place Vector QR Code + Clickable Link"
              >
                <QrCode size={13} /> QR
              </button>
              <button
                className={`tool-btn ${canvasTool === 'link' ? 'active' : ''}`}
                onClick={() => onChangeCanvasTool('link')}
                title="Place Clickable Hyperlink Region"
              >
                <Link2 size={13} /> Link
              </button>
              <button className="tool-btn" onClick={onOpenSignaturePad}>
                <PenTool size={13} /> Sign
              </button>
              <button className="tool-btn" onClick={() => imageUploadRef.current?.click()}>
                <ImagePlus size={13} /> Image
              </button>
              <button
                className={`tool-btn ${canvasTool === 'crop' ? 'active' : ''}`}
                onClick={() => onChangeCanvasTool('crop')}
              >
                <Crop size={13} /> Crop
              </button>
              <input
                ref={imageUploadRef}
                type="file"
                accept="image/*"
                hidden
                onChange={handleInsertUploadedImage}
              />
              <input
                type="color"
                value={activeColor}
                onChange={(e) => onChangeActiveColor(e.target.value)}
                title="Active stroke / text pigment"
                style={{
                  width: 26,
                  height: 26,
                  padding: 0,
                  border: '1px solid var(--border-strong)',
                  borderRadius: 4,
                  background: 'transparent',
                  cursor: 'pointer',
                }}
              />
            </>
          )}

          {studioMode === 'forms' && (
            <>
              <button
                className={`tool-btn ${formTool === 'inspect' ? 'active-cyan' : ''}`}
                onClick={() => onChangeFormTool('inspect')}
              >
                <MousePointer size={13} /> Fill & Inspect ({manifest.fields.length})
              </button>
              <button
                className={`tool-btn ${formTool === 'draw-text' ? 'active-cyan' : ''}`}
                onClick={() => onChangeFormTool('draw-text')}
              >
                + Draw Text Input
              </button>
              <button
                className={`tool-btn ${formTool === 'draw-textarea' ? 'active-cyan' : ''}`}
                onClick={() => onChangeFormTool('draw-textarea')}
              >
                + Draw Multiline
              </button>
              <button
                className={`tool-btn ${formTool === 'draw-checkbox' ? 'active-cyan' : ''}`}
                onClick={() => onChangeFormTool('draw-checkbox')}
              >
                + Draw Checkbox
              </button>
              <button
                className={`tool-btn ${formTool === 'draw-combobox' ? 'active-cyan' : ''}`}
                onClick={() => onChangeFormTool('draw-combobox')}
              >
                + Draw Dropdown
              </button>
            </>
          )}

          {studioMode === 'redact' && (
            <span style={{ fontSize: 12, color: 'var(--text-primary)', fontWeight: 600 }}>
              Drag across any sensitive text, signature, or image region on the sheet to queue permanent
              stream redaction.
            </span>
          )}

          {studioMode === 'finishing' && (
            <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              Configure Watermarks, Bates Page Numbers, Stream Compression, or Markdown/Image Exports in
              the Inspector →
            </span>
          )}
        </div>

        {/* ZOOM & PAGE STEPPER */}
        <div className="tool-cluster">
          <button
            className="btn btn-icon btn-sm"
            disabled={activePageIndex <= 0}
            onClick={() => onSelectPage(activePageIndex - 1)}
            title="Previous Page"
          >
            <ChevronLeft size={14} />
          </button>
          <span className="mono" style={{ fontSize: 11.5, padding: '0 4px' }}>
            {activePageIndex + 1} / {manifest.page_count}
          </span>
          <button
            className="btn btn-icon btn-sm"
            disabled={activePageIndex >= manifest.page_count - 1}
            onClick={() => onSelectPage(activePageIndex + 1)}
            title="Next Page"
          >
            <ChevronRight size={14} />
          </button>

          <div style={{ width: 1, height: 18, background: 'var(--border-hairline)', margin: '0 4px' }} />

          <button
            className="btn btn-icon btn-sm"
            onClick={() => setZoom((z) => Math.max(0.55, Math.round((z - 0.15) * 100) / 100))}
            title="Zoom Out"
          >
            <Minus size={13} />
          </button>
          <button
            className="btn btn-sm mono"
            onClick={() => {
              const availW = (stageScrollRef.current?.clientWidth || 720) - 52;
              const fitZ = Math.max(0.42, Math.min(1.6, availW / Math.max(pageInfo?.width_pt || 612, 1)));
              setZoom(Math.round(fitZ * 100) / 100);
            }}
            title="Fit Sheet Width"
            style={{ minWidth: 54 }}
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            className="btn btn-icon btn-sm"
            onClick={() => setZoom((z) => Math.min(2.4, Math.round((z + 0.15) * 100) / 100))}
            title="Zoom In"
          >
            <Plus size={13} />
          </button>
        </div>
      </div>

      {/* SCROLLABLE PRECISION SHEET */}
      <div ref={stageScrollRef} className="stage-scroll">
        <div
          className="sheet-frame"
          style={{ width: sheetSize.widthPx, height: sheetSize.heightPx }}
        >
          <span className="reg-mark tl" />
          <span className="reg-mark tr" />
          <span className="reg-mark bl" />
          <span className="reg-mark br" />

          <canvas ref={canvasRef} style={{ display: 'block' }} />

          {/* VECTOR INTERACTION OVERLAY */}
          <div
            ref={overlayRef}
            className="overlay-layer"
            style={{
              cursor: isMarqueeMode || isInkMode ? 'crosshair' : 'default',
            }}
            onPointerDown={handleStagePointerDown}
            onPointerMove={handleStagePointerMove}
            onPointerUp={handleStagePointerUp}
          >
            {/* 1. EXISTING TEXT SPANS IN 'edit-text' TOOL */}
            {studioMode === 'canvas' &&
              canvasTool === 'edit-text' &&
              pageSpans.map((sp) => {
                const isSelected = editingSpan?.span.id === sp.id;
                return (
                  <div
                    key={sp.id}
                    className={`span-hotspot ${isSelected ? 'selected' : ''}`}
                    style={{
                      left: `${sp.nx * 100}%`,
                      top: `${sp.ny * 100}%`,
                      width: `${Math.max(sp.nw * 100, 1.2)}%`,
                      height: `${Math.max(sp.nh * 100, 1.4)}%`,
                    }}
                    title={`Click to edit: "${sp.text}" (${sp.font}, ${sp.size}pt)`}
                    onClick={(e) => {
                      e.stopPropagation();
                      const fam: 'helv' | 'tiro' | 'cour' = sp.font.toLowerCase().includes('cour')
                        ? 'cour'
                        : sp.font.toLowerCase().includes('time') || sp.font.toLowerCase().includes('serif')
                        ? 'tiro'
                        : 'helv';
                      setEditingSpan({
                        span: sp,
                        newText: sp.text,
                        fontName: fam,
                        fontSize: sp.size,
                        bold: sp.is_bold,
                        italic: sp.is_italic,
                        colorHex: sp.color_hex || '#111827',
                        bgHex: '#FFFFFF',
                      });
                    }}
                  />
                );
              })}

            {/* SURGICAL INLINE POPOVER FOR SELECTED TEXT SPAN */}
            {editingSpan && studioMode === 'canvas' && canvasTool === 'edit-text' && (
              <div
                style={{
                  position: 'absolute',
                  left: `${Math.min(52, Math.max(2, editingSpan.span.nx * 100))}%`,
                  top: `${Math.min(76, editingSpan.span.ny * 100 + editingSpan.span.nh * 100 + 1.2)}%`,
                  width: 340,
                  background: '#111111',
                  border: '1px solid #ffffff',
                  borderRadius: 8,
                  padding: 12,
                  boxShadow: '0 20px 48px rgba(0,0,0,0.85)',
                  zIndex: 35,
                  color: 'var(--text-primary)',
                }}
                onClick={(e) => e.stopPropagation()}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: 8,
                  }}
                >
                  <span className="mono" style={{ fontSize: 10.5, color: 'var(--accent-signal)' }}>
                    IN-PLACE STREAM TEXT SURGERY
                  </span>
                  <button
                    className="btn btn-icon"
                    style={{ width: 22, height: 22 }}
                    onClick={() => setEditingSpan(null)}
                  >
                    <X size={12} />
                  </button>
                </div>

                <input
                  className="input"
                  autoFocus
                  value={editingSpan.newText}
                  onChange={(e) =>
                    setEditingSpan((prev) => (prev ? { ...prev, newText: e.target.value } : null))
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      void onEditTextSpan({
                        page_index: activePageIndex,
                        nx: editingSpan.span.nx,
                        ny: editingSpan.span.ny,
                        nw: editingSpan.span.nw,
                        nh: editingSpan.span.nh,
                        original_text: editingSpan.span.text,
                        new_text: editingSpan.newText,
                        font_name: editingSpan.fontName,
                        font_size: editingSpan.fontSize,
                        bold: editingSpan.bold,
                        italic: editingSpan.italic,
                        color_hex: editingSpan.colorHex,
                        fill_bg_hex: editingSpan.bgHex,
                      }).then(() => setEditingSpan(null));
                    }
                  }}
                />

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 74px 44px 44px', gap: 6, marginTop: 8 }}>
                  <select
                    className="select"
                    value={editingSpan.fontName}
                    onChange={(e) =>
                      setEditingSpan((prev) =>
                        prev ? { ...prev, fontName: e.target.value as 'helv' | 'tiro' | 'cour' } : null
                      )
                    }
                  >
                    <option value="helv">Helvetica</option>
                    <option value="tiro">Times Serif</option>
                    <option value="cour">Courier Mono</option>
                  </select>
                  <input
                    type="number"
                    className="input mono"
                    step={0.5}
                    min={5}
                    max={72}
                    value={editingSpan.fontSize}
                    onChange={(e) =>
                      setEditingSpan((prev) =>
                        prev ? { ...prev, fontSize: Number(e.target.value) } : null
                      )
                    }
                  />
                  <input
                    type="color"
                    title="Text Color"
                    value={editingSpan.colorHex}
                    onChange={(e) =>
                      setEditingSpan((prev) => (prev ? { ...prev, colorHex: e.target.value } : null))
                    }
                    style={{ width: '100%', height: 32, padding: 0, border: 'none', background: 'none' }}
                  />
                  <input
                    type="color"
                    title="Paper Mask Fill Color"
                    value={editingSpan.bgHex}
                    onChange={(e) =>
                      setEditingSpan((prev) => (prev ? { ...prev, bgHex: e.target.value } : null))
                    }
                    style={{ width: '100%', height: 32, padding: 0, border: 'none', background: 'none' }}
                  />
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 10 }}>
                  <div style={{ display: 'flex', gap: 5 }}>
                    <button
                      className={`btn btn-sm ${editingSpan.bold ? 'btn-primary' : ''}`}
                      onClick={() =>
                        setEditingSpan((prev) => (prev ? { ...prev, bold: !prev.bold } : null))
                      }
                    >
                      B
                    </button>
                    <button
                      className={`btn btn-sm ${editingSpan.italic ? 'btn-primary' : ''}`}
                      onClick={() =>
                        setEditingSpan((prev) => (prev ? { ...prev, italic: !prev.italic } : null))
                      }
                    >
                      I
                    </button>
                    <button
                      className="btn btn-sm btn-danger"
                      disabled={busy}
                      title="Erase this span completely from the PDF"
                      onClick={() => {
                        void onEditTextSpan({
                          page_index: activePageIndex,
                          nx: editingSpan.span.nx,
                          ny: editingSpan.span.ny,
                          nw: editingSpan.span.nw,
                          nh: editingSpan.span.nh,
                          original_text: editingSpan.span.text,
                          new_text: '',
                          font_name: editingSpan.fontName,
                          font_size: editingSpan.fontSize,
                          bold: editingSpan.bold,
                          italic: editingSpan.italic,
                          color_hex: editingSpan.colorHex,
                          fill_bg_hex: editingSpan.bgHex,
                        }).then(() => setEditingSpan(null));
                      }}
                    >
                      <Eraser size={12} /> Erase
                    </button>
                  </div>

                  <button
                    className="btn btn-sm btn-primary"
                    disabled={busy}
                    onClick={() => {
                      void onEditTextSpan({
                        page_index: activePageIndex,
                        nx: editingSpan.span.nx,
                        ny: editingSpan.span.ny,
                        nw: editingSpan.span.nw,
                        nh: editingSpan.span.nh,
                        original_text: editingSpan.span.text,
                        new_text: editingSpan.newText,
                        font_name: editingSpan.fontName,
                        font_size: editingSpan.fontSize,
                        bold: editingSpan.bold,
                        italic: editingSpan.italic,
                        color_hex: editingSpan.colorHex,
                        fill_bg_hex: editingSpan.bgHex,
                      }).then(() => setEditingSpan(null));
                    }}
                  >
                    <Check size={13} /> Rewrite
                  </button>
                </div>
              </div>
            )}

            {/* 2. DRAFT CANVAS OVERLAYS (TEXT, SHAPES, STAMPS, SIGNATURES, IMAGES) */}
            {pageOverlays.map((it) => {
              const isSel = selectedOverlayId === it.id;
              return (
                <div
                  key={it.id}
                  className={`draft-overlay-box ${isSel ? 'selected' : ''}`}
                  style={{
                    left: `${it.nx * 100}%`,
                    top: `${it.ny * 100}%`,
                    width: `${it.nw * 100}%`,
                    height: `${it.nh * 100}%`,
                    background:
                      it.kind === 'highlight'
                        ? `${it.color_hex}66`
                        : it.fill_hex
                        ? `${it.fill_hex}55`
                        : 'transparent',
                    borderBottom:
                      it.kind === 'underline' ? `2.5px solid ${it.color_hex}` : undefined,
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onSelectOverlayId(it.id);
                    setItemDrag({
                      id: it.id,
                      mode: 'move',
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      origNx: it.nx,
                      origNy: it.ny,
                      origNw: it.nw,
                      origNh: it.nh,
                      origPoints: it.points,
                    });
                  }}
                >
                  {it.kind === 'text' && (
                    <textarea
                      value={it.text}
                      onChange={(e) => {
                        const v = e.target.value;
                        onChangeDraftOverlays((prev) =>
                          prev.map((x) => (x.id === it.id ? { ...x, text: v } : x))
                        );
                      }}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => onSelectOverlayId(it.id)}
                      style={{
                        width: '100%',
                        height: '100%',
                        border: 'none',
                        resize: 'none',
                        background: 'rgba(255,255,255,0.75)',
                        color: it.color_hex,
                        fontSize: `${it.font_size * zoom}px`,
                        fontWeight: it.bold ? 700 : 400,
                        fontStyle: it.italic ? 'italic' : 'normal',
                        padding: 2,
                        outline: 'none',
                      }}
                    />
                  )}

                  {it.kind === 'rect' && (
                    <div
                      style={{
                        width: '100%',
                        height: '100%',
                        border: `${it.stroke_width}px solid ${it.color_hex}`,
                      }}
                    />
                  )}

                  {it.kind === 'ellipse' && (
                    <div
                      style={{
                        width: '100%',
                        height: '100%',
                        borderRadius: '50%',
                        border: `${it.stroke_width}px solid ${it.color_hex}`,
                      }}
                    />
                  )}

                  {it.kind === 'strikeout' && (
                    <div
                      style={{
                        position: 'absolute',
                        left: 0,
                        right: 0,
                        top: '50%',
                        borderTop: `2.5px solid ${it.color_hex}`,
                      }}
                    />
                  )}

                  {it.kind === 'stamp' && (
                    <div
                      style={{
                        width: '100%',
                        height: '100%',
                        border: `2.5px solid ${it.color_hex}`,
                        borderRadius: 4,
                        background: `${it.color_hex}18`,
                        color: it.color_hex,
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontFamily: 'var(--font-display)',
                        fontWeight: 800,
                        letterSpacing: '0.06em',
                        textAlign: 'center',
                        overflow: 'hidden',
                      }}
                    >
                      <span style={{ fontSize: Math.max(11, 15 * zoom) }}>{it.text}</span>
                      {it.sublabel && (
                        <span className="mono" style={{ fontSize: Math.max(8, 9 * zoom) }}>
                          {it.sublabel}
                        </span>
                      )}
                    </div>
                  )}

                  {(it.kind === 'signature' || it.kind === 'image' || it.kind === 'qr') &&
                    it.data_url && (
                      <img
                        src={it.data_url}
                        alt={it.kind}
                        draggable={false}
                        style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                      />
                    )}

                  {it.kind === 'qr' && !it.data_url && (
                    <div
                      className="mono"
                      style={{
                        width: '100%',
                        height: '100%',
                        display: 'grid',
                        placeItems: 'center',
                        background: '#ffffff',
                        color: '#0a0a0a',
                        border: '1.5px solid #0a0a0a',
                        fontSize: 10,
                      }}
                    >
                      QR
                    </div>
                  )}

                  {it.kind === 'link' && (
                    <div
                      style={{
                        width: '100%',
                        height: '100%',
                        border: `1.5px solid ${it.color_hex}`,
                        background: 'rgba(255,255,255,0.86)',
                        color: it.color_hex,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: `${Math.max(9.5, it.font_size * zoom)}px`,
                        fontWeight: 700,
                        padding: '0 4px',
                        overflow: 'hidden',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {it.text || it.url || 'Link ↗'}
                    </div>
                  )}

                  {it.kind === 'ink' && it.points && it.points.length >= 2 && (
                    <svg
                      viewBox="0 0 100 100"
                      preserveAspectRatio="none"
                      style={{
                        width: '100%',
                        height: '100%',
                        overflow: 'visible',
                        pointerEvents: 'none',
                      }}
                    >
                      <polyline
                        fill="none"
                        stroke={it.color_hex}
                        strokeWidth={Math.max(1.5, it.stroke_width * 0.9)}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        opacity={it.opacity}
                        points={it.points
                          .map(([px, py]) => {
                            const rx = ((px - it.nx) / Math.max(it.nw, 0.001)) * 100;
                            const ry = ((py - it.ny) / Math.max(it.nh, 0.001)) * 100;
                            return `${rx},${ry}`;
                          })
                          .join(' ')}
                      />
                    </svg>
                  )}

                  {isSel && (
                    <>
                      <button
                        className="btn btn-icon btn-danger"
                        style={{
                          position: 'absolute',
                          top: -12,
                          right: -12,
                          width: 22,
                          height: 22,
                          borderRadius: '50%',
                        }}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          onChangeDraftOverlays((prev) => prev.filter((x) => x.id !== it.id));
                          onSelectOverlayId(null);
                        }}
                        title="Remove draft item"
                      >
                        <Trash2 size={11} />
                      </button>
                      <div
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          setItemDrag({
                            id: it.id,
                            mode: 'resize',
                            startClientX: e.clientX,
                            startClientY: e.clientY,
                            origNx: it.nx,
                            origNy: it.ny,
                            origNw: it.nw,
                            origNh: it.nh,
                          });
                        }}
                        style={{
                          position: 'absolute',
                          right: -5,
                          bottom: -5,
                          width: 11,
                          height: 11,
                          background: '#0a0a0a',
                          border: '1px solid #fff',
                          cursor: 'nwse-resize',
                        }}
                        title="Drag to resize"
                      />
                    </>
                  )}
                </div>
              );
            })}

            {/* 3. INTERACTIVE ACROFORM WIDGET WIREFRAMES */}
            {studioMode === 'forms' &&
              pageFields.map((f) => {
                const key = `${f.xref}:${f.name}`;
                const liveVal = key in dirtyFormValues ? dirtyFormValues[key] : f.value;
                const isSelected = selectedFieldXref === f.xref;
                return (
                  <div
                    key={f.xref}
                    className={`acroform-widget-box ${isSelected ? 'selected' : ''}`}
                    style={{
                      left: `${f.rect.nx * 100}%`,
                      top: `${f.rect.ny * 100}%`,
                      width: `${f.rect.nw * 100}%`,
                      height: `${f.rect.nh * 100}%`,
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectFieldXref(f.xref);
                    }}
                  >
                    <span className="acroform-tag">
                      {f.name}
                      {f.required ? ' *' : ''}
                    </span>

                    {f.field_type === 'checkbox' ? (
                      <input
                        type="checkbox"
                        checked={Boolean(liveVal)}
                        disabled={f.read_only}
                        onChange={(e) => onChangeDirtyFormValue(f, e.target.checked)}
                        style={{
                          width: '100%',
                          height: '100%',
                          margin: 0,
                          accentColor: '#111111',
                          cursor: f.read_only ? 'not-allowed' : 'pointer',
                        }}
                      />
                    ) : f.field_type === 'combobox' || f.field_type === 'listbox' ? (
                      <select
                        value={String(liveVal || '')}
                        disabled={f.read_only}
                        onChange={(e) => onChangeDirtyFormValue(f, e.target.value)}
                        style={{
                          width: '100%',
                          height: '100%',
                          border: 'none',
                          background: 'rgba(255,255,255,0.92)',
                          color: '#0F172A',
                          fontSize: `${Math.max(10, 10.5 * zoom)}px`,
                          padding: '0 4px',
                          outline: 'none',
                        }}
                      >
                        {f.options.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    ) : f.multiline ? (
                      <textarea
                        value={String(liveVal || '')}
                        disabled={f.read_only}
                        onChange={(e) => onChangeDirtyFormValue(f, e.target.value)}
                        style={{
                          width: '100%',
                          height: '100%',
                          border: 'none',
                          resize: 'none',
                          background: 'rgba(255,255,255,0.92)',
                          color: '#0F172A',
                          fontSize: `${Math.max(10, 10 * zoom)}px`,
                          padding: '3px 5px',
                          outline: 'none',
                        }}
                      />
                    ) : (
                      <input
                        type="text"
                        value={String(liveVal || '')}
                        disabled={f.read_only}
                        onChange={(e) => onChangeDirtyFormValue(f, e.target.value)}
                        style={{
                          width: '100%',
                          height: '100%',
                          border: 'none',
                          background: 'rgba(255,255,255,0.92)',
                          color: '#0F172A',
                          fontSize: `${Math.max(10, 10.5 * zoom)}px`,
                          padding: '0 5px',
                          outline: 'none',
                        }}
                      />
                    )}
                  </div>
                );
              })}

            {/* 4. PENDING STREAM REDACTION MARQUEES */}
            {studioMode === 'redact' &&
              pageRedactions.map((box) => (
                <div
                  key={box.id}
                  className="redaction-box"
                  style={{
                    left: `${box.nx * 100}%`,
                    top: `${box.ny * 100}%`,
                    width: `${box.nw * 100}%`,
                    height: `${box.nh * 100}%`,
                  }}
                >
                  <span>{box.overlay_text || 'SCRUB'}</span>
                  <button
                    className="btn btn-icon btn-danger"
                    style={{
                      position: 'absolute',
                      top: -10,
                      right: -10,
                      width: 20,
                      height: 20,
                      borderRadius: '50%',
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onChangeRedactionBoxes((prev) => prev.filter((x) => x.id !== box.id));
                    }}
                  >
                    <X size={10} />
                  </button>
                </div>
              ))}

            {/* 5. VISUAL CROP CURTAINS */}
            {studioMode === 'canvas' && canvasTool === 'crop' && pageInfo && (
              <>
                <div
                  style={{
                    position: 'absolute',
                    left: `${(cropMargins.left_pt / pageInfo.width_pt) * 100}%`,
                    top: `${(cropMargins.top_pt / pageInfo.height_pt) * 100}%`,
                    right: `${(cropMargins.right_pt / pageInfo.width_pt) * 100}%`,
                    bottom: `${(cropMargins.bottom_pt / pageInfo.height_pt) * 100}%`,
                    border: '2px dashed #0a0a0a',
                    boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.62)',
                    pointerEvents: 'none',
                  }}
                />
              </>
            )}

            {/* LIVE FREEHAND INK STROKE PREVIEW */}
            {activeInkPoints && activeInkPoints.length >= 2 && (
              <svg
                viewBox="0 0 1000 1000"
                preserveAspectRatio="none"
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  pointerEvents: 'none',
                }}
              >
                <polyline
                  fill="none"
                  stroke={activeColor}
                  strokeWidth={Math.max(2, 3 * zoom)}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={activeInkPoints
                    .map(([px, py]) => `${px * 1000},${py * 1000}`)
                    .join(' ')}
                />
              </svg>
            )}

            {/* ACTIVE RUBBER-BAND DRAG PREVIEW */}
            {dragRect && (
              <div
                style={{
                  position: 'absolute',
                  left: `${Math.min(dragRect.startX, dragRect.curX) * 100}%`,
                  top: `${Math.min(dragRect.startY, dragRect.curY) * 100}%`,
                  width: `${Math.abs(dragRect.curX - dragRect.startX) * 100}%`,
                  height: `${Math.abs(dragRect.curY - dragRect.startY) * 100}%`,
                  border: '1.5px dashed #0a0a0a',
                  background:
                    studioMode === 'redact'
                      ? 'rgba(0, 0, 0, 0.24)'
                      : 'rgba(10, 10, 10, 0.10)',
                  pointerEvents: 'none',
                }}
              />
            )}
          </div>
        </div>
      </div>

      {/* FLOATING COMMIT BAR FOR PENDING CANVAS OVERLAYS OR DIRTY FORM FIELDS */}
      {draftOverlays.length > 0 && studioMode === 'canvas' && (
        <div className="floating-commit-bar">
          <span className="mono" style={{ fontSize: 11.5 }}>
            <strong>{draftOverlays.length}</strong> staged canvas element(s)
          </span>
          <button
            className="btn btn-sm"
            disabled={busy}
            onClick={() => {
              onChangeDraftOverlays([]);
              onSelectOverlayId(null);
            }}
          >
            Discard
          </button>
          <button className="btn btn-sm btn-primary" disabled={busy} onClick={onCommitDraftOverlays}>
            <Check size={13} /> Commit to PDF Stream
          </button>
        </div>
      )}

      {dirtyFormCount > 0 && studioMode === 'forms' && (
        <div
          className="floating-commit-bar"
          style={{ borderColor: 'var(--accent-cyan-border)' }}
        >
          <span className="mono" style={{ fontSize: 11.5, color: 'var(--accent-cyan)' }}>
            <strong>{dirtyFormCount}</strong> modified AcroForm field(s)
          </span>
          <button className="btn btn-sm btn-cyan" disabled={busy} onClick={onSaveDirtyForms}>
            <Check size={13} /> Save Form Values to PDF
          </button>
        </div>
      )}

      {/* PREPRESS FOOTER TELEMETRY */}
      <footer className="stage-telemetry">
        <div>
          SHEET {String(pageInfo?.number || 1).padStart(2, '0')} ·{' '}
          {Math.round(pageInfo?.width_pt || 612)} × {Math.round(pageInfo?.height_pt || 792)} PT ·{' '}
          ROT {pageInfo?.rotation || 0}°
          {loadingSpans ? ' · INDEXING TEXT SPANS...' : ''}
        </div>
        <div>
          {cursorPt ? `CURSOR X: ${cursorPt.x.toFixed(1)} pt · Y: ${cursorPt.y.toFixed(1)} pt` : 'READY'}
        </div>
      </footer>
    </section>
  );
};
