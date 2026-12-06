import React, { useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  ArrowLeft,
  ArrowRight,
  CheckSquare,
  Copy,
  ExternalLink,
  FilePlus,
  FileUp,
  RotateCcw,
  RotateCw,
  Square,
  Trash2,
} from 'lucide-react';
import type { DocumentManifest } from '../types/pdfx';
import { PageThumbnail } from './PageThumbnail';

interface OrganizeGridProps {
  manifest: DocumentManifest;
  pdfDoc: PDFDocumentProxy | null;
  selectedPages: number[];
  onChangeSelectedPages: (indices: number[]) => void;
  onReorderPages: (order: number[]) => void;
  onRotatePages: (indices: number[], angle: number) => void;
  onDeletePages: (indices: number[]) => void;
  onInsertBlank: (atIndex: number) => void;
  onInsertPdfFile: (file: File, atIndex: number) => void;
  onExtractSelected: (rangeSpec: string) => void;
  onJumpToCanvasPage: (index: number) => void;
  busy: boolean;
}

export const OrganizeGrid: React.FC<OrganizeGridProps> = ({
  manifest,
  pdfDoc,
  selectedPages,
  onChangeSelectedPages,
  onReorderPages,
  onRotatePages,
  onDeletePages,
  onInsertBlank,
  onInsertPdfFile,
  onExtractSelected,
  onJumpToCanvasPage,
  busy,
}) => {
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const mergeInputRef = useRef<HTMLInputElement | null>(null);

  const toggleSelect = (idx: number) => {
    if (selectedPages.includes(idx)) {
      onChangeSelectedPages(selectedPages.filter((i) => i !== idx));
    } else {
      onChangeSelectedPages([...selectedPages, idx].sort((a, b) => a - b));
    }
  };

  const selectAll = () => {
    if (selectedPages.length === manifest.page_count) {
      onChangeSelectedPages([]);
    } else {
      onChangeSelectedPages(manifest.pages.map((p) => p.index));
    }
  };

  const moveSingle = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= manifest.page_count) return;
    const order = manifest.pages.map((p) => p.index);
    const [picked] = order.splice(idx, 1);
    order.splice(target, 0, picked);
    onReorderPages(order);
  };

  const duplicatePage = (idx: number) => {
    const order = manifest.pages.map((p) => p.index);
    order.splice(idx + 1, 0, idx);
    onReorderPages(order);
  };

  const handleDropOnCard = (targetIdx: number) => {
    if (dragIdx === null || dragIdx === targetIdx) {
      setDragIdx(null);
      return;
    }
    const order = manifest.pages.map((p) => p.index);
    const [picked] = order.splice(dragIdx, 1);
    order.splice(targetIdx, 0, picked);
    setDragIdx(null);
    onReorderPages(order);
  };

  const hasSelection = selectedPages.length > 0;
  const selectedRangeStr = selectedPages.map((i) => i + 1).join(',');

  return (
    <section className="stage-pane">
      <div className="stage-toolbar">
        <div className="tool-cluster">
          <button className="btn btn-sm" onClick={selectAll}>
            {selectedPages.length === manifest.page_count ? (
              <CheckSquare size={13} color="var(--accent-signal)" />
            ) : (
              <Square size={13} />
            )}
            {selectedPages.length === manifest.page_count ? 'Deselect All' : 'Select All'}
          </button>

          <button
            className="btn btn-sm"
            disabled={busy || !hasSelection}
            onClick={() => onRotatePages(selectedPages, -90)}
          >
            <RotateCcw size={13} /> Rotate -90°
          </button>
          <button
            className="btn btn-sm"
            disabled={busy || !hasSelection}
            onClick={() => onRotatePages(selectedPages, 90)}
          >
            <RotateCw size={13} /> Rotate +90°
          </button>

          <button
            className="btn btn-sm btn-cyan"
            disabled={busy || !hasSelection}
            onClick={() => onExtractSelected(selectedRangeStr)}
            title="Extract selected pages into a fresh PDFX Studio document"
          >
            <ExternalLink size={13} /> Extract Selected ({selectedPages.length})
          </button>

          <button
            className="btn btn-sm btn-danger"
            disabled={busy || !hasSelection || selectedPages.length >= manifest.page_count}
            onClick={() => onDeletePages(selectedPages)}
          >
            <Trash2 size={13} /> Delete Selected
          </button>
        </div>

        <div className="tool-cluster">
          <button
            className="btn btn-sm"
            disabled={busy}
            onClick={() => onInsertBlank(manifest.page_count)}
          >
            <FilePlus size={13} /> Append Blank Sheet
          </button>
          <button
            className="btn btn-sm btn-primary"
            disabled={busy}
            onClick={() => mergeInputRef.current?.click()}
          >
            <FileUp size={13} /> Merge Another PDF Here
          </button>
          <input
            ref={mergeInputRef}
            type="file"
            accept=".pdf,application/pdf"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              const insertPos =
                selectedPages.length > 0
                  ? Math.max(...selectedPages) + 1
                  : manifest.page_count;
              if (f) onInsertPdfFile(f, insertPos);
              e.target.value = '';
            }}
          />
        </div>
      </div>

      <div className="organize-scroll">
        <div
          style={{
            marginBottom: 16,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            color: 'var(--text-secondary)',
            fontSize: 12,
          }}
        >
          <span>
            Drag and drop page cards to sequence your deck, double-click any sheet to inspect on the
            Canvas, or select multiple sheets for batch transforms.
          </span>
          <span className="mono">
            SELECTED: {selectedPages.length} / {manifest.page_count}
          </span>
        </div>

        <div className="organize-cards-grid">
          {manifest.pages.map((p, idx) => {
            const isSel = selectedPages.includes(p.index);
            return (
              <div
                key={`${manifest.revision}-org-${p.index}`}
                className={`org-card ${isSel ? 'selected' : ''}`}
                draggable={!busy}
                onDragStart={() => setDragIdx(idx)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => handleDropOnCard(idx)}
                onDoubleClick={() => onJumpToCanvasPage(p.index)}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <button
                    className="btn btn-sm"
                    style={{
                      height: 24,
                      padding: '0 8px',
                      borderColor: isSel ? 'var(--accent-signal)' : undefined,
                    }}
                    onClick={() => toggleSelect(p.index)}
                  >
                    {isSel ? (
                      <CheckSquare size={12} color="var(--accent-signal)" />
                    ) : (
                      <Square size={12} />
                    )}
                    <span className="mono">PAGE {String(p.number).padStart(2, '0')}</span>
                  </button>
                  <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                    {Math.round(p.width_pt)}×{Math.round(p.height_pt)}pt
                    {p.rotation ? ` · ${p.rotation}°` : ''}
                  </span>
                </div>

                <div
                  className="thumb-canvas-wrap"
                  style={{ minHeight: 195, padding: 10, cursor: 'pointer' }}
                  onClick={() => toggleSelect(p.index)}
                >
                  <PageThumbnail pdfDoc={pdfDoc} pageNumber={p.number} targetWidth={172} />
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 4 }}>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      className="btn btn-icon btn-sm"
                      disabled={busy || idx === 0}
                      onClick={() => moveSingle(idx, -1)}
                      title="Move earlier"
                    >
                      <ArrowLeft size={12} />
                    </button>
                    <button
                      className="btn btn-icon btn-sm"
                      disabled={busy || idx === manifest.page_count - 1}
                      onClick={() => moveSingle(idx, 1)}
                      title="Move later"
                    >
                      <ArrowRight size={12} />
                    </button>
                  </div>

                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      className="btn btn-icon btn-sm"
                      disabled={busy}
                      onClick={() => onRotatePages([p.index], 90)}
                      title="Rotate +90°"
                    >
                      <RotateCw size={12} />
                    </button>
                    <button
                      className="btn btn-icon btn-sm"
                      disabled={busy}
                      onClick={() => duplicatePage(p.index)}
                      title="Duplicate page"
                    >
                      <Copy size={12} />
                    </button>
                    {manifest.page_count > 1 && (
                      <button
                        className="btn btn-icon btn-sm btn-danger"
                        disabled={busy}
                        onClick={() => onDeletePages([p.index])}
                        title="Delete page"
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};
