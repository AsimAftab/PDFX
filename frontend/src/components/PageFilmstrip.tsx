import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  FileArchive,
  FilePlus,
  FileUp,
  LayoutList,
  Plus,
  RotateCw,
  Trash2,
} from 'lucide-react';
import type { DocumentManifest, TocEntry } from '../types/pdfx';
import { PageThumbnail } from './PageThumbnail';

interface PageFilmstripProps {
  manifest: DocumentManifest;
  pdfDoc: PDFDocumentProxy | null;
  activePageIndex: number;
  onSelectPage: (index: number) => void;
  onReorderPages: (order: number[]) => void;
  onRotatePage: (index: number) => void;
  onDeletePage: (index: number) => void;
  onInsertBlank: (atIndex: number) => void;
  onInsertPdfFile: (file: File) => void;
  onUpdateToc: (entries: TocEntry[]) => void;
  onSplitByBookmarks: () => void;
  busy: boolean;
}

export const PageFilmstrip: React.FC<PageFilmstripProps> = ({
  manifest,
  pdfDoc,
  activePageIndex,
  onSelectPage,
  onReorderPages,
  onRotatePage,
  onDeletePage,
  onInsertBlank,
  onInsertPdfFile,
  onUpdateToc,
  onSplitByBookmarks,
  busy,
}) => {
  const [subTab, setSubTab] = useState<'pages' | 'toc'>('pages');
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [tocDraft, setTocDraft] = useState<TocEntry[]>(manifest.toc);
  const [tocDirty, setTocDirty] = useState(false);
  const [newBmTitle, setNewBmTitle] = useState('');
  const [newBmLevel, setNewBmLevel] = useState(1);
  const mergeInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setTocDraft(manifest.toc);
    setTocDirty(false);
  }, [manifest.doc_id, manifest.revision, manifest.toc]);

  const movePage = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= manifest.page_count) return;
    const order = manifest.pages.map((p) => p.index);
    const [picked] = order.splice(idx, 1);
    order.splice(target, 0, picked);
    onReorderPages(order);
  };

  return (
    <aside className="filmstrip-pane">
      <div className="pane-subbar">
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            className={`tool-btn ${subTab === 'pages' ? 'active' : ''}`}
            style={{ height: 24, padding: '0 8px', fontSize: 11 }}
            onClick={() => setSubTab('pages')}
          >
            <LayoutList size={12} /> Pages ({manifest.page_count})
          </button>
          <button
            className={`tool-btn ${subTab === 'toc' ? 'active' : ''}`}
            style={{ height: 24, padding: '0 8px', fontSize: 11 }}
            onClick={() => setSubTab('toc')}
          >
            <BookOpen size={12} /> TOC ({manifest.toc.length})
          </button>
        </div>
      </div>

      {subTab === 'pages' ? (
        <>
          <div
            style={{
              display: 'flex',
              gap: 6,
              padding: '8px 12px',
              borderBottom: '1px solid var(--border-subtle)',
            }}
          >
            <button
              className="btn btn-sm"
              style={{ flex: 1 }}
              disabled={busy}
              onClick={() => onInsertBlank(activePageIndex + 1)}
              title="Insert blank page after current page"
            >
              <FilePlus size={12} /> + Blank
            </button>
            <button
              className="btn btn-sm"
              style={{ flex: 1 }}
              disabled={busy}
              onClick={() => mergeInputRef.current?.click()}
              title="Append/Merge another PDF into this document"
            >
              <FileUp size={12} /> + Merge
            </button>
            <input
              ref={mergeInputRef}
              type="file"
              accept=".pdf,application/pdf"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onInsertPdfFile(f);
                e.target.value = '';
              }}
            />
          </div>

          <div className="filmstrip-list">
            {manifest.pages.map((p, idx) => {
              const isActive = p.index === activePageIndex;
              return (
                <div
                  key={`${manifest.revision}-p-${p.index}`}
                  className={`thumb-card ${isActive ? 'active' : ''}`}
                  draggable={!busy}
                  onDragStart={() => setDragIdx(idx)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragIdx === null || dragIdx === idx) return;
                    const order = manifest.pages.map((pg) => pg.index);
                    const [picked] = order.splice(dragIdx, 1);
                    order.splice(idx, 0, picked);
                    setDragIdx(null);
                    onReorderPages(order);
                  }}
                  onClick={() => onSelectPage(p.index)}
                  title="Click to inspect or drag to reorder"
                >
                  <div className="thumb-canvas-wrap">
                    <PageThumbnail pdfDoc={pdfDoc} pageNumber={p.number} targetWidth={168} />
                  </div>
                  <div className="thumb-meta">
                    <span>P.{String(p.number).padStart(2, '0')}</span>
                    <div className="thumb-badges">
                      {p.widget_count > 0 && (
                        <span className="mini-pill cyan" title="AcroForm fields">
                          {p.widget_count}F
                        </span>
                      )}
                      {manifest.page_count > 1 && (
                        <>
                          <button
                            className="btn btn-icon"
                            style={{ width: 20, height: 20, border: 'none' }}
                            disabled={busy || idx === 0}
                            onClick={(e) => {
                              e.stopPropagation();
                              movePage(idx, -1);
                            }}
                            title="Move page up"
                          >
                            <ArrowUp size={11} />
                          </button>
                          <button
                            className="btn btn-icon"
                            style={{ width: 20, height: 20, border: 'none' }}
                            disabled={busy || idx === manifest.page_count - 1}
                            onClick={(e) => {
                              e.stopPropagation();
                              movePage(idx, 1);
                            }}
                            title="Move page down"
                          >
                            <ArrowDown size={11} />
                          </button>
                        </>
                      )}
                      <button
                        className="btn btn-icon"
                        style={{ width: 20, height: 20, border: 'none' }}
                        disabled={busy}
                        onClick={(e) => {
                          e.stopPropagation();
                          onRotatePage(p.index);
                        }}
                        title="Rotate 90° clockwise"
                      >
                        <RotateCw size={11} />
                      </button>
                      {manifest.page_count > 1 && (
                        <button
                          className="btn btn-icon"
                          style={{ width: 20, height: 20, border: 'none', color: 'var(--text-secondary)' }}
                          disabled={busy}
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeletePage(p.index);
                          }}
                          title="Delete page"
                        >
                          <Trash2 size={11} />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <div className="filmstrip-list" style={{ gap: 8 }}>
          {/* ADD BOOKMARK FOR CURRENT PAGE */}
          <div
            style={{
              background: 'var(--bg-panel)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 6,
              padding: 8,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div className="field-label" style={{ marginBottom: 0 }}>
              Bookmark Page {activePageIndex + 1}
            </div>
            <input
              className="input"
              style={{ padding: '5px 8px', fontSize: 11.5 }}
              placeholder="Chapter / Section title..."
              value={newBmTitle}
              onChange={(e) => setNewBmTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && newBmTitle.trim()) {
                  setTocDraft((prev) => [
                    ...prev,
                    {
                      level: newBmLevel,
                      title: newBmTitle.trim(),
                      page_number: activePageIndex + 1,
                    },
                  ]);
                  setNewBmTitle('');
                  setTocDirty(true);
                }
              }}
            />
            <div style={{ display: 'flex', gap: 5 }}>
              <select
                className="select"
                style={{ width: 70, padding: '4px 6px', fontSize: 11 }}
                value={newBmLevel}
                onChange={(e) => setNewBmLevel(Number(e.target.value))}
              >
                <option value={1}>H1</option>
                <option value={2}>H2</option>
                <option value={3}>H3</option>
              </select>
              <button
                className="btn btn-sm"
                style={{ flex: 1 }}
                disabled={!newBmTitle.trim()}
                onClick={() => {
                  setTocDraft((prev) => [
                    ...prev,
                    {
                      level: newBmLevel,
                      title: newBmTitle.trim(),
                      page_number: activePageIndex + 1,
                    },
                  ]);
                  setNewBmTitle('');
                  setTocDirty(true);
                }}
              >
                <Plus size={12} /> Add
              </button>
            </div>
          </div>

          {tocDraft.length === 0 ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 11.5, padding: 6 }}>
              No bookmarks yet. Add chapters above to build a clickable PDF outline.
            </div>
          ) : (
            tocDraft.map((entry, idx) => (
              <div
                key={idx}
                style={{
                  background: 'var(--bg-panel)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 5,
                  padding: '6px 8px',
                  paddingLeft: Math.min(22, 8 + (entry.level - 1) * 7),
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 6,
                }}
              >
                <div
                  style={{ flex: 1, minWidth: 0, cursor: 'pointer' }}
                  onClick={() => onSelectPage(Math.max(0, entry.page_number - 1))}
                >
                  <div
                    style={{
                      fontSize: 11.5,
                      fontWeight: entry.level === 1 ? 600 : 400,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                    title={entry.title}
                  >
                    {entry.title}
                  </div>
                  <div className="mono" style={{ fontSize: 9.5, color: 'var(--text-muted)' }}>
                    H{entry.level} · Page {entry.page_number}
                  </div>
                </div>
                <button
                  className="btn btn-icon"
                  style={{ width: 20, height: 20, border: 'none' }}
                  onClick={() => {
                    setTocDraft((prev) => prev.filter((_, i) => i !== idx));
                    setTocDirty(true);
                  }}
                  title="Remove bookmark"
                >
                  <Trash2 size={11} />
                </button>
              </div>
            ))
          )}

          {tocDirty && (
            <button
              className="btn btn-sm btn-primary"
              disabled={busy}
              onClick={() => onUpdateToc(tocDraft)}
            >
              <Check size={12} /> Save Outline to PDF
            </button>
          )}

          {manifest.toc.length > 0 && !tocDirty && (
            <button
              className="btn btn-sm"
              disabled={busy}
              onClick={onSplitByBookmarks}
              title="Split PDF into separate chapter files based on H1 bookmarks"
            >
              <FileArchive size={12} /> Split by Chapters (.ZIP)
            </button>
          )}
        </div>
      )}
    </aside>
  );
};
