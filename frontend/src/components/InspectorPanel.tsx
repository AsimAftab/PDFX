import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileArchive,
  FileCode2,
  FileText,
  Flame,
  Hash,
  ImageDown,
  Lock,
  Minimize2,
  Scissors,
  Search,
  ShieldAlert,
  Sparkles,
  Stamp,
  Trash2,
  Wand2,
} from 'lucide-react';
import { formatBytes, pdfxApi, triggerBlobDownload } from '../api/client';
import type {
  CanvasTool,
  DocumentManifest,
  DraftOverlayItem,
  DraftRedactionBox,
  FormFieldInfo,
  RegexPreset,
  StudioMode,
} from '../types/pdfx';

interface InspectorPanelProps {
  manifest: DocumentManifest;
  studioMode: StudioMode;
  activePageIndex: number;
  onSelectPage: (index: number) => void;
  onManifestUpdated: (m: DocumentManifest, message?: string) => void;
  notify: (msg: string, kind?: 'info' | 'success' | 'error') => void;

  // Canvas state
  canvasTool: CanvasTool;
  stampPreset: { label: string; sublabel: string; color: string };
  onChangeStampPreset: (preset: { label: string; sublabel: string; color: string }) => void;
  draftOverlays: DraftOverlayItem[];
  onChangeDraftOverlays: React.Dispatch<React.SetStateAction<DraftOverlayItem[]>>;
  selectedOverlayId: string | null;
  cropMargins: { left_pt: number; top_pt: number; right_pt: number; bottom_pt: number };
  onChangeCropMargins: React.Dispatch<
    React.SetStateAction<{ left_pt: number; top_pt: number; right_pt: number; bottom_pt: number }>
  >;

  // Forms state
  dirtyFormValues: Record<string, string | boolean>;
  onChangeDirtyFormValue: (field: FormFieldInfo, val: string | boolean) => void;
  selectedFieldXref: number | null;
  onSelectFieldXref: (xref: number | null) => void;
  onSaveDirtyForms: (flatten?: boolean) => void;

  // Redaction state
  redactionBoxes: DraftRedactionBox[];
  onClearRedactionBoxes: () => void;
  redactionLabel: string;
  onChangeRedactionLabel: (s: string) => void;
  redactionFillHex: string;
  onChangeRedactionFillHex: (s: string) => void;

  busy: boolean;
  setBusy: (b: boolean) => void;
}

