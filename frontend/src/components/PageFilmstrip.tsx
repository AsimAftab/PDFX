import React, { useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  FilePlus,
  FileUp,
  LayoutList,
  RotateCw,
  Trash2,
} from 'lucide-react';
import type { DocumentManifest } from '../types/pdfx';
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
  busy,
}) => {
  const [subTab, setSubTab] = useState<'pages' | 'toc'>('pages');
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const mergeInputRef = useRef<HTMLInputElement | null>(null);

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
        <div className="filmstrip-list">
          {manifest.toc.length === 0 ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 12, padding: 8 }}>
              No outline bookmarks embedded in this PDF.
            </div>
          ) : (
            manifest.toc.map((entry, idx) => (
              <button
                key={idx}
                className="btn"
                style={{
                  justifyContent: 'space-between',
                  paddingLeft: Math.min(28, 10 + (entry.level - 1) * 10),
                  height: 'auto',
                  minHeight: 32,
                  paddingTop: 6,
                  paddingBottom: 6,
                  textAlign: 'left',
                  whiteSpace: 'normal',
                }}
                onClick={() => onSelectPage(Math.max(0, entry.page_number - 1))}
              >
                <span style={{ fontSize: 12 }}>{entry.title}</span>
                <span className="mono" style={{ fontSize: 10.5, color: 'var(--accent-signal)' }}>
                  P.{entry.page_number}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </aside>
  );
};
