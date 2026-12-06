import React, { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  FilePlus2,
  FileSpreadsheet,
  FileUp,
  ImagePlus,
  Layers,
  LockOpen,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { ApiError, formatBytes, pdfxApi } from '../api/client';
import type { DocumentManifest } from '../types/pdfx';

interface LaunchpadProps {
  onOpenManifest: (manifest: DocumentManifest) => void;
  notify: (msg: string, kind?: 'info' | 'success' | 'error') => void;
}

interface MergeEntry {
  id: string;
  file: File;
  ranges: string;
}

export const Launchpad: React.FC<LaunchpadProps> = ({ onOpenManifest, notify }) => {
  const [busy, setBusy] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  // Encrypted PDF unlock modal state
  const [lockedFile, setLockedFile] = useState<File | null>(null);
  const [unlockPassword, setUnlockPassword] = useState('');

  // Multi-PDF Merge Workbench state
  const [mergeItems, setMergeItems] = useState<MergeEntry[]>([]);
  const [mergeOutName, setMergeOutName] = useState('PDFX_Merged_Packet.pdf');

  // Images to PDF Workbench state
  const [imageFiles, setImageFiles] = useState<File[]>([]);
  const [imagePageSize, setImagePageSize] = useState<'fit' | 'a4' | 'letter'>('a4');
  const [imageMargin, setImageMargin] = useState(24);

  const singleFileInputRef = useRef<HTMLInputElement | null>(null);
  const mergeInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const handleOpenFile = async (file: File, password = '') => {
    setBusy(true);
    try {
      const manifest = await pdfxApi.uploadDocument(file, password);
      setLockedFile(null);
      setUnlockPassword('');
      notify(`Loaded "${manifest.filename}" (${manifest.page_count} pages)`, 'success');
      onOpenManifest(manifest);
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
    const files = Array.from(e.dataTransfer.files).filter((f) =>
      f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf'
    );
    if (files.length === 1) {
      void handleOpenFile(files[0]);
    } else if (files.length > 1) {
      const entries = files.map((file) => ({
        id: `${file.name}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        ranges: '',
      }));
      setMergeItems((prev) => [...prev, ...entries]);
      notify(`Queued ${files.length} PDFs in the Merge Workbench`, 'info');
    }
  };

  const handleLoadSample = async () => {
    setBusy(true);
    try {
      const manifest = await pdfxApi.createSampleDocument();
      notify('Generated interactive 3-page PDFX Dossier', 'success');
      onOpenManifest(manifest);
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
      onOpenManifest(manifest);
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
      onOpenManifest(manifest);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Merge failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRunImagesToPdf = async () => {
    if (!imageFiles.length) return;
    setBusy(true);
    try {
      const manifest = await pdfxApi.batchImagesToPdf(
        imageFiles,
        imagePageSize,
        imageMargin,
        'PDFX_Images_Portfolio.pdf'
      );
      notify(`Compiled ${imageFiles.length} image(s) into a ${manifest.page_count}-page PDF`, 'success');
      onOpenManifest(manifest);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Image conversion failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="launchpad-root">
      <div className="launchpad-shell">
        <header className="launchpad-topbar">
          <div className="brand-cluster">
            <div className="brand-mark">PX</div>
            <div>
              <div className="brand-title">PDFX // Studio</div>
              <div className="brand-sub">PRECISION PDF SURGERY · ACROFORM · STREAM REDACTION</div>
            </div>
          </div>
          <div className="engine-badge">
            <span className="led-dot" />
            <span>ENGINE ONLINE · PYMUPDF VECTOR CORE · LOCAL WORKSPACE</span>
          </div>
        </header>

        <div className="launchpad-grid">
          {/* LEFT: PRIMARY INTAKE & STUDIO LAUNCHER */}
          <section className="hero-card">
            <div className="hero-kicker">INSTRUMENT GRADE · ZERO CLOUD UPLOAD</div>
            <h1 className="hero-headline">
              Surgical control over every page, form field, and byte stream.
            </h1>
            <p className="hero-lead">
              Inspect and build interactive AcroForms, rewrite existing PDF text spans in-place,
              merge and crop page decks, scrub confidential content streams permanently, and seal with
              256-bit AES encryption.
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
                <div className="cap-chip-code">SYS.01 // ACROFORM</div>
                <div className="cap-chip-title">Form Editor & Builder</div>
                <div className="cap-chip-desc">
                  Fill, inspect, draw new text/checkbox/dropdown fields, or flatten to ink.
                </div>
              </div>
              <div className="cap-chip">
                <div className="cap-chip-code">SYS.02 // STREAM EDIT</div>
                <div className="cap-chip-title">In-Place Text & Markup</div>
                <div className="cap-chip-desc">
                  Click any existing PDF line to rewrite it, or add stamps, shapes & ink signatures.
                </div>
              </div>
              <div className="cap-chip">
                <div className="cap-chip-code">SYS.03 // REDACT & AES</div>
                <div className="cap-chip-title">True Scrub & Vault</div>
                <div className="cap-chip-desc">
                  Permanently excise PII glyphs/pixels via regex or marquee + AES-256 lock.
                </div>
              </div>
            </div>
          </section>

          {/* RIGHT: MULTI-FILE MERGE & IMAGES-TO-PDF WORKBENCHES */}
          <aside className="batch-column">
            {/* MULTI-PDF MERGE PIPELINE */}
            <div className="workbench-panel">
              <div className="workbench-header">
                <div className="workbench-title">
                  <Layers size={16} color="var(--accent-signal)" />
                  Multi-PDF Merge Pipeline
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
                    padding: '18px 12px',
                    border: '1px dashed var(--border-hairline)',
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
                  Merge & Open
                </button>
              </div>
            </div>

            {/* IMAGES TO PDF CONVERTER */}
            <div className="workbench-panel">
              <div className="workbench-header">
                <div className="workbench-title">
                  <ImagePlus size={16} color="var(--accent-cyan)" />
                  Images → PDF Sheet Compiler
                </div>
                <button
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => imageInputRef.current?.click()}
                >
                  + Select Images
                </button>
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  hidden
                  onChange={(e) => {
                    const picked = Array.from(e.target.files || []);
                    if (picked.length) setImageFiles((prev) => [...prev, ...picked]);
                    e.target.value = '';
                  }}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 12 }}>
                <div>
                  <label className="field-label">Sheet Format</label>
                  <select
                    className="select"
                    value={imagePageSize}
                    onChange={(e) => setImagePageSize(e.target.value as 'fit' | 'a4' | 'letter')}
                  >
                    <option value="a4">ISO A4 (Auto Portrait/Landscape)</option>
                    <option value="letter">US Letter (8.5 × 11 in)</option>
                    <option value="fit">Fit Exact Image Aspect</option>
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

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  {imageFiles.length > 0
                    ? `${imageFiles.length} image(s) staged`
                    : 'PNG, JPG, WebP, TIFF supported'}
                </span>
                <div style={{ display: 'flex', gap: 6 }}>
                  {imageFiles.length > 0 && (
                    <button className="btn btn-sm" onClick={() => setImageFiles([])}>
                      Clear
                    </button>
                  )}
                  <button
                    className="btn btn-cyan"
                    disabled={busy || imageFiles.length === 0}
                    onClick={handleRunImagesToPdf}
                  >
                    Build PDF
                  </button>
                </div>
              </div>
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