const STAMP_PRESETS = [
  { label: 'APPROVED', sublabel: 'QA VERIFIED', color: '#111111' },
  { label: 'CONFIDENTIAL', sublabel: 'DO NOT DISTRIBUTE', color: '#0A0A0A' },
  { label: 'DRAFT', sublabel: 'WORK IN PROGRESS', color: '#404040' },
  { label: 'FINAL', sublabel: 'AUTHORIZED RELEASE', color: '#171717' },
  { label: 'VOID', sublabel: 'SUPERSEDED', color: '#262626' },
  { label: 'REVIEWED', sublabel: 'ENGINEERING SIGN-OFF', color: '#333333' },
];

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  manifest,
  studioMode,
  activePageIndex,
  onSelectPage,
  onManifestUpdated,
  notify,
  canvasTool,
  stampPreset,
  onChangeStampPreset,
  draftOverlays,
  onChangeDraftOverlays,
  selectedOverlayId,
  cropMargins,
  onChangeCropMargins,
  dirtyFormValues,
  onChangeDirtyFormValue,
  selectedFieldXref,
  onSelectFieldXref,
  onSaveDirtyForms,
  redactionBoxes,
  onClearRedactionBoxes,
  redactionLabel,
  onChangeRedactionLabel,
  redactionFillHex,
  onChangeRedactionFillHex,
  busy,
  setBusy,
}) => {
  // Split & Extract state
  const [splitMode, setSplitMode] = useState<'ranges' | 'every_n' | 'burst'>('ranges');
  const [splitRanges, setSplitRanges] = useState('1; 2-3');
  const [splitEveryN, setSplitEveryN] = useState(1);
  const [extractRange, setExtractRange] = useState('1');

  // Find & Replace state
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');

  // Crop scope
  const [cropAllPages, setCropAllPages] = useState(false);

  // Redaction search & regex presets
  const [redactTermsInput, setRedactTermsInput] = useState('');
  const [regexPresets, setRegexPresets] = useState<RegexPreset[]>([]);

  // Security AES-256 state
  const [userPassword, setUserPassword] = useState('');
  const [ownerPassword, setOwnerPassword] = useState('');
  const [allowPrint, setAllowPrint] = useState(true);
  const [allowCopy, setAllowCopy] = useState(false);
  const [allowAnnotate, setAllowAnnotate] = useState(false);
  const [allowFormFill, setAllowFormFill] = useState(true);

  // Metadata state
  const [metaTitle, setMetaTitle] = useState(manifest.metadata.title);
  const [metaAuthor, setMetaAuthor] = useState(manifest.metadata.author);
  const [metaSubject, setMetaSubject] = useState(manifest.metadata.subject);
  const [metaKeywords, setMetaKeywords] = useState(manifest.metadata.keywords);

  useEffect(() => {
    setMetaTitle(manifest.metadata.title);
    setMetaAuthor(manifest.metadata.author);
    setMetaSubject(manifest.metadata.subject);
    setMetaKeywords(manifest.metadata.keywords);
  }, [manifest.doc_id, manifest.revision, manifest.metadata]);

  // Finishing state
  const [wmText, setWmText] = useState('CONFIDENTIAL');
  const [wmMode, setWmMode] = useState<'center' | 'tiled' | 'header' | 'footer'>('center');
  const [wmOpacity, setWmOpacity] = useState(0.18);
  const [wmRotation, setWmRotation] = useState(-35);
  const [wmFontSize, setWmFontSize] = useState(48);
  const [wmColor, setWmColor] = useState('#64748B');

  const [pnPosition, setPnPosition] = useState<
    'bottom-right' | 'bottom-center' | 'bottom-left' | 'top-right' | 'top-center' | 'top-left'
  >('bottom-right');
  const [pnTemplate, setPnTemplate] = useState('Page {n} of {total}');
  const [pnStart, setPnStart] = useState(1);
  const [pnSkipFirst, setPnSkipFirst] = useState(false);

  const [downsampleImages, setDownsampleImages] = useState(true);
  const [compressGrayscale, setCompressGrayscale] = useState(false);
  const [maxDpi, setMaxDpi] = useState(140);
  const [jpegQuality, setJpegQuality] = useState(75);
  const [lastCompressionDelta, setLastCompressionDelta] = useState<{
    before: number;
    after: number;
    saved: number;
  } | null>(null);

  const [scanOrientation, setScanOrientation] = useState<
    'uniform_portrait' | 'uniform_landscape' | 'keep'
  >('uniform_portrait');
  const [scanEnhanceMode, setScanEnhanceMode] = useState<
    'none' | 'magic_scan' | 'crisp_bw' | 'vivid'
  >('magic_scan');

  const [exportImgFmt, setExportImgFmt] = useState<'png' | 'jpg'>('png');
  const [exportImgDpi, setExportImgDpi] = useState(150);
  const [exportImgRanges, setExportImgRanges] = useState('');
  const [extractedTextModal, setExtractedTextModal] = useState<{
    markdown: string;
    plain_text: string;
    word_count: number;
    char_count: number;
  } | null>(null);
  const [textModalTab, setTextModalTab] = useState<'markdown' | 'plain'>('markdown');

  const selectedOverlay = draftOverlays.find((x) => x.id === selectedOverlayId) || null;
  const sizeDelta = manifest.file_size_bytes - manifest.original_size_bytes;

  const toggleRegexPreset = (p: RegexPreset) => {
    setRegexPresets((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]));
  };

  return (
    <aside className="inspector-pane">
      <div className="pane-subbar">
        <span>INSPECTOR // {studioMode.toUpperCase()}</span>
        <span className="mono" style={{ color: 'var(--accent-signal)' }}>
          REV.{String(manifest.revision).padStart(2, '0')}
        </span>
      </div>

      <div className="inspector-scroll">
        {/* TELEMETRY SUMMARY */}
        <div className="inspector-section">
          <div className="section-heading">
            <span>Document Telemetry</span>
            <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
              {manifest.pdf_version}
            </span>
          </div>
          <div className="stat-grid">
            <div className="stat-cell">
              <div className="stat-label">Stream Size</div>
              <div className="stat-val">
                {formatBytes(manifest.file_size_bytes)}
                {sizeDelta !== 0 && (
                  <span
                    style={{
                      fontSize: 10,
                      marginLeft: 5,
                      color: sizeDelta < 0 ? 'var(--accent-emerald)' : 'var(--text-muted)',
                    }}
                  >
                    ({sizeDelta > 0 ? '+' : ''}
                    {formatBytes(sizeDelta)})
                  </span>
                )}
              </div>
            </div>
            <div className="stat-cell">
              <div className="stat-label">Sheets / Fields</div>
              <div className="stat-val">
                {manifest.page_count}P · {manifest.fields.length}F
              </div>
            </div>
            <div className="stat-cell">
              <div className="stat-label">Fonts / Images</div>
              <div className="stat-val">
                {manifest.font_count}Fnt · {manifest.embedded_image_count}Img
              </div>
            </div>
            <div className="stat-cell">
              <div className="stat-label">Encryption</div>
              <div className="stat-val" style={{ color: manifest.was_encrypted ? 'var(--accent-amber)' : 'var(--accent-emerald)' }}>
                {manifest.was_encrypted ? 'Unlocked' : 'Open'}
              </div>
            </div>
          </div>
        </div>

        {/* ================================================================
            MODE 1: ORGANIZE & SPLIT
            ================================================================ */}
        {studioMode === 'organize' && (
          <>
            <div className="inspector-section">
              <div className="section-heading">
                <span>Split PDF into Archive (.ZIP)</span>
                <Scissors size={14} color="var(--accent-signal)" />
              </div>
              <label className="field-label">Split Strategy</label>
              <select
                className="select"
                value={splitMode}
                onChange={(e) => setSplitMode(e.target.value as 'ranges' | 'every_n' | 'burst')}
              >
                <option value="ranges">Custom Page Groups (semicolon separated)</option>
                <option value="every_n">Fixed Chunk Size (Every N Pages)</option>
                <option value="burst">Burst Every Single Page into Separate PDF</option>
              </select>

              {splitMode === 'ranges' && (
                <div style={{ marginTop: 10 }}>
                  <label className="field-label">Page Groups (e.g. 1; 2-3)</label>
                  <input
                    className="input mono"
                    value={splitRanges}
                    onChange={(e) => setSplitRanges(e.target.value)}
                    placeholder="1-2; 3-4"
                  />
                </div>
              )}

              {splitMode === 'every_n' && (
                <div style={{ marginTop: 10 }}>
                  <label className="field-label">Pages per Split File</label>
                  <input
                    type="number"
                    className="input mono"
                    min={1}
                    max={manifest.page_count}
                    value={splitEveryN}
                    onChange={(e) => setSplitEveryN(Number(e.target.value))}
                  />
                </div>
              )}

              <button
                className="btn btn-primary"
                style={{ width: '100%', marginTop: 12 }}
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const outZip = manifest.filename.replace(/\.pdf$/i, '') + '_split.zip';
                    await pdfxApi.downloadSplitZip(
                      manifest.doc_id,
                      splitMode,
                      splitRanges,
                      splitEveryN,
                      outZip
                    );
                    notify(`Downloaded split archive "${outZip}"`, 'success');
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Split failed', 'error');
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <FileArchive size={14} /> Split & Download ZIP
              </button>
            </div>

            <div className="inspector-section">
              <div className="section-heading">
                <span>Extract Subset to Studio</span>
              </div>
              <label className="field-label">Page Range (e.g. 1-2, 4)</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="input mono"
                  value={extractRange}
                  onChange={(e) => setExtractRange(e.target.value)}
                />
                <button
                  className="btn btn-cyan"
                  disabled={busy || !extractRange.trim()}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const nextM = await pdfxApi.extractPagesToNewSession(
                        manifest.doc_id,
                        extractRange
                      );
                      onManifestUpdated(nextM, `Opened extracted subset (${nextM.page_count}p)`);
                    } catch (err) {
                      notify(err instanceof Error ? err.message : 'Extract failed', 'error');
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Extract
                </button>
              </div>
            </div>
          </>
        )}

        {/* ================================================================
            MODE 2: CANVAS, TEXT SURGERY, STAMPS & CROP
            ================================================================ */}
        {studioMode === 'canvas' && (
          <>
            {selectedOverlay && (
              <div className="inspector-section" style={{ borderColor: 'var(--accent-signal-border)' }}>
                <div className="section-heading">
                  <span>Selected {selectedOverlay.kind.toUpperCase()} Element</span>
                </div>

                {(selectedOverlay.kind === 'text' || selectedOverlay.kind === 'stamp') && (
                  <div style={{ marginBottom: 10 }}>
                    <label className="field-label">Content / Label</label>
                    <textarea
                      className="textarea"
                      rows={2}
                      value={selectedOverlay.text}
                      onChange={(e) => {
                        const v = e.target.value;
                        onChangeDraftOverlays((prev) =>
                          prev.map((x) => (x.id === selectedOverlay.id ? { ...x, text: v } : x))
                        );
                      }}
                    />
                  </div>
                )}

                {selectedOverlay.kind === 'stamp' && (
                  <div style={{ marginBottom: 10 }}>
                    <label className="field-label">Stamp Sub-Label</label>
                    <input
                      className="input mono"
                      value={selectedOverlay.sublabel}
                      onChange={(e) => {
                        const v = e.target.value;
                        onChangeDraftOverlays((prev) =>
                          prev.map((x) => (x.id === selectedOverlay.id ? { ...x, sublabel: v } : x))
                        );
                      }}
                    />
                  </div>
                )}

                {selectedOverlay.kind === 'text' && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 80px', gap: 8, marginBottom: 10 }}>
                    <div>
                      <label className="field-label">Typeface</label>
                      <select
                        className="select"
                        value={selectedOverlay.font_family}
                        onChange={(e) => {
                          const f = e.target.value as 'helv' | 'tiro' | 'cour';
                          onChangeDraftOverlays((prev) =>
                            prev.map((x) =>
                              x.id === selectedOverlay.id ? { ...x, font_family: f } : x
                            )
                          );
                        }}
                      >
                        <option value="helv">Helvetica Sans</option>
                        <option value="tiro">Times Serif</option>
                        <option value="cour">Courier Mono</option>
                      </select>
                    </div>
                    <div>
                      <label className="field-label">Size (pt)</label>
                      <input
                        type="number"
                        className="input mono"
                        min={6}
                        max={96}
                        value={selectedOverlay.font_size}
                        onChange={(e) => {
                          const s = Number(e.target.value);
                          onChangeDraftOverlays((prev) =>
                            prev.map((x) =>
                              x.id === selectedOverlay.id ? { ...x, font_size: s } : x
                            )
                          );
                        }}
                      />
                    </div>
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <div>
                    <label className="field-label">Color</label>
                    <input
                      type="color"
                      value={selectedOverlay.color_hex}
                      onChange={(e) => {
                        const c = e.target.value;
                        onChangeDraftOverlays((prev) =>
                          prev.map((x) => (x.id === selectedOverlay.id ? { ...x, color_hex: c } : x))
                        );
                      }}
                      style={{ width: '100%', height: 32, border: 'none', background: 'none' }}
                    />
                  </div>
                  <div>
                    <label className="field-label">
                      Opacity ({Math.round(selectedOverlay.opacity * 100)}%)
                    </label>
                    <input
                      type="range"
                      min={0.1}
                      max={1}
                      step={0.05}
                      value={selectedOverlay.opacity}
                      onChange={(e) => {
                        const op = Number(e.target.value);
                        onChangeDraftOverlays((prev) =>
                          prev.map((x) => (x.id === selectedOverlay.id ? { ...x, opacity: op } : x))
                        );
                      }}
                      style={{ width: '100%' }}
                    />
                  </div>
                </div>
              </div>
            )}

            {canvasTool === 'crop' && (
              <div className="inspector-section" style={{ borderColor: 'var(--accent-cyan-border)' }}>
                <div className="section-heading">
                  <span>Precision Sheet Crop (PT)</span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  {(['top_pt', 'bottom_pt', 'left_pt', 'right_pt'] as const).map((k) => (
                    <div key={k}>
                      <label className="field-label">{k.replace('_pt', '')} margin</label>
                      <input
                        type="number"
                        className="input mono"
                        min={0}
                        max={300}
                        value={cropMargins[k]}
                        onChange={(e) =>
                          onChangeCropMargins((prev) => ({
                            ...prev,
                            [k]: Math.max(0, Number(e.target.value)),
                          }))
                        }
                      />
                    </div>
                  ))}
                </div>
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 12,
                    marginTop: 10,
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={cropAllPages}
                    onChange={(e) => setCropAllPages(e.target.checked)}
                  />
                  Apply crop margins to all {manifest.page_count} pages
                </label>
                <button
                  className="btn btn-cyan"
                  style={{ width: '100%', marginTop: 12 }}
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const targets = cropAllPages
                        ? manifest.pages.map((p) => p.index)
                        : [activePageIndex];
                      const nextM = await pdfxApi.cropPages(manifest.doc_id, targets, cropMargins);
                      onChangeCropMargins({ left_pt: 0, top_pt: 0, right_pt: 0, bottom_pt: 0 });
                      onManifestUpdated(nextM, 'Applied precision page crop');
                    } catch (err) {
                      notify(err instanceof Error ? err.message : 'Crop failed', 'error');
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Apply Crop Box
                </button>
              </div>
            )}

            <div className="inspector-section">
              <div className="section-heading">
                <span>Prepress Stamp Palette</span>
                <Stamp size={14} color="var(--accent-signal)" />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                {STAMP_PRESETS.map((st) => {
                  const isActive = stampPreset.label === st.label;
                  return (
                    <button
                      key={st.label}
                      className={`btn btn-sm ${isActive ? 'btn-primary' : ''}`}
                      style={{ fontWeight: 700 }}
                      onClick={() => onChangeStampPreset(st)}
                    >
                      {st.label}
                    </button>
                  );
                })}
              </div>
              <div style={{ marginTop: 8, fontSize: 11.5, color: 'var(--text-muted)' }}>
                Select the <strong>Stamp</strong> tool in the top canvas bar, then click/drag on the
                sheet to place "{stampPreset.label}".
              </div>
            </div>

            <div className="inspector-section">
              <div className="section-heading">
                <span>Global Find & Rewrite Text</span>
                <Search size={14} color="var(--accent-cyan)" />
              </div>
              <label className="field-label">Find Exact Phrase</label>
              <input
                className="input"
                value={findText}
                onChange={(e) => setFindText(e.target.value)}
                placeholder="e.g. Meridian Orbital Systems"
              />
              <label className="field-label" style={{ marginTop: 8 }}>
                Replace With
              </label>
              <input
                className="input"
                value={replaceText}
                onChange={(e) => setReplaceText(e.target.value)}
                placeholder="Replacement text..."
              />
              <button
                className="btn"
                style={{ width: '100%', marginTop: 10 }}
                disabled={busy || !findText.trim()}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const res = await pdfxApi.findAndReplaceText(manifest.doc_id, {
                      find_text: findText,
                      replace_text: replaceText,
                    });
                    if (res.replaced_count === 0) {
                      notify(`No matches found for "${findText}"`, 'info');
                    } else {
                      onManifestUpdated(
                        res.manifest,
                        `Replaced ${res.replaced_count} occurrence(s) across document`
                      );
                    }
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Find & replace failed', 'error');
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Rewrite All Matches
              </button>
            </div>
          </>
        )}

        {/* ================================================================
            MODE 3: ACROFORM FIELD INSPECTOR & BUILDER
            ================================================================ */}
        {studioMode === 'forms' && (
          <>
            <div className="inspector-section">
              <div className="section-heading">
                <span>AcroForm Fields ({manifest.fields.length})</span>
                <Sparkles size={14} color="var(--accent-cyan)" />
              </div>

              {manifest.fields.length === 0 ? (
                <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                  No interactive AcroForm fields in this document yet. Choose{' '}
                  <strong>+ Draw Text Input</strong>, <strong>+ Draw Checkbox</strong>, or{' '}
                  <strong>+ Draw Dropdown</strong> in the toolbar and drag on any page to create one!
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {manifest.fields.map((f) => {
                    const key = `${f.xref}:${f.name}`;
                    const val = key in dirtyFormValues ? dirtyFormValues[key] : f.value;
                    const isSel = selectedFieldXref === f.xref;
                    return (
                      <div
                        key={f.xref}
                        style={{
                          background: 'var(--bg-void)',
                          border: `1px solid ${
                            isSel ? 'var(--accent-cyan)' : 'var(--border-subtle)'
                          }`,
                          borderRadius: 6,
                          padding: 10,
                        }}
                        onClick={() => {
                          onSelectFieldXref(f.xref);
                          if (f.page_index !== activePageIndex) {
                            onSelectPage(f.page_index);
                          }
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            marginBottom: 6,
                          }}
                        >
                          <div>
                            <span className="mono" style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--accent-cyan)' }}>
                              {f.name}
                            </span>
                            <span className="mini-pill" style={{ marginLeft: 6 }}>
                              P.{f.page_index + 1} · {f.field_type}
                            </span>
                          </div>
                          <button
                            className="btn btn-icon"
                            style={{ width: 22, height: 22, color: 'var(--text-secondary)' }}
                            disabled={busy}
                            title="Delete AcroForm widget"
                            onClick={async (e) => {
                              e.stopPropagation();
                              setBusy(true);
                              try {
                                const nextM = await pdfxApi.deleteFormField(
                                  manifest.doc_id,
                                  f.page_index,
                                  f.xref,
                                  f.name
                                );
                                onManifestUpdated(nextM, `Deleted field "${f.name}"`);
                              } catch (err) {
                                notify(
                                  err instanceof Error ? err.message : 'Delete field failed',
                                  'error'
                                );
                              } finally {
                                setBusy(false);
                              }
                            }}
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>

                        {f.field_type === 'checkbox' ? (
                          <label
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 8,
                              fontSize: 12,
                              cursor: 'pointer',
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={Boolean(val)}
                              onChange={(e) => onChangeDirtyFormValue(f, e.target.checked)}
                            />
                            {val ? 'Checked (Yes)' : 'Unchecked (Off)'}
                          </label>
                        ) : f.field_type === 'combobox' || f.field_type === 'listbox' ? (
                          <select
                            className="select"
                            value={String(val || '')}
                            onChange={(e) => onChangeDirtyFormValue(f, e.target.value)}
                          >
                            {f.options.map((o) => (
                              <option key={o} value={o}>
                                {o}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            className="input"
                            value={String(val || '')}
                            onChange={(e) => onChangeDirtyFormValue(f, e.target.value)}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {manifest.fields.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
                  <button
                    className="btn btn-primary"
                    disabled={busy || Object.keys(dirtyFormValues).length === 0}
                    onClick={() => onSaveDirtyForms(false)}
                  >
                    <Check size={14} /> Apply Field Edits ({Object.keys(dirtyFormValues).length})
                  </button>
                  <button
                    className="btn"
                    disabled={busy}
                    onClick={async () => {
                      if (Object.keys(dirtyFormValues).length > 0) {
                        onSaveDirtyForms(true);
                        return;
                      }
                      setBusy(true);
                      try {
                        const nextM = await pdfxApi.flattenDocument(manifest.doc_id, true, false);
                        onManifestUpdated(nextM, 'Flattened all AcroForm widgets into page ink');
                      } catch (err) {
                        notify(err instanceof Error ? err.message : 'Flatten failed', 'error');
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    Bake / Flatten All Fields to Static Ink
                  </button>
                </div>
              )}
            </div>
          </>
        )}

        {/* ================================================================
            MODE 4: REDACT, VAULT ENCRYPTION & FORENSIC SANITIZER
            ================================================================ */}
        {studioMode === 'redact' && (
          <>
            <div className="inspector-section" style={{ borderColor: 'var(--border-strong)' }}>
              <div className="section-heading">
                <span>Content-Stream Redactor</span>
                <Flame size={14} color="var(--text-primary)" />
              </div>

              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 10 }}>
                Excises underlying PDF glyphs, vector paths, and raster pixels permanently—cannot be
                copy-pasted or recovered.
              </div>

              <label className="field-label">PII Pattern Presets (Auto-Scan All Pages)</label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginBottom: 10 }}>
                {(
                  [
                    ['email', 'Emails'],
                    ['phone', 'Phone Nos'],
                    ['ssn', 'SSN / Tax ID'],
                    ['credit_card', 'Card Numbers'],
                    ['ipv4', 'IPv4 Addrs'],
                    ['date', 'Dates'],
                  ] as Array<[RegexPreset, string]>
                ).map(([key, label]) => {
                  const active = regexPresets.includes(key);
                  return (
                    <button
                      key={key}
                      className={`btn btn-sm ${active ? 'btn-danger' : ''}`}
                      onClick={() => toggleRegexPreset(key)}
                    >
                      {active ? '✓ ' : ''}
                      {label}
                    </button>
                  );
                })}
              </div>

              <label className="field-label">Exact Words / Names to Scrub (comma separated)</label>
              <input
                className="input"
                value={redactTermsInput}
                onChange={(e) => setRedactTermsInput(e.target.value)}
                placeholder="e.g. Elena Vance, MOS-HELIOS-09"
              />

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 80px', gap: 8, marginTop: 10 }}>
                <div>
                  <label className="field-label">Overlay Stamp Text</label>
                  <input
                    className="input mono"
                    value={redactionLabel}
                    onChange={(e) => onChangeRedactionLabel(e.target.value)}
                    placeholder="[REDACTED]"
                  />
                </div>
                <div>
                  <label className="field-label">Fill Box</label>
                  <input
                    type="color"
                    value={redactionFillHex}
                    onChange={(e) => onChangeRedactionFillHex(e.target.value)}
                    style={{ width: '100%', height: 32, border: 'none', background: 'none' }}
                  />
                </div>
              </div>

              <div
                style={{
                  marginTop: 10,
                  fontSize: 11.5,
                  color: 'var(--text-secondary)',
                  display: 'flex',
                  justifyContent: 'space-between',
                }}
              >
                <span className="mono">Canvas Marquees: {redactionBoxes.length}</span>
                {redactionBoxes.length > 0 && (
                  <button
                    className="btn btn-sm"
                    style={{ height: 20, padding: '0 6px' }}
                    onClick={onClearRedactionBoxes}
                  >
                    Clear Boxes
                  </button>
                )}
              </div>

              <button
                className="btn btn-primary"
                style={{ width: '100%', marginTop: 12 }}
                disabled={
                  busy ||
                  (redactionBoxes.length === 0 &&
                    regexPresets.length === 0 &&
                    !redactTermsInput.trim())
                }
                onClick={async () => {
                  setBusy(true);
                  try {
                    const terms = redactTermsInput
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean);
                    const res = await pdfxApi.applyRedactions(manifest.doc_id, {
                      boxes: redactionBoxes,
                      search_terms: terms,
                      regex_presets: regexPresets,
                      fill_hex: redactionFillHex,
                      text_hex: '#FFFFFF',
                      overlay_text: redactionLabel,
                    });
                    onClearRedactionBoxes();
                    setRedactTermsInput('');
                    setRegexPresets([]);
                    if (res.redacted_count === 0) {
                      notify('No matching regions found to redact.', 'info');
                    } else {
                      onManifestUpdated(
                        res.manifest,
                        `Permanently scrubbed ${res.redacted_count} confidential region(s)`
                      );
                    }
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Redaction failed', 'error');
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <ShieldAlert size={14} /> Scrub Content Streams Now
              </button>
            </div>

            {/* AES-256 ENCRYPTION EXPORT */}
            <div className="inspector-section">
              <div className="section-heading">
                <span>AES-256 Cryptographic Lock</span>
                <Lock size={14} color="var(--accent-amber)" />
              </div>
              <label className="field-label">User Password (Required to Open)</label>
              <input
                type="password"
                className="input mono"
                value={userPassword}
                onChange={(e) => setUserPassword(e.target.value)}
                placeholder="Open password..."
              />
              <label className="field-label" style={{ marginTop: 8 }}>
                Owner Password (Permissions Master)
              </label>
              <input
                type="password"
                className="input mono"
                value={ownerPassword}
                onChange={(e) => setOwnerPassword(e.target.value)}
                placeholder="Optional owner password..."
              />

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 10, fontSize: 12 }}>
                <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input type="checkbox" checked={allowPrint} onChange={(e) => setAllowPrint(e.target.checked)} />
                  Allow Print
                </label>
                <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input type="checkbox" checked={allowCopy} onChange={(e) => setAllowCopy(e.target.checked)} />
                  Allow Copy
                </label>
                <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input type="checkbox" checked={allowFormFill} onChange={(e) => setAllowFormFill(e.target.checked)} />
                  Form Fill
                </label>
                <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input type="checkbox" checked={allowAnnotate} onChange={(e) => setAllowAnnotate(e.target.checked)} />
                  Annotate
                </label>
              </div>

              <button
                className="btn btn-cyan"
                style={{ width: '100%', marginTop: 12 }}
                disabled={busy || (!userPassword && !ownerPassword)}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const outName = manifest.filename.replace(/\.pdf$/i, '') + '_AES256.pdf';
                    await pdfxApi.downloadEncryptedPdf(
                      manifest.doc_id,
                      {
                        user_password: userPassword,
                        owner_password: ownerPassword,
                        allow_print: allowPrint,
                        allow_copy: allowCopy,
                        allow_annotate: allowAnnotate,
                        allow_form_fill: allowFormFill,
                        allow_modify: false,
                      },
                      outName
                    );
                    notify(`Exported 256-bit AES encrypted PDF "${outName}"`, 'success');
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Encryption failed', 'error');
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <Download size={14} /> Export AES-256 Protected PDF
              </button>
            </div>

            {/* METADATA & SANITIZER */}
            <div className="inspector-section">
              <div className="section-heading">
                <span>Metadata & Forensic Scrub</span>
              </div>
              <label className="field-label">Title</label>
              <input className="input" value={metaTitle} onChange={(e) => setMetaTitle(e.target.value)} />
              <label className="field-label" style={{ marginTop: 7 }}>Author</label>
              <input className="input" value={metaAuthor} onChange={(e) => setMetaAuthor(e.target.value)} />
              <label className="field-label" style={{ marginTop: 7 }}>Subject</label>
              <input className="input" value={metaSubject} onChange={(e) => setMetaSubject(e.target.value)} />
              <label className="field-label" style={{ marginTop: 7 }}>Keywords</label>
              <input className="input" value={metaKeywords} onChange={(e) => setMetaKeywords(e.target.value)} />

              <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <button
                  className="btn btn-sm btn-primary"
                  style={{ flex: 1 }}
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const nextM = await pdfxApi.updateMetadata(manifest.doc_id, {
                        title: metaTitle,
                        author: metaAuthor,
                        subject: metaSubject,
                        keywords: metaKeywords,
                        creator: 'PDFX Precision Studio',
                        producer: 'PDFX Engine',
                      });
                      onManifestUpdated(nextM, 'Updated document Info metadata');
                    } catch (err) {
                      notify(err instanceof Error ? err.message : 'Metadata update failed', 'error');
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Save Info
                </button>
                <button
                  className="btn btn-sm btn-danger"
                  style={{ flex: 1 }}
                  disabled={busy}
                  title="Strip Info dict, XMP XML, embedded JavaScript, thumbnails & attachments"
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const nextM = await pdfxApi.sanitizeDocument(manifest.doc_id, {
                        metadata: true,
                        xml_metadata: true,
                        javascript: true,
                        embedded_files: true,
                        attached_files: true,
                        thumbnails: true,
                        hidden_text: false,
                        remove_links: false,
                      });
                      onManifestUpdated(nextM, 'Sanitized all metadata, XMP, thumbnails & JS');
                    } catch (err) {
                      notify(err instanceof Error ? err.message : 'Sanitize failed', 'error');
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Sanitize All
                </button>
              </div>
            </div>
          </>
        )}

        {/* ================================================================
            MODE 5: FINISHING, WATERMARKS, PAGE NUMBERS, COMPRESS & CONVERT
            ================================================================ */}
        {studioMode === 'finishing' && (
          <>
            {/* WATERMARK */}
            <div className="inspector-section">
              <div className="section-heading">
                <span>Vector Watermark</span>
                <Stamp size={14} color="var(--accent-signal)" />
              </div>
              <label className="field-label">Watermark Text</label>
              <input className="input" value={wmText} onChange={(e) => setWmText(e.target.value)} />

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 84px', gap: 8, marginTop: 8 }}>
                <div>
                  <label className="field-label">Layout</label>
                  <select
                    className="select"
                    value={wmMode}
                    onChange={(e) =>
                      setWmMode(e.target.value as 'center' | 'tiled' | 'header' | 'footer')
                    }
                  >
                    <option value="center">Center Diagonal</option>
                    <option value="tiled">Security Tiled Matrix</option>
                    <option value="header">Top Header Band</option>
                    <option value="footer">Bottom Footer Band</option>
                  </select>
                </div>
                <div>
                  <label className="field-label">Angle (°)</label>
                  <input
                    type="number"
                    className="input mono"
                    value={wmRotation}
                    onChange={(e) => setWmRotation(Number(e.target.value))}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '76px 1fr 48px', gap: 8, marginTop: 8 }}>
                <div>
                  <label className="field-label">Size (pt)</label>
                  <input
                    type="number"
                    className="input mono"
                    min={10}
                    max={140}
                    value={wmFontSize}
                    onChange={(e) => setWmFontSize(Number(e.target.value))}
                  />
                </div>
                <div>
                  <label className="field-label">Opacity ({Math.round(wmOpacity * 100)}%)</label>
                  <input
                    type="range"
                    min={0.05}
                    max={0.85}
                    step={0.03}
                    value={wmOpacity}
                    onChange={(e) => setWmOpacity(Number(e.target.value))}
                    style={{ width: '100%' }}
                  />
                </div>
                <div>
                  <label className="field-label">Tint</label>
                  <input
                    type="color"
                    value={wmColor}
                    onChange={(e) => setWmColor(e.target.value)}
                    style={{ width: '100%', height: 30, border: 'none', background: 'none' }}
                  />
                </div>
              </div>

              <button
                className="btn btn-primary"
                style={{ width: '100%', marginTop: 10 }}
                disabled={busy || !wmText.trim()}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const nextM = await pdfxApi.applyWatermark(manifest.doc_id, {
                      text: wmText,
                      font_size: wmFontSize,
                      rotation: wmRotation,
                      color_hex: wmColor,
                      opacity: wmOpacity,
                      mode: wmMode,
                      overlay: true,
                    });
                    onManifestUpdated(nextM, `Applied "${wmText}" watermark`);
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Watermark failed', 'error');
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Stamp Watermark Across Document
              </button>
            </div>

            {/* BATES / PAGE NUMBERING */}
            <div className="inspector-section">
              <div className="section-heading">
                <span>Bates & Page Numbering</span>
                <Hash size={14} color="var(--accent-cyan)" />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 78px', gap: 8 }}>
                <div>
                  <label className="field-label">Anchor Position</label>
                  <select
                    className="select"
                    value={pnPosition}
                    onChange={(e) => setPnPosition(e.target.value as typeof pnPosition)}
                  >
                    <option value="bottom-right">Bottom Right</option>
                    <option value="bottom-center">Bottom Center</option>
                    <option value="bottom-left">Bottom Left</option>
                    <option value="top-right">Top Right</option>
                    <option value="top-center">Top Center</option>
                    <option value="top-left">Top Left</option>
                  </select>
                </div>
                <div>
                  <label className="field-label">Start #</label>
                  <input
                    type="number"
                    className="input mono"
                    value={pnStart}
                    onChange={(e) => setPnStart(Number(e.target.value))}
                  />
                </div>
              </div>

              <label className="field-label" style={{ marginTop: 8 }}>
                Template ({'{n}'}, {'{total}'})
              </label>
              <input
                className="input mono"
                value={pnTemplate}
                onChange={(e) => setPnTemplate(e.target.value)}
              />

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 7,
                  fontSize: 12,
                  marginTop: 8,
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={pnSkipFirst}
                  onChange={(e) => setPnSkipFirst(e.target.checked)}
                />
                Skip first cover page
              </label>

              <button
                className="btn"
                style={{ width: '100%', marginTop: 10 }}
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const nextM = await pdfxApi.applyPageNumbers(manifest.doc_id, {
                      position: pnPosition,
                      format_template: pnTemplate,
                      start_number: pnStart,
                      font_size: 9.5,
                      color_hex: '#334155',
                      margin_pt: 26,
                      skip_first_page: pnSkipFirst,
                    });
                    onManifestUpdated(nextM, 'Imprinted page numbers');
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Page numbering failed', 'error');
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Imprint Page Numbers
              </button>
            </div>

            {/* STREAM COMPRESSOR */}
            <div className="inspector-section">
              <div className="section-heading">
                <span>Compress PDF</span>
                <Minimize2 size={14} color="var(--accent-emerald)" />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginBottom: 10 }}>
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    setDownsampleImages(true);
                    setCompressGrayscale(false);
                    setMaxDpi(140);
                    setJpegQuality(72);
                  }}
                >
                  Balanced
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    setDownsampleImages(true);
                    setCompressGrayscale(false);
                    setMaxDpi(96);
                    setJpegQuality(55);
                  }}
                >
                  Max Shrink
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    setDownsampleImages(true);
                    setCompressGrayscale(true);
                    setMaxDpi(130);
                    setJpegQuality(65);
                  }}
                >
                  B&W Compact
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    setDownsampleImages(false);
                    setCompressGrayscale(false);
                  }}
                >
                  Lossless
                </button>
              </div>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 12,
                  marginBottom: 6,
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={downsampleImages}
                  onChange={(e) => setDownsampleImages(e.target.checked)}
                />
                Downsample embedded images
              </label>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 12,
                  marginBottom: 8,
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={compressGrayscale}
                  onChange={(e) => setCompressGrayscale(e.target.checked)}
                />
                Convert embedded images to grayscale
              </label>

              {downsampleImages && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 8 }}>
                  <div>
                    <label className="field-label">Target DPI</label>
                    <input
                      type="number"
                      className="input mono"
                      min={72}
                      max={300}
                      value={maxDpi}
                      onChange={(e) => setMaxDpi(Number(e.target.value))}
                    />
                  </div>
                  <div>
                    <label className="field-label">JPEG Quality</label>
                    <input
                      type="number"
                      className="input mono"
                      min={30}
                      max={95}
                      value={jpegQuality}
                      onChange={(e) => setJpegQuality(Number(e.target.value))}
                    />
                  </div>
                </div>
              )}

              {lastCompressionDelta && (
                <div
                  className="mono"
                  style={{
                    fontSize: 11,
                    padding: '6px 8px',
                    borderRadius: 4,
                    background: 'var(--accent-emerald-soft)',
                    color: 'var(--accent-emerald)',
                    marginBottom: 8,
                  }}
                >
                  {formatBytes(lastCompressionDelta.before)} →{' '}
                  {formatBytes(lastCompressionDelta.after)} (
                  {lastCompressionDelta.saved > 0
                    ? `Saved ${formatBytes(lastCompressionDelta.saved)}`
                    : 'Already optimal'}
                  )
                </div>
              )}

              <button
                className="btn btn-primary"
                style={{ width: '100%' }}
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const res = await pdfxApi.compressDocument(manifest.doc_id, {
                      deflate: true,
                      garbage_level: 4,
                      clean_streams: true,
                      subset_fonts: true,
                      downsample_images: downsampleImages,
                      grayscale: compressGrayscale,
                      max_image_dpi: maxDpi,
                      jpeg_quality: jpegQuality,
                    });
                    setLastCompressionDelta({
                      before: res.before_bytes,
                      after: res.after_bytes,
                      saved: res.saved_bytes,
                    });
                    onManifestUpdated(
                      res.manifest,
                      `Compressed PDF (${formatBytes(res.after_bytes)})`
                    );
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Compression failed', 'error');
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Compress PDF Now
              </button>
            </div>

            {/* SCAN ENHANCER & UNIFORM ORIENTATION STRAIGHTENER */}
            <div className="inspector-section">
              <div className="section-heading">
                <span>Straighten & Enhance Scans</span>
                <Wand2 size={14} />
              </div>

              <label className="field-label">Uniform Page Orientation</label>
              <select
                className="select"
                value={scanOrientation}
                onChange={(e) =>
                  setScanOrientation(
                    e.target.value as 'uniform_portrait' | 'uniform_landscape' | 'keep'
                  )
                }
                style={{ marginBottom: 8 }}
              >
                <option value="uniform_portrait">Straighten All → Portrait</option>
                <option value="uniform_landscape">Straighten All → Landscape</option>
                <option value="keep">Keep Current Orientations</option>
              </select>

              <label className="field-label">Scan Enhancement Filter</label>
              <select
                className="select"
                value={scanEnhanceMode}
                onChange={(e) =>
                  setScanEnhanceMode(
                    e.target.value as 'none' | 'magic_scan' | 'crisp_bw' | 'vivid'
                  )
                }
                style={{ marginBottom: 10 }}
              >
                <option value="magic_scan">Magic Scan (Auto-Clean & Sharpen)</option>
                <option value="crisp_bw">Crisp B&W Document Scan</option>
                <option value="vivid">Vivid Color & Contrast</option>
                <option value="none">Orientation Alignment Only (Lossless)</option>
              </select>

              <button
                className="btn btn-cyan"
                style={{ width: '100%' }}
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const nextM = await pdfxApi.enhanceDocumentScans(manifest.doc_id, {
                      orientation: scanOrientation,
                      enhance_mode: scanEnhanceMode,
                      dpi: 180,
                    });
                    onManifestUpdated(nextM, 'Straightened & enhanced PDF pages');
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Enhancement failed', 'error');
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Apply Orientation & Enhancement
              </button>
            </div>

            {/* PDF TO IMAGE & EXTRACTION */}
            <div className="inspector-section">
              <div className="section-heading">
                <span>PDF to Image & Exports</span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 8 }}>
                <select
                  className="select"
                  value={exportImgFmt}
                  onChange={(e) => setExportImgFmt(e.target.value as 'png' | 'jpg')}
                >
                  <option value="png">PNG Lossless</option>
                  <option value="jpg">JPG Compact</option>
                </select>
                <select
                  className="select"
                  value={exportImgDpi}
                  onChange={(e) => setExportImgDpi(Number(e.target.value))}
                >
                  <option value={96}>96 DPI (Screen)</option>
                  <option value={150}>150 DPI (Standard)</option>
                  <option value={300}>300 DPI (Print)</option>
                </select>
              </div>

              <div style={{ marginBottom: 8 }}>
                <label className="field-label">Page Range for ZIP (Optional)</label>
                <input
                  className="input mono"
                  value={exportImgRanges}
                  onChange={(e) => setExportImgRanges(e.target.value)}
                  placeholder="All pages (or e.g. 1-3, 5)"
                />
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                <button
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const outImg =
                        manifest.filename.replace(/\.pdf$/i, '') +
                        `_page_${String(activePageIndex + 1).padStart(3, '0')}.${exportImgFmt}`;
                      await pdfxApi.downloadSinglePageImage(
                        manifest.doc_id,
                        activePageIndex,
                        exportImgFmt,
                        exportImgDpi,
                        outImg
                      );
                      notify(
                        `Downloaded Page ${activePageIndex + 1} as ${exportImgFmt.toUpperCase()}`,
                        'success'
                      );
                    } catch (err) {
                      notify(err instanceof Error ? err.message : 'Image export failed', 'error');
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <ImageDown size={14} /> Current Page → .{exportImgFmt.toUpperCase()}
                </button>

                <button
                  className="btn"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const outZip =
                        manifest.filename.replace(/\.pdf$/i, '') +
                        `_${exportImgFmt}_${exportImgDpi}dpi.zip`;
                      await pdfxApi.downloadPagesImagesZip(
                        manifest.doc_id,
                        exportImgFmt,
                        exportImgDpi,
                        outZip,
                        exportImgRanges
                      );
                      notify(`Exported rendered ${exportImgFmt.toUpperCase()} archive`, 'success');
                    } catch (err) {
                      notify(err instanceof Error ? err.message : 'Image export failed', 'error');
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <FileArchive size={14} /> All / Range Pages → {exportImgFmt.toUpperCase()} (.ZIP)
                </button>

                <button
                  className="btn"
                  disabled={busy || manifest.embedded_image_count === 0}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const outZip =
                        manifest.filename.replace(/\.pdf$/i, '') + '_embedded_assets.zip';
                      const count = await pdfxApi.downloadEmbeddedImagesZip(
                        manifest.doc_id,
                        outZip
                      );
                      notify(`Extracted ${count} embedded raster asset(s)`, 'success');
                    } catch (err) {
                      notify(
                        err instanceof Error ? err.message : 'Asset extraction failed',
                        'error'
                      );
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <FileArchive size={14} /> Extract Embedded Images ({manifest.embedded_image_count})
                </button>

                <button
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const data = await pdfxApi.extractTextAndMarkdown(manifest.doc_id);
                      setExtractedTextModal(data);
                    } catch (err) {
                      notify(err instanceof Error ? err.message : 'Text extraction failed', 'error');
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <FileCode2 size={14} /> Extract Markdown & Plain Text
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* EXTRACTED MARKDOWN / TEXT VIEWER MODAL */}
      {extractedTextModal && (
        <div className="modal-backdrop" onClick={() => setExtractedTextModal(null)}>
          <div
            className="modal-card"
            style={{ maxWidth: 740 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <div className="workbench-title">
                <FileText size={16} color="var(--accent-signal)" />
                Extracted Document Stream ({extractedTextModal.word_count} words)
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  className={`btn btn-sm ${textModalTab === 'markdown' ? 'btn-primary' : ''}`}
                  onClick={() => setTextModalTab('markdown')}
                >
                  Structured Markdown
                </button>
                <button
                  className={`btn btn-sm ${textModalTab === 'plain' ? 'btn-primary' : ''}`}
                  onClick={() => setTextModalTab('plain')}
                >
                  Plain Text
                </button>
              </div>
            </div>

            <textarea
              className="textarea mono"
              readOnly
              rows={15}
              style={{ fontSize: 12, lineHeight: 1.5 }}
              value={
                textModalTab === 'markdown'
                  ? extractedTextModal.markdown
                  : extractedTextModal.plain_text
              }
            />

            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 14 }}>
              <button
                className="btn"
                onClick={() => {
                  const content =
                    textModalTab === 'markdown'
                      ? extractedTextModal.markdown
                      : extractedTextModal.plain_text;
                  void navigator.clipboard.writeText(content);
                  notify('Copied extracted text to clipboard', 'success');
                }}
              >
                <Copy size={14} /> Copy to Clipboard
              </button>

              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  className="btn btn-cyan"
                  onClick={() => {
                    const ext = textModalTab === 'markdown' ? '.md' : '.txt';
                    const content =
                      textModalTab === 'markdown'
                        ? extractedTextModal.markdown
                        : extractedTextModal.plain_text;
                    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
                    triggerBlobDownload(
                      blob,
                      manifest.filename.replace(/\.pdf$/i, '') + ext
                    );
                  }}
                >
                  <Download size={14} /> Download {textModalTab === 'markdown' ? '.MD' : '.TXT'}
                </button>
                <button className="btn" onClick={() => setExtractedTextModal(null)}>
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
};
