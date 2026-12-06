import React, { useCallback, useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  Download,
  FolderOpen,
  History,
  Redo2,
  Undo2,
  X,
} from 'lucide-react';
import { formatBytes, pdfxApi } from './api/client';
import { InspectorPanel } from './components/InspectorPanel';
import { InteractivePageCanvas } from './components/InteractivePageCanvas';
import { Launchpad } from './components/Launchpad';
import { OrganizeGrid } from './components/OrganizeGrid';
import { PageFilmstrip } from './components/PageFilmstrip';
import { SignatureModal } from './components/SignatureModal';
import type {
  CanvasTool,
  DocumentManifest,
  DraftOverlayItem,
  DraftRedactionBox,
  FormBuilderTool,
  FormFieldInfo,
  StudioMode,
  TextSpanInfo,
} from './types/pdfx';
import { loadPdfFromUrl } from './utils/pdfjs';

interface ToastMessage {
  id: number;
  text: string;
  kind: 'info' | 'success' | 'error';
}

export const App: React.FC = () => {
  const [manifest, setManifest] = useState<DocumentManifest | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [activePageIndex, setActivePageIndex] = useState(0);
  const [studioMode, setStudioMode] = useState<StudioMode>('canvas');
  const [busy, setBusy] = useState(false);

  // Filename inline rename
  const [filenameDraft, setFilenameDraft] = useState('');

  // History popover
  const [showHistory, setShowHistory] = useState(false);

  // Organize Grid selection
  const [selectedOrgPages, setSelectedOrgPages] = useState<number[]>([]);

  // Canvas mode state
  const [canvasTool, setCanvasTool] = useState<CanvasTool>('select');
  const [activeColor, setActiveColor] = useState('#111111');
  const [stampPreset, setStampPreset] = useState({
    label: 'APPROVED',
    sublabel: 'QA VERIFIED',
    color: '#111111',
  });
  const [draftOverlays, setDraftOverlays] = useState<DraftOverlayItem[]>([]);
  const [selectedOverlayId, setSelectedOverlayId] = useState<string | null>(null);
  const [signatureModalOpen, setSignatureModalOpen] = useState(false);
  const [cropMargins, setCropMargins] = useState({
    left_pt: 24,
    top_pt: 24,
    right_pt: 24,
    bottom_pt: 24,
  });

  // Existing PDF text spans on active page
  const [pageSpans, setPageSpans] = useState<TextSpanInfo[]>([]);
  const [loadingSpans, setLoadingSpans] = useState(false);

  // AcroForm mode state
  const [formTool, setFormTool] = useState<FormBuilderTool>('inspect');
  const [dirtyFormValues, setDirtyFormValues] = useState<Record<string, string | boolean>>({});
  const [selectedFieldXref, setSelectedFieldXref] = useState<number | null>(null);
  const [pendingNewFieldRect, setPendingNewFieldRect] = useState<{
    nx: number;
    ny: number;
    nw: number;
    nh: number;
  } | null>(null);
  const [newFieldName, setNewFieldName] = useState('custom_field');
  const [newFieldDefault, setNewFieldDefault] = useState('');
  const [newFieldOptions, setNewFieldOptions] = useState('Option A, Option B, Option C');
  const [newFieldRequired, setNewFieldRequired] = useState(false);

  // Redaction mode state
  const [redactionBoxes, setRedactionBoxes] = useState<DraftRedactionBox[]>([]);
  const [redactionLabel, setRedactionLabel] = useState('[REDACTED]');
  const [redactionFillHex, setRedactionFillHex] = useState('#000000');

  // Toast notifications
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const notify = useCallback(
    (text: string, kind: 'info' | 'success' | 'error' = 'info') => {
      const id = Date.now() + Math.random();
      setToasts((prev) => [...prev.slice(-3), { id, text, kind }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3800);
    },
    []
  );

  // Reload PDF.js binary whenever doc_id or revision changes
  useEffect(() => {
    let cancelled = false;
    if (!manifest) {
      setPdfDoc(null);
      return;
    }
    setFilenameDraft(manifest.filename);
    if (activePageIndex >= manifest.page_count) {
      setActivePageIndex(Math.max(0, manifest.page_count - 1));
    }

    const url = pdfxApi.getDocumentFileUrl(manifest.doc_id, manifest.revision, false);
    loadPdfFromUrl(url)
      .then((doc) => {
        if (!cancelled) {
          setPdfDoc(doc);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          notify(`Render engine warning: ${err instanceof Error ? err.message : String(err)}`, 'error');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [manifest?.doc_id, manifest?.revision]);

  // Load text spans on demand when using 'edit-text' tool
  useEffect(() => {
    if (!manifest || studioMode !== 'canvas' || canvasTool !== 'edit-text') {
      setPageSpans([]);
      return;
    }
    let cancelled = false;
    setLoadingSpans(true);
    pdfxApi
      .getPageTextSpans(manifest.doc_id, activePageIndex)
      .then((spans) => {
        if (!cancelled) setPageSpans(spans);
      })
      .catch(() => {
        if (!cancelled) setPageSpans([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingSpans(false);
      });
    return () => {
      cancelled = true;
    };
  }, [manifest?.doc_id, manifest?.revision, activePageIndex, studioMode, canvasTool]);

  const applyManifestUpdate = useCallback(
    (next: DocumentManifest, msg?: string) => {
      setManifest(next);
      setDirtyFormValues({});
      setSelectedOrgPages((prev) => prev.filter((i) => i < next.page_count));
      if (msg) notify(msg, 'success');
    },
    [notify]
  );

  // Undo / Redo keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!manifest || busy) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        if (manifest.can_undo) {
          e.preventDefault();
          void pdfxApi.undo(manifest.doc_id).then((m) => applyManifestUpdate(m, 'Reverted step'));
        }
      } else if (
        (e.ctrlKey || e.metaKey) &&
        (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))
      ) {
        if (manifest.can_redo) {
          e.preventDefault();
          void pdfxApi.redo(manifest.doc_id).then((m) => applyManifestUpdate(m, 'Restored step'));
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [manifest, busy, applyManifestUpdate]);

  const handleOpenManifestFromLaunchpad = (
    m: DocumentManifest,
    initialMode: StudioMode = 'canvas'
  ) => {
    setManifest(m);
    setActivePageIndex(0);
    setDraftOverlays([]);
    setRedactionBoxes([]);
    setDirtyFormValues({});
    setSelectedOrgPages([]);
    setStudioMode(initialMode);
    setCanvasTool('select');
  };

  const handleCommitOverlays = async () => {
    if (!manifest || draftOverlays.length === 0) return;
    setBusy(true);
    try {
      const next = await pdfxApi.applyCanvasOverlays(manifest.doc_id, draftOverlays);
      setDraftOverlays([]);
      setSelectedOverlayId(null);
      applyManifestUpdate(next, 'Committed canvas elements to PDF');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to apply canvas edits', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleChangeDirtyFormValue = (field: FormFieldInfo, val: string | boolean) => {
    const key = `${field.xref}:${field.name}`;
    setDirtyFormValues((prev) => ({ ...prev, [key]: val }));
  };

  const handleSaveDirtyForms = async (flatten = false) => {
    if (!manifest) return;
    const updates = Object.entries(dirtyFormValues).map(([key, value]) => {
      const [xrefStr, ...rest] = key.split(':');
      return {
        xref: Number(xrefStr),
        name: rest.join(':'),
        value,
      };
    });
    setBusy(true);
    try {
      const next = await pdfxApi.updateFormFields(manifest.doc_id, updates, flatten);
      applyManifestUpdate(
        next,
        flatten ? 'Saved & flattened AcroForm fields' : 'Saved AcroForm field values'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update form fields', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmCreateField = async () => {
    if (!manifest || !pendingNewFieldRect) return;
    const mapKind: Record<string, 'text' | 'textarea' | 'checkbox' | 'combobox'> = {
      'draw-text': 'text',
      'draw-textarea': 'textarea',
      'draw-checkbox': 'checkbox',
      'draw-combobox': 'combobox',
    };
    const fieldType = mapKind[formTool] || 'text';
    setBusy(true);
    try {
      const next = await pdfxApi.createFormField(manifest.doc_id, {
        page_index: activePageIndex,
        name: newFieldName || `field_${manifest.fields.length + 1}`,
        label: newFieldName || 'Field',
        field_type: fieldType,
        nx: pendingNewFieldRect.nx,
        ny: pendingNewFieldRect.ny,
        nw: pendingNewFieldRect.nw,
        nh: pendingNewFieldRect.nh,
        default_value: fieldType === 'checkbox' ? newFieldDefault === 'true' : newFieldDefault,
        options:
          fieldType === 'combobox'
            ? newFieldOptions
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
            : [],
        font_size: 10.5,
        required: newFieldRequired,
        read_only: false,
      });
      setPendingNewFieldRect(null);
      setFormTool('inspect');
      applyManifestUpdate(next, `Created interactive ${fieldType} field`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Create field failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!manifest) {
    return (
      <>
        <Launchpad onOpenManifest={handleOpenManifestFromLaunchpad} notify={notify} />
        <div className="toast-stack">
          {toasts.map((t) => (
            <div key={t.id} className={`toast-item ${t.kind}`}>
              {t.text}
            </div>
          ))}
        </div>
      </>
    );
  }

  return (
    <div className="studio-root">
      {/* TOP INSTRUMENT COMMAND BAR */}
      <header className="studio-topbar">
        <div className="topbar-left">
          <div
            className="brand-mark"
            style={{ width: 30, height: 30, fontSize: 13, cursor: 'pointer' }}
            title="Return to PDFX Launchpad / Multi-File Workbench"
            onClick={() => setManifest(null)}
          >
            PX
          </div>

          <button
            className="btn btn-sm"
            onClick={() => setManifest(null)}
            title="Open another file or run multi-PDF merge"
          >
            <FolderOpen size={13} /> Workbench
          </button>

          <input
            className="filename-input"
            value={filenameDraft}
            onChange={(e) => setFilenameDraft(e.target.value)}
            onBlur={() => {
              if (filenameDraft.trim() && filenameDraft !== manifest.filename) {
                void pdfxApi
                  .renameDocument(manifest.doc_id, filenameDraft)
                  .then((m) => setManifest(m));
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            }}
            title="Click to rename output PDF"
          />
        </div>

        {/* 5-MODE PRECISION SELECTOR */}
        <nav className="mode-rail">
          {(
            [
              ['organize', '01', 'Organize'],
              ['canvas', '02', 'Canvas & Text'],
              ['forms', '03', `Forms (${manifest.fields.length})`],
              ['redact', '04', 'Redact & Vault'],
              ['finishing', '05', 'Finishing'],
            ] as Array<[StudioMode, string, string]>
          ).map(([id, num, label]) => (
            <button
              key={id}
              className={`mode-tab ${studioMode === id ? 'active' : ''}`}
              onClick={() => setStudioMode(id)}
            >
              <span className="mode-tab-num">{num}</span>
              <span>{label}</span>
            </button>
          ))}
        </nav>

        {/* UNDO / REDO / REVISION HISTORY / DOWNLOAD */}
        <div className="topbar-right" style={{ position: 'relative' }}>
          <button
            className="btn btn-icon btn-sm"
            disabled={busy || !manifest.can_undo}
            onClick={async () => {
              setBusy(true);
              try {
                const m = await pdfxApi.undo(manifest.doc_id);
                applyManifestUpdate(m, 'Undo');
              } finally {
                setBusy(false);
              }
            }}
            title="Undo (Ctrl+Z)"
          >
            <Undo2 size={14} />
          </button>

          <button
            className="btn btn-icon btn-sm"
            disabled={busy || !manifest.can_redo}
            onClick={async () => {
              setBusy(true);
              try {
                const m = await pdfxApi.redo(manifest.doc_id);
                applyManifestUpdate(m, 'Redo');
              } finally {
                setBusy(false);
              }
            }}
            title="Redo (Ctrl+Y)"
          >
            <Redo2 size={14} />
          </button>

          <button
            className="btn btn-sm mono"
            onClick={() => setShowHistory((s) => !s)}
            title="Inspect Revision History Timeline"
          >
            <History size={13} /> R.{manifest.revision}
          </button>

          <a
            className="btn btn-primary"
            style={{ textDecoration: 'none' }}
            href={pdfxApi.getDocumentFileUrl(manifest.doc_id, manifest.revision, true)}
            download={manifest.filename}
          >
            <Download size={14} /> Export PDF
          </a>

          {/* REVISION TIMELINE POPOVER */}
          {showHistory && (
            <div
              style={{
                position: 'absolute',
                top: 42,
                right: 0,
                width: 320,
                background: 'var(--bg-chassis)',
                border: '1px solid var(--border-strong)',
                borderRadius: 8,
                padding: 12,
                boxShadow: '0 20px 50px rgba(0,0,0,0.75)',
                zIndex: 60,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: 8,
                }}
              >
                <span className="mono" style={{ fontSize: 11, color: 'var(--accent-signal)' }}>
                  REVISION TIMELINE ({manifest.history.length})
                </span>
                <button
                  className="btn btn-icon"
                  style={{ width: 22, height: 22 }}
                  onClick={() => setShowHistory(false)}
                >
                  <X size={12} />
                </button>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 260, overflowY: 'auto' }}>
                {[...manifest.history].reverse().map((step) => {
                  const isCurrent = step.revision === manifest.revision;
                  return (
                    <button
                      key={step.revision}
                      className="btn btn-sm"
                      style={{
                        justifyContent: 'space-between',
                        borderColor: isCurrent ? 'var(--accent-signal)' : undefined,
                        height: 'auto',
                        padding: '6px 9px',
                      }}
                      disabled={busy || isCurrent}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          const m = await pdfxApi.restoreRevision(manifest.doc_id, step.revision);
                          setShowHistory(false);
                          applyManifestUpdate(m, `Jumped to revision R.${step.revision}`);
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      <div style={{ textAlign: 'left' }}>
                        <div style={{ fontSize: 12, fontWeight: 600 }}>
                          R.{step.revision} — {step.label}
                        </div>
                        <div className="mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                          {step.timestamp} · {formatBytes(step.size_bytes)}
                        </div>
                      </div>
                      {isCurrent && (
                        <span className="mini-pill" style={{ color: 'var(--accent-signal)' }}>
                          HEAD
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </header>

      {/* MAIN 3-PANE STUDIO BODY */}
      <main className={`studio-body ${studioMode === 'organize' ? 'organize-expanded' : ''}`}>
        {studioMode !== 'organize' && (
          <PageFilmstrip
            manifest={manifest}
            pdfDoc={pdfDoc}
            activePageIndex={activePageIndex}
            onSelectPage={setActivePageIndex}
            onReorderPages={async (order) => {
              setBusy(true);
              try {
                const m = await pdfxApi.reorderPages(manifest.doc_id, order);
                applyManifestUpdate(m, 'Reordered pages');
              } catch (err) {
                notify(err instanceof Error ? err.message : 'Reorder failed', 'error');
              } finally {
                setBusy(false);
              }
            }}
            onRotatePage={async (idx) => {
              setBusy(true);
              try {
                const m = await pdfxApi.rotatePages(manifest.doc_id, [idx], 90);
                applyManifestUpdate(m, `Rotated page ${idx + 1}`);
              } finally {
                setBusy(false);
              }
            }}
            onDeletePage={async (idx) => {
              setBusy(true);
              try {
                const m = await pdfxApi.deletePages(manifest.doc_id, [idx]);
                applyManifestUpdate(m, `Deleted page ${idx + 1}`);
              } catch (err) {
                notify(err instanceof Error ? err.message : 'Delete failed', 'error');
              } finally {
                setBusy(false);
              }
            }}
            onInsertBlank={async (atIdx) => {
              setBusy(true);
              try {
                const p = manifest.pages[activePageIndex];
                const m = await pdfxApi.insertBlankPage(
                  manifest.doc_id,
                  atIdx,
                  p?.width_pt || 612,
                  p?.height_pt || 792
                );
                applyManifestUpdate(m, 'Inserted blank sheet');
              } finally {
                setBusy(false);
              }
            }}
            onInsertPdfFile={async (file) => {
              setBusy(true);
              try {
                const m = await pdfxApi.insertPdfIntoDocument(
                  manifest.doc_id,
                  file,
                  activePageIndex + 1
                );
                applyManifestUpdate(m, `Merged "${file.name}" into document`);
              } catch (err) {
                notify(err instanceof Error ? err.message : 'Merge failed', 'error');
              } finally {
                setBusy(false);
              }
            }}
            onUpdateToc={async (entries) => {
              setBusy(true);
              try {
                const m = await pdfxApi.updateToc(manifest.doc_id, entries);
                applyManifestUpdate(m, `Saved ${m.toc.length} outline bookmark(s)`);
              } catch (err) {
                notify(err instanceof Error ? err.message : 'Bookmark update failed', 'error');
              } finally {
                setBusy(false);
              }
            }}
            onSplitByBookmarks={async () => {
              setBusy(true);
              try {
                const outZip = manifest.filename.replace(/\.pdf$/i, '') + '_chapters.zip';
                const count = await pdfxApi.downloadSplitByBookmarksZip(
                  manifest.doc_id,
                  outZip,
                  1
                );
                notify(`Split document into ${count} chapter PDF(s)`, 'success');
              } catch (err) {
                notify(err instanceof Error ? err.message : 'Split by chapters failed', 'error');
              } finally {
                setBusy(false);
              }
            }}
            busy={busy}
          />
        )}

        {studioMode === 'organize' ? (
          <OrganizeGrid
            manifest={manifest}
            pdfDoc={pdfDoc}
            selectedPages={selectedOrgPages}
            onChangeSelectedPages={setSelectedOrgPages}
            onReorderPages={async (order) => {
              setBusy(true);
              try {
                const m = await pdfxApi.reorderPages(manifest.doc_id, order);
                applyManifestUpdate(m, 'Updated sheet sequence');
              } catch (err) {
                notify(err instanceof Error ? err.message : 'Reorder failed', 'error');
              } finally {
                setBusy(false);
              }
            }}
            onRotatePages={async (indices, angle) => {
              setBusy(true);
              try {
                const m = await pdfxApi.rotatePages(manifest.doc_id, indices, angle);
                applyManifestUpdate(m, `Rotated ${indices.length} page(s)`);
              } finally {
                setBusy(false);
              }
            }}
            onDeletePages={async (indices) => {
              setBusy(true);
              try {
                const m = await pdfxApi.deletePages(manifest.doc_id, indices);
                setSelectedOrgPages([]);
                applyManifestUpdate(m, `Deleted ${indices.length} page(s)`);
              } catch (err) {
                notify(err instanceof Error ? err.message : 'Delete failed', 'error');
              } finally {
                setBusy(false);
              }
            }}
            onInsertBlank={async (atIdx) => {
              setBusy(true);
              try {
                const m = await pdfxApi.insertBlankPage(manifest.doc_id, atIdx, 612, 792);
                applyManifestUpdate(m, 'Appended blank sheet');
              } finally {
                setBusy(false);
              }
            }}
            onInsertPdfFile={async (file, atIdx) => {
              setBusy(true);
              try {
                const m = await pdfxApi.insertPdfIntoDocument(manifest.doc_id, file, atIdx);
                applyManifestUpdate(m, `Merged "${file.name}"`);
              } catch (err) {
                notify(err instanceof Error ? err.message : 'Merge failed', 'error');
              } finally {
                setBusy(false);
              }
            }}
            onExtractSelected={async (rangeSpec) => {
              setBusy(true);
              try {
                const nextM = await pdfxApi.extractPagesToNewSession(manifest.doc_id, rangeSpec);
                applyManifestUpdate(nextM, `Extracted pages (${rangeSpec}) to Studio`);
              } catch (err) {
                notify(err instanceof Error ? err.message : 'Extract failed', 'error');
              } finally {
                setBusy(false);
              }
            }}
            onJumpToCanvasPage={(idx) => {
              setActivePageIndex(idx);
              setStudioMode('canvas');
            }}
            busy={busy}
          />
        ) : (
          <InteractivePageCanvas
            manifest={manifest}
            pdfDoc={pdfDoc}
            activePageIndex={activePageIndex}
            onSelectPage={setActivePageIndex}
            studioMode={studioMode}
            canvasTool={canvasTool}
            onChangeCanvasTool={setCanvasTool}
            activeColor={activeColor}
            onChangeActiveColor={setActiveColor}
            stampPreset={stampPreset}
            draftOverlays={draftOverlays}
            onChangeDraftOverlays={setDraftOverlays}
            selectedOverlayId={selectedOverlayId}
            onSelectOverlayId={setSelectedOverlayId}
            onCommitDraftOverlays={handleCommitOverlays}
            onOpenSignaturePad={() => setSignatureModalOpen(true)}
            pageSpans={pageSpans}
            loadingSpans={loadingSpans}
            onEditTextSpan={async (payload) => {
              setBusy(true);
              try {
                const nextM = await pdfxApi.editTextSpan(manifest.doc_id, payload);
                applyManifestUpdate(nextM, 'Rewrote PDF text span in-place');
              } catch (err) {
                notify(err instanceof Error ? err.message : 'Text edit failed', 'error');
              } finally {
                setBusy(false);
              }
            }}
            cropMargins={cropMargins}
            formTool={formTool}
            onChangeFormTool={setFormTool}
            dirtyFormValues={dirtyFormValues}
            onChangeDirtyFormValue={handleChangeDirtyFormValue}
            selectedFieldXref={selectedFieldXref}
            onSelectFieldXref={setSelectedFieldXref}
            onSaveDirtyForms={() => void handleSaveDirtyForms(false)}
            onRequestCreateFieldAtRect={(rect) => {
              setNewFieldName(`field_${manifest.fields.length + 1}`);
              setNewFieldDefault('');
              setPendingNewFieldRect(rect);
            }}
            redactionBoxes={redactionBoxes}
            onChangeRedactionBoxes={setRedactionBoxes}
            redactionLabel={redactionLabel}
            redactionFillHex={redactionFillHex}
            busy={busy}
          />
        )}

        <InspectorPanel
          manifest={manifest}
          studioMode={studioMode}
          activePageIndex={activePageIndex}
          onSelectPage={setActivePageIndex}
          onManifestUpdated={applyManifestUpdate}
          notify={notify}
          canvasTool={canvasTool}
          stampPreset={stampPreset}
          onChangeStampPreset={setStampPreset}
          draftOverlays={draftOverlays}
          onChangeDraftOverlays={setDraftOverlays}
          selectedOverlayId={selectedOverlayId}
          cropMargins={cropMargins}
          onChangeCropMargins={setCropMargins}
          dirtyFormValues={dirtyFormValues}
          onChangeDirtyFormValue={handleChangeDirtyFormValue}
          selectedFieldXref={selectedFieldXref}
          onSelectFieldXref={setSelectedFieldXref}
          onSaveDirtyForms={(flatten) => void handleSaveDirtyForms(flatten)}
          redactionBoxes={redactionBoxes}
          onClearRedactionBoxes={() => setRedactionBoxes([])}
          redactionLabel={redactionLabel}
          onChangeRedactionLabel={setRedactionLabel}
          redactionFillHex={redactionFillHex}
          onChangeRedactionFillHex={setRedactionFillHex}
          busy={busy}
          setBusy={setBusy}
        />
      </main>

      {/* SIGNATURE & INK PAD MODAL */}
      <SignatureModal
        open={signatureModalOpen}
        onClose={() => setSignatureModalOpen(false)}
        onConfirm={(dataUrl) => {
          const id = `sig-${Date.now()}`;
          const sigItem: DraftOverlayItem = {
            id,
            kind: 'signature',
            page_index: activePageIndex,
            nx: 0.12,
            ny: 0.30,
            nw: 0.32,
            nh: 0.09,
            text: 'Signature',
            sublabel: '',
            font_family: 'helv',
            font_size: 12,
            bold: false,
            italic: false,
            color_hex: '#0F172A',
            fill_hex: null,
            stroke_width: 1,
            opacity: 1,
            rotation: 0,
            data_url: dataUrl,
          };
          setDraftOverlays((prev) => [...prev, sigItem]);
          setSelectedOverlayId(id);
          setStudioMode('canvas');
          setCanvasTool('select');
          setSignatureModalOpen(false);
          notify('Placed signature on sheet — drag/resize, then click "Commit to PDF Stream"', 'info');
        }}
      />

      {/* MINT NEW ACROFORM FIELD MODAL */}
      {pendingNewFieldRect && (
        <div className="modal-backdrop" onClick={() => setPendingNewFieldRect(null)}>
          <div className="modal-card" style={{ maxWidth: 430 }} onClick={(e) => e.stopPropagation()}>
            <div className="workbench-title" style={{ marginBottom: 12 }}>
              Mint Interactive AcroForm Widget
            </div>
            <label className="field-label">Field Key Name (Unique ID)</label>
            <input
              className="input mono"
              autoFocus
              value={newFieldName}
              onChange={(e) => setNewFieldName(e.target.value)}
            />

            {formTool === 'draw-combobox' && (
              <div style={{ marginTop: 10 }}>
                <label className="field-label">Dropdown Options (comma separated)</label>
                <input
                  className="input"
                  value={newFieldOptions}
                  onChange={(e) => setNewFieldOptions(e.target.value)}
                />
              </div>
            )}

            <div style={{ marginTop: 10 }}>
              <label className="field-label">
                {formTool === 'draw-checkbox' ? 'Initial State' : 'Default Value'}
              </label>
              {formTool === 'draw-checkbox' ? (
                <select
                  className="select"
                  value={newFieldDefault || 'false'}
                  onChange={(e) => setNewFieldDefault(e.target.value)}
                >
                  <option value="false">Unchecked</option>
                  <option value="true">Checked</option>
                </select>
              ) : (
                <input
                  className="input"
                  value={newFieldDefault}
                  onChange={(e) => setNewFieldDefault(e.target.value)}
                  placeholder="Optional default text..."
                />
              )}
            </div>

            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                marginTop: 12,
                fontSize: 12.5,
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={newFieldRequired}
                onChange={(e) => setNewFieldRequired(e.target.checked)}
              />
              Mark field as Required (*)
            </label>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button className="btn" onClick={() => setPendingNewFieldRect(null)}>
                Cancel
              </button>
              <button
                className="btn btn-primary"
                disabled={busy || !newFieldName.trim()}
                onClick={() => void handleConfirmCreateField()}
              >
                Create Widget on Page {activePageIndex + 1}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TOAST NOTIFICATIONS */}
      <div className="toast-stack">
        {toasts.map((t) => (
          <div key={t.id} className={`toast-item ${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
};
