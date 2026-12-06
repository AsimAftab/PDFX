import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Download,
  FileImage,
  FilePlus2,
  FileSpreadsheet,
  FileUp,
  FolderOpen,
  GitCompare,
  ImagePlus,
  KeyRound,
  Layers,
  LockOpen,
  Minimize2,
  RotateCw,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { ApiError, formatBytes, pdfxApi } from '../api/client';
import type { DocumentManifest, PdfCompareResponse, StudioMode } from '../types/pdfx';

interface LaunchpadProps {
  onOpenManifest: (manifest: DocumentManifest, initialMode?: StudioMode) => void;
  notify: (msg: string, kind?: 'info' | 'success' | 'error') => void;
}

interface MergeEntry {
  id: string;
  file: File;
  ranges: string;
}

interface StagedImageEntry {
  id: string;
  file: File;
  previewUrl: string;
  rotation: number;
}

type QuickToolTab = 'img2pdf' | 'pdf2img' | 'compress' | 'merge' | 'compare' | 'unlock';

export const Launchpad: React.FC<LaunchpadProps> = ({ onOpenManifest, notify }) => {
  const [busy, setBusy] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [activeTool, setActiveTool] = useState<QuickToolTab>('img2pdf');

  // Encrypted PDF unlock modal state
  const [lockedFile, setLockedFile] = useState<File | null>(null);
  const [unlockPassword, setUnlockPassword] = useState('');

  // 1. Multi-PDF Merge Workbench state
  const [mergeItems, setMergeItems] = useState<MergeEntry[]>([]);
  const [mergeOutName, setMergeOutName] = useState('PDFX_Merged_Packet.pdf');

  // 2. Compress PDF Workbench state
  const [compressFile, setCompressFile] = useState<File | null>(null);
  const [compressPreset, setCompressPreset] = useState<
    'balanced' | 'extreme' | 'grayscale' | 'lossless'
  >('balanced');
  const [compressResult, setCompressResult] = useState<{
    manifest: DocumentManifest;
    before_bytes: number;
    after_bytes: number;
    saved_bytes: number;
  } | null>(null);

  // 3. Image to PDF Workbench state (with visual reorder, uniform straighten & scan enhance)
  const [stagedImages, setStagedImages] = useState<StagedImageEntry[]>([]);
  const [dragImgIdx, setDragImgIdx] = useState<number | null>(null);
  const [imagePageSize, setImagePageSize] = useState<'fit' | 'a4' | 'letter'>('a4');
  const [imageOrientation, setImageOrientation] = useState<
    'uniform_portrait' | 'uniform_landscape' | 'keep'
  >('uniform_portrait');
  const [imageEnhance, setImageEnhance] = useState<
    'none' | 'magic_scan' | 'crisp_bw' | 'vivid'
  >('magic_scan');
  const [imageMargin, setImageMargin] = useState(20);

  // 4. PDF to Image Workbench state
  const [pdfToImgFile, setPdfToImgFile] = useState<File | null>(null);
  const [pdfToImgFmt, setPdfToImgFmt] = useState<'png' | 'jpg'>('png');
  const [pdfToImgDpi, setPdfToImgDpi] = useState<number>(150);
  const [pdfToImgRanges, setPdfToImgRanges] = useState('');

  // 5. Compare PDFs Workbench state
  const [compareFileA, setCompareFileA] = useState<File | null>(null);
  const [compareFileB, setCompareFileB] = useState<File | null>(null);
  const [compareResult, setCompareResult] = useState<PdfCompareResponse | null>(null);

  // 6. Unlock & Repair PDF Workbench state
  const [unlockTargetFile, setUnlockTargetFile] = useState<File | null>(null);
  const [unlockToolPw, setUnlockToolPw] = useState('');
  const [unlockedManifest, setUnlockedManifest] = useState<DocumentManifest | null>(null);

  const singleFileInputRef = useRef<HTMLInputElement | null>(null);
  const mergeInputRef = useRef<HTMLInputElement | null>(null);
  const compressInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const pdfToImgInputRef = useRef<HTMLInputElement | null>(null);
  const compareInputARef = useRef<HTMLInputElement | null>(null);
  const compareInputBRef = useRef<HTMLInputElement | null>(null);
  const unlockToolInputRef = useRef<HTMLInputElement | null>(null);
  const stagedRef = useRef<StagedImageEntry[]>([]);
  stagedRef.current = stagedImages;

  useEffect(() => {
    return () => {
      stagedRef.current.forEach((it) => URL.revokeObjectURL(it.previewUrl));
    };
  }, []);

  const addImagesToStage = (files: File[]) => {
    const entries: StagedImageEntry[] = files.map((file) => ({
      id: `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      file,
      previewUrl: URL.createObjectURL(file),
      rotation: 0,
    }));
    setStagedImages((prev) => [...prev, ...entries]);
  };

  const clearStagedImages = () => {
    stagedImages.forEach((it) => URL.revokeObjectURL(it.previewUrl));
    setStagedImages([]);
  };

  const removeStagedImage = (id: string) => {
    setStagedImages((prev) => {
      const target = prev.find((x) => x.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((x) => x.id !== id);
    });
  };

  const moveStagedImage = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= stagedImages.length) return;
    const copy = [...stagedImages];
    const [picked] = copy.splice(idx, 1);
    copy.splice(target, 0, picked);
    setStagedImages(copy);
  };

  const rotateStagedImage = (id: string) => {
    setStagedImages((prev) =>
      prev.map((x) => (x.id === id ? { ...x, rotation: (x.rotation + 90) % 360 } : x))
    );
  };

  const handleOpenFile = async (file: File, password = '') => {
    setBusy(true);
    try {
      const manifest = await pdfxApi.uploadDocument(file, password);
      setLockedFile(null);
      setUnlockPassword('');
      notify(`Loaded "${manifest.filename}" (${manifest.page_count} pages)`, 'success');
      onOpenManifest(manifest, 'canvas');
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.code === 'PASSWORD_REQUIRED')) {
        setLockedFile(file);
        if (password) {
          notify('Incorrect password for encrypted PDF.', 'error');
        }
      } else {
        notify(err instanceof Error ? err.message : 'Failed to open PDF', 'error');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDropSingle = (e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    const allFiles = Array.from(e.dataTransfer.files);
    const pdfs = allFiles.filter(
      (f) => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf'
    );
    const imgs = allFiles.filter((f) => f.type.startsWith('image/'));

    if (imgs.length > 0 && pdfs.length === 0) {
      addImagesToStage(imgs);
      setActiveTool('img2pdf');
      notify(`Staged ${imgs.length} image(s) in Image to PDF`, 'info');
      return;
    }
    if (pdfs.length === 1) {
      void handleOpenFile(pdfs[0]);
    } else if (pdfs.length > 1) {
      const entries = pdfs.map((file) => ({
        id: `${file.name}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        ranges: '',
      }));
      setMergeItems((prev) => [...prev, ...entries]);
      setActiveTool('merge');
      notify(`Queued ${pdfs.length} PDFs in Merge PDFs`, 'info');
    }
  };

  const handleLoadSample = async () => {
    setBusy(true);
    try {
      const manifest = await pdfxApi.createSampleDocument();
      notify('Generated interactive 3-page PDFX Dossier', 'success');
      onOpenManifest(manifest, 'canvas');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to generate demo PDF', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateBlank = async () => {
    setBusy(true);
    try {
      const manifest = await pdfxApi.createBlankDocument(612, 792, 'Untitled_Spec.pdf');
      notify('Created blank US-Letter PDF sheet', 'success');
      onOpenManifest(manifest, 'canvas');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create blank PDF', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddMergeFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const next = files.map((file) => ({
      id: `${file.name}-${Math.random().toString(36).slice(2, 8)}`,
      file,
      ranges: '',
    }));
    setMergeItems((prev) => [...prev, ...next]);
    e.target.value = '';
  };

  const moveMergeItem = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= mergeItems.length) return;
    const copy = [...mergeItems];
    const [picked] = copy.splice(idx, 1);
    copy.splice(target, 0, picked);
    setMergeItems(copy);
  };

  const handleRunMerge = async () => {
    if (mergeItems.length < 1) return;
    setBusy(true);
    try {
      const manifest = await pdfxApi.batchMergePdfs(
        mergeItems.map((m) => m.file),
        mergeItems.map((m) => m.ranges),
        mergeOutName || 'PDFX_Merged_Packet.pdf'
      );
      notify(`Merged ${mergeItems.length} files into "${manifest.filename}"`, 'success');
      onOpenManifest(manifest, 'organize');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Merge failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRunCompress = async () => {
    if (!compressFile) return;
    setBusy(true);
    try {
      const res = await pdfxApi.batchCompressPdf(compressFile, compressPreset);
      setCompressResult(res);
      notify(
        `Compressed to ${formatBytes(res.after_bytes)} (${
          res.saved_bytes > 0 ? `saved ${formatBytes(res.saved_bytes)}` : 'already compact'
        })`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Compression failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRunImagesToPdf = async () => {
    if (!stagedImages.length) return;
    setBusy(true);
    try {
      const manifest = await pdfxApi.batchImagesToPdf(
        stagedImages.map((s) => s.file),
        imagePageSize,
        imageMargin,
        'PDFX_Images_Document.pdf',
        {
          orientation: imageOrientation,
          enhanceMode: imageEnhance,
          rotations: stagedImages.map((s) => s.rotation),
        }
      );
      notify(
        `Built ${manifest.page_count}-page PDF — drag cards to reorganize pages or edit further`,
        'success'
      );
      onOpenManifest(manifest, 'organize');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Image conversion failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRunPdfToImages = async () => {
    if (!pdfToImgFile) return;
    setBusy(true);
    try {
      const res = await pdfxApi.batchPdfToImages(
        pdfToImgFile,
        pdfToImgFmt,
        pdfToImgDpi,
        pdfToImgRanges
      );
      notify(
        `Converted ${res.pageCount} page(s) to ${pdfToImgFmt.toUpperCase()} (${res.filename})`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'PDF to Image conversion failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const previewCssFilter =
    imageEnhance === 'magic_scan'
      ? 'contrast(1.24) brightness(1.05)'
      : imageEnhance === 'crisp_bw'
      ? 'grayscale(1) contrast(1.6) brightness(1.06)'
      : imageEnhance === 'vivid'
      ? 'saturate(1.22) contrast(1.12)'
      : 'none';

  return (
    <div className="launchpad-root">
      <div className="launchpad-shell">
        <header className="launchpad-topbar">
          <div className="brand-cluster">
            <div className="brand-mark">PX</div>
            <div className="brand-title">PDFX</div>
          </div>
        </header>

        <div className="launchpad-grid">
          {/* LEFT: PRIMARY INTAKE & STUDIO LAUNCHER */}
          <section className="hero-card">
            <h1 className="hero-headline">
              Edit, merge, sign, and protect PDFs in one workspace.
            </h1>
            <p className="hero-lead">
              Fill and create interactive form fields, edit existing PDF text in-place, organize and
              crop pages, permanently redact sensitive data, and lock documents with password
              encryption.
            </p>

            <div
              className={`drop-chamber ${dragActive ? 'drag-active' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDropSingle}
              onClick={() => singleFileInputRef.current?.click()}
            >
              <div className="drop-icon-ring">
                <FileUp size={24} />
              </div>
              <div style={{ fontFamily: 'var(--font-display)', fontSize: 17, fontWeight: 700 }}>
                Drop a PDF here to open in Studio, or drop 2+ PDFs to queue Merge
              </div>
              <div style={{ color: 'var(--text-muted)', fontSize: 12.5, marginTop: 6 }}>
                Supports standard & password-encrypted PDFs · Multi-step Undo/Redo history
              </div>
              <input
                ref={singleFileInputRef}
                type="file"
                accept=".pdf,application/pdf"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleOpenFile(f);
                  e.target.value = '';
                }}
              />
            </div>

            <div className="quick-actions-row">
              <button className="btn btn-primary" disabled={busy} onClick={handleLoadSample}>
                <Sparkles size={15} />
                Load Interactive 3-Page Demo PDF
              </button>
              <button className="btn" disabled={busy} onClick={handleCreateBlank}>
                <FilePlus2 size={15} />
                New Blank Sheet
              </button>
              <button
                className="btn btn-cyan"
                disabled={busy}
                onClick={() => singleFileInputRef.current?.click()}
              >
                <FileSpreadsheet size={15} />
                Browse Local PDF...
              </button>
            </div>

            <div className="capability-strip">
              <div className="cap-chip">
                <div className="cap-chip-code">01 // FORMS</div>
                <div className="cap-chip-title">Form Editor & Builder</div>
                <div className="cap-chip-desc">
                  Fill, inspect, draw new text, checkbox, and dropdown fields, or flatten to ink.
                </div>
              </div>
              <div className="cap-chip">
                <div className="cap-chip-code">02 // EDIT & SIGN</div>
                <div className="cap-chip-title">Text, Markup & Signatures</div>
                <div className="cap-chip-desc">
                  Click any existing PDF line to rewrite it, or add stamps, shapes & signatures.
                </div>
              </div>
              <div className="cap-chip">
                <div className="cap-chip-code">03 // PROTECT</div>
                <div className="cap-chip-title">Redaction & Encryption</div>
                <div className="cap-chip-desc">
                  Permanently scrub sensitive text and regions, sanitize metadata, and password-lock.
                </div>
              </div>
            </div>
          </section>

          {/* RIGHT: 4-TOOL QUICK WORKBENCH (IMAGE TO PDF, PDF TO IMAGE, COMPRESS, MERGE) */}
          <aside className="batch-column">
            <div className="workbench-panel">
              {/* TOOL SELECTOR BAR (6 EVERYDAY PRO TOOLS) */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, 1fr)',
                  gap: 5,
                  background: 'var(--bg-void)',
                  padding: 5,
                  borderRadius: 6,
                  border: '1px solid var(--border-subtle)',
                  marginBottom: 18,
                }}
              >
                {(
                  [
                    ['img2pdf', 'Image to PDF', ImagePlus],
                    ['pdf2img', 'PDF to Image', FileImage],
                    ['compress', 'Compress PDF', Minimize2],
                    ['merge', 'Merge PDFs', Layers],
                    ['compare', 'Compare PDFs', GitCompare],
                    ['unlock', 'Unlock PDF', KeyRound],
                  ] as const
                ).map(([id, label, Icon]) => {
                  const active = activeTool === id;
                  return (
                    <button
                      key={id}
                      className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                      style={{
                        border: 'none',
                        padding: '0 8px',
                        fontSize: 11.5,
                        height: 31,
                      }}
                      onClick={() => setActiveTool(id)}
                    >
                      <Icon size={13} />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>

              {/* ============================================================
                  TAB 1: IMAGE TO PDF (REORDER + STRAIGHTEN + SCAN ENHANCE)
                  ============================================================ */}
              {activeTool === 'img2pdf' && (
                <div>
                  <div className="workbench-header">
                    <div className="workbench-title">
                      <ImagePlus size={16} />
                      Image to PDF
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {stagedImages.length > 0 && (
                        <button className="btn btn-sm" disabled={busy} onClick={clearStagedImages}>
                          Clear
                        </button>
                      )}
                      <button
                        className="btn btn-sm btn-primary"
                        disabled={busy}
                        onClick={() => imageInputRef.current?.click()}
                      >
                        + Select Images
                      </button>
                    </div>
                    <input
                      ref={imageInputRef}
                      type="file"
                      accept="image/*"
                      multiple
                      hidden
                      onChange={(e) => {
                        const picked = Array.from(e.target.files || []);
                        if (picked.length) addImagesToStage(picked);
                        e.target.value = '';
                      }}
                    />
                  </div>

                  {/* STAGED IMAGE VISUAL ORGANIZER */}
                  {stagedImages.length === 0 ? (
                    <div
                      style={{
                        margin: '10px 0 14px',
                        padding: '22px 14px',
                        border: '1px dashed var(--border-strong)',
                        borderRadius: 6,
                        textAlign: 'center',
                        color: 'var(--text-secondary)',
                        fontSize: 12.5,
                        cursor: 'pointer',
                      }}
                      onClick={() => imageInputRef.current?.click()}
                    >
                      <ImagePlus size={20} style={{ marginBottom: 6, opacity: 0.85 }} />
                      <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                        Select or drop PNG, JPG, WebP, or scanned photos
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 3 }}>
                        Reorder pages, rotate individual scans, auto-straighten sideways photos & enhance clarity
                      </div>
                    </div>
                  ) : (
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fill, minmax(112px, 1fr))',
                        gap: 10,
                        maxHeight: 245,
                        overflowY: 'auto',
                        padding: '4px 2px',
                        margin: '10px 0 14px',
                      }}
                    >
                      {stagedImages.map((item, idx) => (
                        <div
                          key={item.id}
                          draggable={!busy}
                          onDragStart={() => setDragImgIdx(idx)}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={() => {
                            if (dragImgIdx === null || dragImgIdx === idx) return;
                            const copy = [...stagedImages];
                            const [picked] = copy.splice(dragImgIdx, 1);
                            copy.splice(idx, 0, picked);
                            setDragImgIdx(null);
                            setStagedImages(copy);
                          }}
                          style={{
                            background: 'var(--bg-panel)',
                            border: '1px solid var(--border-hairline)',
                            borderRadius: 6,
                            padding: 6,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 5,
                            cursor: 'grab',
                          }}
                        >
                          <div
                            style={{
                              height: 82,
                              background: '#080808',
                              borderRadius: 4,
                              display: 'grid',
                              placeItems: 'center',
                              overflow: 'hidden',
                              position: 'relative',
                            }}
                          >
                            <img
                              src={item.previewUrl}
                              alt={item.file.name}
                              style={{
                                maxWidth: '100%',
                                maxHeight: '100%',
                                objectFit: 'contain',
                                transform: `rotate(${item.rotation}deg)`,
                                filter: previewCssFilter,
                                transition: 'transform 0.15s ease, filter 0.15s ease',
                              }}
                            />
                            <span
                              className="mono"
                              style={{
                                position: 'absolute',
                                top: 4,
                                left: 4,
                                background: 'rgba(0,0,0,0.78)',
                                border: '1px solid var(--border-hairline)',
                                fontSize: 9.5,
                                padding: '0 4px',
                                borderRadius: 3,
                              }}
                            >
                              P.{idx + 1}
                            </span>
                          </div>

                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 2 }}>
                            <button
                              className="btn btn-icon"
                              style={{ width: 22, height: 22 }}
                              disabled={idx === 0}
                              onClick={() => moveStagedImage(idx, -1)}
                              title="Move earlier"
                            >
                              <ArrowLeft size={11} />
                            </button>
                            <button
                              className="btn btn-icon"
                              style={{ width: 22, height: 22 }}
                              disabled={idx === stagedImages.length - 1}
                              onClick={() => moveStagedImage(idx, 1)}
                              title="Move later"
                            >
                              <ArrowRight size={11} />
                            </button>
                            <button
                              className="btn btn-icon"
                              style={{ width: 22, height: 22 }}
                              onClick={() => rotateStagedImage(item.id)}
                              title="Rotate 90°"
                            >
                              <RotateCw size={11} />
                            </button>
                            <button
                              className="btn btn-icon"
                              style={{ width: 22, height: 22 }}
                              onClick={() => removeStagedImage(item.id)}
                              title="Remove image"
                            >
                              <Trash2 size={11} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* UNIFORM ORIENTATION + ENHANCEMENT CONTROLS */}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
                    <div>
                      <label className="field-label">Orientation Alignment</label>
                      <select
                        className="select"
                        value={imageOrientation}
                        onChange={(e) =>
                          setImageOrientation(
                            e.target.value as 'uniform_portrait' | 'uniform_landscape' | 'keep'
                          )
                        }
                      >
                        <option value="uniform_portrait">Straighten All → Portrait</option>
                        <option value="uniform_landscape">Straighten All → Landscape</option>
                        <option value="keep">Keep Each Image Orientation</option>
                      </select>
                    </div>
                    <div>
                      <label className="field-label">
                        <Wand2 size={10} style={{ marginRight: 4, verticalAlign: 'middle' }} />
                        Scan Enhancement
                      </label>
                      <select
                        className="select"
                        value={imageEnhance}
                        onChange={(e) =>
                          setImageEnhance(
                            e.target.value as 'none' | 'magic_scan' | 'crisp_bw' | 'vivid'
                          )
                        }
                      >
                        <option value="magic_scan">Magic Scan (Clean & Sharpen)</option>
                        <option value="crisp_bw">Crisp B&W Document Scan</option>
                        <option value="vivid">Vivid Color & Contrast</option>
                        <option value="none">Original (No Filter)</option>
                      </select>
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 104px', gap: 10, marginBottom: 14 }}>
                    <div>
                      <label className="field-label">Page Size</label>
                      <select
                        className="select"
                        value={imagePageSize}
                        onChange={(e) => setImagePageSize(e.target.value as 'fit' | 'a4' | 'letter')}
                      >
                        <option value="a4">ISO A4 Sheet</option>
                        <option value="letter">US Letter (8.5 × 11 in)</option>
                        <option value="fit">Fit Image Dimensions</option>
                      </select>
                    </div>
                    <div>
                      <label className="field-label">Margin (pt)</label>
                      <input
                        type="number"
                        className="input mono"
                        min={0}
                        max={108}
                        value={imageMargin}
                        onChange={(e) => setImageMargin(Number(e.target.value))}
                      />
                    </div>
                  </div>

                  <button
                    className="btn btn-primary"
                    style={{ width: '100%' }}
                    disabled={busy || stagedImages.length === 0}
                    onClick={handleRunImagesToPdf}
                  >
                    Build PDF & Open Page Organizer ({stagedImages.length})
                  </button>
                </div>
              )}

              {/* ============================================================
                  TAB 2: PDF TO IMAGE CONVERTER
                  ============================================================ */}
              {activeTool === 'pdf2img' && (
                <div>
                  <div className="workbench-header">
                    <div className="workbench-title">
                      <FileImage size={16} />
                      PDF to Image
                    </div>
                    <button
                      className="btn btn-sm"
                      disabled={busy}
                      onClick={() => pdfToImgInputRef.current?.click()}
                    >
                      Choose PDF
                    </button>
                    <input
                      ref={pdfToImgInputRef}
                      type="file"
                      accept=".pdf,application/pdf"
                      hidden
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) setPdfToImgFile(f);
                        e.target.value = '';
                      }}
                    />
                  </div>

                  <div
                    style={{
                      margin: '10px 0 14px',
                      padding: '18px 14px',
                      border: '1px dashed var(--border-strong)',
                      borderRadius: 6,
                      textAlign: 'center',
                      cursor: 'pointer',
                    }}
                    onClick={() => pdfToImgInputRef.current?.click()}
                  >
                    {pdfToImgFile ? (
                      <div>
                        <div style={{ fontWeight: 600 }}>{pdfToImgFile.name}</div>
                        <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>
                          {formatBytes(pdfToImgFile.size)} · Click to change file
                        </div>
                      </div>
                    ) : (
                      <div style={{ color: 'var(--text-secondary)', fontSize: 12.5 }}>
                        Select a PDF to render pages as high-resolution PNG or JPG images
                      </div>
                    )}
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
                    <div>
                      <label className="field-label">Image Format</label>
                      <select
                        className="select"
                        value={pdfToImgFmt}
                        onChange={(e) => setPdfToImgFmt(e.target.value as 'png' | 'jpg')}
                      >
                        <option value="png">PNG (Lossless Sharp)</option>
                        <option value="jpg">JPG (Compact Size)</option>
                      </select>
                    </div>
                    <div>
                      <label className="field-label">Resolution</label>
                      <select
                        className="select"
                        value={pdfToImgDpi}
                        onChange={(e) => setPdfToImgDpi(Number(e.target.value))}
                      >
                        <option value={96}>96 DPI (Web / Screen)</option>
                        <option value={150}>150 DPI (Standard)</option>
                        <option value={300}>300 DPI (Print Quality)</option>
                      </select>
                    </div>
                  </div>

                  <div style={{ marginBottom: 14 }}>
                    <label className="field-label">Page Range (Leave blank for all pages)</label>
                    <input
                      className="input mono"
                      value={pdfToImgRanges}
                      onChange={(e) => setPdfToImgRanges(e.target.value)}
                      placeholder="All pages (or e.g. 1-3, 5)"
                    />
                  </div>

                  <button
                    className="btn btn-primary"
                    style={{ width: '100%' }}
                    disabled={busy || !pdfToImgFile}
                    onClick={handleRunPdfToImages}
                  >
                    <Download size={14} /> Convert & Download {pdfToImgFmt.toUpperCase()}
                  </button>
                </div>
              )}

              {/* ============================================================
                  TAB 3: COMPRESS PDF
                  ============================================================ */}
              {activeTool === 'compress' && (
                <div>
                  <div className="workbench-header">
                    <div className="workbench-title">
                      <Minimize2 size={16} />
                      Compress PDF
                    </div>
                    <button
                      className="btn btn-sm"
                      disabled={busy}
                      onClick={() => compressInputRef.current?.click()}
                    >
                      Choose PDF
                    </button>
                    <input
                      ref={compressInputRef}
                      type="file"
                      accept=".pdf,application/pdf"
                      hidden
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) {
                          setCompressFile(f);
                          setCompressResult(null);
                        }
                        e.target.value = '';
                      }}
                    />
                  </div>

                  <div
                    style={{
                      margin: '10px 0 14px',
                      padding: '18px 14px',
                      border: '1px dashed var(--border-strong)',
                      borderRadius: 6,
                      textAlign: 'center',
                      cursor: 'pointer',
                    }}
                    onClick={() => compressInputRef.current?.click()}
                  >
                    {compressFile ? (
                      <div>
                        <div style={{ fontWeight: 600 }}>{compressFile.name}</div>
                        <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>
                          Original Size: {formatBytes(compressFile.size)}
                        </div>
                      </div>
                    ) : (
                      <div style={{ color: 'var(--text-secondary)', fontSize: 12.5 }}>
                        Select a PDF to shrink file size via font subsetting, stream deflation & image optimization
                      </div>
                    )}
                  </div>

                  <label className="field-label">Compression Level</label>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginBottom: 14 }}>
                    {(
                      [
                        ['balanced', 'Balanced (140 DPI)', 'Recommended quality & size'],
                        ['extreme', 'Maximum Shrink (96 DPI)', 'Smallest file for email/upload'],
                        ['grayscale', 'B&W Compact Scan', 'Grayscale + high compression'],
                        ['lossless', 'Lossless Stream & Font', 'Zero pixel change, cleans xref'],
                      ] as const
                    ).map(([key, title, sub]) => (
                      <button
                        key={key}
                        className={`btn btn-sm ${compressPreset === key ? 'btn-primary' : ''}`}
                        style={{
                          height: 'auto',
                          padding: '8px 10px',
                          flexDirection: 'column',
                          alignItems: 'flex-start',
                          textAlign: 'left',
                        }}
                        onClick={() => setCompressPreset(key)}
                      >
                        <span style={{ fontWeight: 700, fontSize: 11.5 }}>{title}</span>
                        <span style={{ fontSize: 10, opacity: 0.72, fontWeight: 400 }}>{sub}</span>
                      </button>
                    ))}
                  </div>

                  <button
                    className="btn btn-primary"
                    style={{ width: '100%' }}
                    disabled={busy || !compressFile}
                    onClick={handleRunCompress}
                  >
                    <Minimize2 size={14} /> Compress PDF Now
                  </button>

                  {compressResult && (
                    <div
                      style={{
                        marginTop: 12,
                        padding: 12,
                        background: 'var(--bg-panel)',
                        border: '1px solid var(--border-strong)',
                        borderRadius: 6,
                      }}
                    >
                      <div className="mono" style={{ fontSize: 12, marginBottom: 8 }}>
                        <strong>{formatBytes(compressResult.before_bytes)}</strong> →{' '}
                        <strong>{formatBytes(compressResult.after_bytes)}</strong>{' '}
                        <span style={{ color: 'var(--text-secondary)' }}>
                          (
                          {compressResult.saved_bytes > 0
                            ? `Saved ${Math.round(
                                (compressResult.saved_bytes /
                                  Math.max(compressResult.before_bytes, 1)) *
                                  100
                              )}%`
                            : 'Already optimal'}
                          )
                        </span>
                      </div>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <a
                          className="btn btn-sm btn-primary"
                          style={{ flex: 1, textDecoration: 'none' }}
                          href={pdfxApi.getDocumentFileUrl(
                            compressResult.manifest.doc_id,
                            compressResult.manifest.revision,
                            true
                          )}
                          download={compressResult.manifest.filename}
                        >
                          <Download size={13} /> Download PDF
                        </a>
                        <button
                          className="btn btn-sm"
                          style={{ flex: 1 }}
                          onClick={() => onOpenManifest(compressResult.manifest, 'canvas')}
                        >
                          <FolderOpen size={13} /> Open in Studio
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* ============================================================
                  TAB 4: MERGE PDFS
                  ============================================================ */}
              {activeTool === 'merge' && (
                <div>
                  <div className="workbench-header">
                    <div className="workbench-title">
                      <Layers size={16} />
                      Merge PDFs
                    </div>
                    <button
                      className="btn btn-sm"
                      disabled={busy}
                      onClick={() => mergeInputRef.current?.click()}
                    >
                      + Add PDFs
                    </button>
                    <input
                      ref={mergeInputRef}
                      type="file"
                      accept=".pdf,application/pdf"
                      multiple
                      hidden
                      onChange={handleAddMergeFiles}
                    />
                  </div>

                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    Combine multiple PDFs in exact order. Optionally filter page ranges per file (e.g.{' '}
                    <span className="mono">1-3, 5</span>).
                  </div>

                  {mergeItems.length === 0 ? (
                    <div
                      style={{
                        margin: '14px 0',
                        padding: '22px 12px',
                        border: '1px dashed var(--border-strong)',
                        borderRadius: 6,
                        textAlign: 'center',
                        color: 'var(--text-muted)',
                        fontSize: 12,
                        cursor: 'pointer',
                      }}
                      onClick={() => mergeInputRef.current?.click()}
                    >
                      Click "+ Add PDFs" to assemble a multi-document merge queue
                    </div>
                  ) : (
                    <div className="merge-item-list">
                      {mergeItems.map((item, idx) => (
                        <div key={item.id} className="merge-item-row">
                          <span className="mono" style={{ fontSize: 11, color: 'var(--accent-signal)' }}>
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <div style={{ minWidth: 0 }}>
                            <div
                              style={{
                                fontWeight: 600,
                                fontSize: 12,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                              title={item.file.name}
                            >
                              {item.file.name}
                            </div>
                            <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                              {formatBytes(item.file.size)}
                            </div>
                          </div>
                          <input
                            className="input mono"
                            style={{ padding: '4px 7px', fontSize: 11 }}
                            placeholder="All pages"
                            title="Optional page range, e.g. 1-3, 5"
                            value={item.ranges}
                            onChange={(e) => {
                              const val = e.target.value;
                              setMergeItems((prev) =>
                                prev.map((x) => (x.id === item.id ? { ...x, ranges: val } : x))
                              );
                            }}
                          />
                          <div style={{ display: 'flex', gap: 3 }}>
                            <button
                              className="btn btn-icon btn-sm"
                              disabled={idx === 0}
                              onClick={() => moveMergeItem(idx, -1)}
                              title="Move up"
                            >
                              <ArrowUp size={12} />
                            </button>
                            <button
                              className="btn btn-icon btn-sm"
                              disabled={idx === mergeItems.length - 1}
                              onClick={() => moveMergeItem(idx, 1)}
                              title="Move down"
                            >
                              <ArrowDown size={12} />
                            </button>
                            <button
                              className="btn btn-icon btn-sm"
                              onClick={() =>
                                setMergeItems((prev) => prev.filter((x) => x.id !== item.id))
                              }
                              title="Remove"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 10 }}>
                    <input
                      className="input mono"
                      value={mergeOutName}
                      onChange={(e) => setMergeOutName(e.target.value)}
                      placeholder="Output filename.pdf"
                    />
                    <button
                      className="btn btn-primary"
                      disabled={busy || mergeItems.length === 0}
                      onClick={handleRunMerge}
                    >
                      Merge & Organize
                    </button>
                  </div>
                </div>
              )}

              {/* ============================================================
                  TAB 5: COMPARE TWO PDFS (VISUAL & TEXT DIFF)
                  ============================================================ */}
              {activeTool === 'compare' && (
                <div>
                  <div className="workbench-header">
                    <div className="workbench-title">
                      <GitCompare size={16} />
                      Compare PDFs
                    </div>
                  </div>

                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 12 }}>
                    Spot every line and pixel change between two document versions and generate an
                    annotated Visual Diff PDF.
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12 }}>
                    <div
                      style={{
                        padding: '14px 10px',
                        border: '1px dashed var(--border-strong)',
                        borderRadius: 6,
                        textAlign: 'center',
                        cursor: 'pointer',
                      }}
                      onClick={() => compareInputARef.current?.click()}
                    >
                      <div className="field-label" style={{ marginBottom: 4 }}>
                        Base / Original PDF
                      </div>
                      <div
                        style={{
                          fontSize: 12,
                          fontWeight: 600,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {compareFileA ? compareFileA.name : 'Select Base PDF...'}
                      </div>
                      <input
                        ref={compareInputARef}
                        type="file"
                        accept=".pdf,application/pdf"
                        hidden
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) {
                            setCompareFileA(f);
                            setCompareResult(null);
                          }
                          e.target.value = '';
                        }}
                      />
                    </div>

                    <div
                      style={{
                        padding: '14px 10px',
                        border: '1px dashed var(--border-strong)',
                        borderRadius: 6,
                        textAlign: 'center',
                        cursor: 'pointer',
                      }}
                      onClick={() => compareInputBRef.current?.click()}
                    >
                      <div className="field-label" style={{ marginBottom: 4 }}>
                        Revised / New PDF
                      </div>
                      <div
                        style={{
                          fontSize: 12,
                          fontWeight: 600,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {compareFileB ? compareFileB.name : 'Select Revised PDF...'}
                      </div>
                      <input
                        ref={compareInputBRef}
                        type="file"
                        accept=".pdf,application/pdf"
                        hidden
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) {
                            setCompareFileB(f);
                            setCompareResult(null);
                          }
                          e.target.value = '';
                        }}
                      />
                    </div>
                  </div>

                  <button
                    className="btn btn-primary"
                    style={{ width: '100%' }}
                    disabled={busy || !compareFileA || !compareFileB}
                    onClick={async () => {
                      if (!compareFileA || !compareFileB) return;
                      setBusy(true);
                      try {
                        const res = await pdfxApi.batchComparePdfs(compareFileA, compareFileB, 120);
                        setCompareResult(res);
                        notify(
                          `Compared ${res.total_pages_compared} page(s) — ${res.changed_pages_count} changed (${res.similarity_pct}% match)`,
                          'success'
                        );
                      } catch (err) {
                        notify(err instanceof Error ? err.message : 'Comparison failed', 'error');
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    <GitCompare size={14} /> Run Visual & Text Comparison
                  </button>

                  {compareResult && (
                    <div
                      style={{
                        marginTop: 12,
                        padding: 12,
                        background: 'var(--bg-panel)',
                        border: '1px solid var(--border-strong)',
                        borderRadius: 6,
                      }}
                    >
                      <div
                        className="mono"
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          fontSize: 11.5,
                          marginBottom: 8,
                        }}
                      >
                        <span>
                          MATCH: <strong>{compareResult.similarity_pct}%</strong>
                        </span>
                        <span>
                          CHANGED: <strong>{compareResult.changed_pages_count}</strong> /{' '}
                          {compareResult.total_pages_compared}P
                        </span>
                      </div>

                      <div style={{ maxHeight: 110, overflowY: 'auto', marginBottom: 10, fontSize: 11.5 }}>
                        {compareResult.pages
                          .filter((p) => p.changed)
                          .map((p) => (
                            <div
                              key={p.page_number}
                              style={{
                                padding: '5px 7px',
                                background: 'var(--bg-void)',
                                borderRadius: 4,
                                marginBottom: 5,
                              }}
                            >
                              <div className="mono" style={{ fontWeight: 600 }}>
                                Page {p.page_number} · {p.pixel_diff_pct}% visual delta
                              </div>
                              {p.removed_lines[0] && (
                                <div style={{ color: 'var(--text-muted)' }}>− {p.removed_lines[0]}</div>
                              )}
                              {p.added_lines[0] && (
                                <div style={{ color: 'var(--text-primary)' }}>+ {p.added_lines[0]}</div>
                              )}
                            </div>
                          ))}
                      </div>

                      <div style={{ display: 'flex', gap: 8 }}>
                        <button
                          className="btn btn-sm btn-primary"
                          style={{ flex: 1 }}
                          onClick={() => onOpenManifest(compareResult.diff_manifest, 'canvas')}
                        >
                          <FolderOpen size={13} /> Inspect Diff PDF
                        </button>
                        <a
                          className="btn btn-sm"
                          style={{ flex: 1, textDecoration: 'none' }}
                          href={pdfxApi.getDocumentFileUrl(
                            compareResult.diff_doc_id,
                            compareResult.diff_manifest.revision,
                            true
                          )}
                          download={compareResult.diff_manifest.filename}
                        >
                          <Download size={13} /> Download Diff
                        </a>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* ============================================================
                  TAB 6: UNLOCK & REPAIR PDF (REMOVE PASSWORD PERMANENTLY)
                  ============================================================ */}
              {activeTool === 'unlock' && (
                <div>
                  <div className="workbench-header">
                    <div className="workbench-title">
                      <KeyRound size={16} />
                      Unlock & Repair PDF
                    </div>
                    <button
                      className="btn btn-sm"
                      disabled={busy}
                      onClick={() => unlockToolInputRef.current?.click()}
                    >
                      Choose PDF
                    </button>
                    <input
                      ref={unlockToolInputRef}
                      type="file"
                      accept=".pdf,application/pdf"
                      hidden
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) {
                          setUnlockTargetFile(f);
                          setUnlockedManifest(null);
                        }
                        e.target.value = '';
                      }}
                    />
                  </div>

                  <div
                    style={{
                      margin: '10px 0 12px',
                      padding: '18px 14px',
                      border: '1px dashed var(--border-strong)',
                      borderRadius: 6,
                      textAlign: 'center',
                      cursor: 'pointer',
                    }}
                    onClick={() => unlockToolInputRef.current?.click()}
                  >
                    {unlockTargetFile ? (
                      <div>
                        <div style={{ fontWeight: 600 }}>{unlockTargetFile.name}</div>
                        <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>
                          {formatBytes(unlockTargetFile.size)}
                        </div>
                      </div>
                    ) : (
                      <div style={{ color: 'var(--text-secondary)', fontSize: 12.5 }}>
                        Select a password-locked or damaged PDF to strip restrictions & clean xref streams
                      </div>
                    )}
                  </div>

                  <div style={{ marginBottom: 14 }}>
                    <label className="field-label">Current Password (If Open-Locked)</label>
                    <input
                      type="password"
                      className="input mono"
                      value={unlockToolPw}
                      onChange={(e) => setUnlockToolPw(e.target.value)}
                      placeholder="Leave blank if only owner-restricted or repairing..."
                    />
                  </div>

                  <button
                    className="btn btn-primary"
                    style={{ width: '100%' }}
                    disabled={busy || !unlockTargetFile}
                    onClick={async () => {
                      if (!unlockTargetFile) return;
                      setBusy(true);
                      try {
                        const m = await pdfxApi.batchUnlockPdf(unlockTargetFile, unlockToolPw);
                        setUnlockedManifest(m);
                        notify(`Unlocked & repaired "${m.filename}"`, 'success');
                      } catch (err) {
                        notify(err instanceof Error ? err.message : 'Unlock failed', 'error');
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    <LockOpen size={14} /> Remove Password & Repair PDF
                  </button>

                  {unlockedManifest && (
                    <div
                      style={{
                        marginTop: 12,
                        padding: 12,
                        background: 'var(--bg-panel)',
                        border: '1px solid var(--border-strong)',
                        borderRadius: 6,
                        display: 'flex',
                        gap: 8,
                      }}
                    >
                      <a
                        className="btn btn-sm btn-primary"
                        style={{ flex: 1, textDecoration: 'none' }}
                        href={pdfxApi.getDocumentFileUrl(
                          unlockedManifest.doc_id,
                          unlockedManifest.revision,
                          true
                        )}
                        download={unlockedManifest.filename}
                      >
                        <Download size={13} /> Download Unlocked PDF
                      </a>
                      <button
                        className="btn btn-sm"
                        style={{ flex: 1 }}
                        onClick={() => onOpenManifest(unlockedManifest, 'canvas')}
                      >
                        <FolderOpen size={13} /> Open in Studio
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </aside>
        </div>
      </div>

      {/* PASSWORD UNLOCK MODAL */}
      {lockedFile && (
        <div className="modal-backdrop" onClick={() => setLockedFile(null)}>
          <div className="modal-card" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
            <div className="workbench-title" style={{ marginBottom: 10 }}>
              <LockOpen size={16} color="var(--accent-signal)" />
              Encrypted PDF Detected
            </div>
            <p style={{ color: 'var(--text-secondary)', fontSize: 13, margin: '0 0 14px' }}>
              <strong>{lockedFile.name}</strong> is protected with PDF encryption. Enter its password
              to decrypt and open it inside PDFX Studio.
            </p>
            <label className="field-label">Document Password</label>
            <input
              type="password"
              className="input mono"
              autoFocus
              value={unlockPassword}
              onChange={(e) => setUnlockPassword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && unlockPassword) {
                  void handleOpenFile(lockedFile, unlockPassword);
                }
              }}
              placeholder="Enter user or owner password..."
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button className="btn" onClick={() => setLockedFile(null)}>
                Cancel
              </button>
              <button
                className="btn btn-primary"
                disabled={!unlockPassword || busy}
                onClick={() => void handleOpenFile(lockedFile, unlockPassword)}
              >
                Unlock & Open
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
