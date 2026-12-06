import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?worker&url';

// Configure local bundled PDF.js worker compiled as a standard .js ES module
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export { pdfjsLib };
export type { PDFDocumentProxy, RenderTask };

export async function loadPdfFromUrl(url: string): Promise<PDFDocumentProxy> {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Failed to fetch PDF stream (${res.status})`);
  }
  const buffer = await res.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    isEvalSupported: false,
    enableXfa: false,
  });
  return loadingTask.promise;
}

export async function renderPdfPageToCanvas(
  pdfDoc: PDFDocumentProxy,
  pageNumber1Based: number,
  canvas: HTMLCanvasElement,
  scale: number,
  activeTaskRef?: { current: RenderTask | null }
): Promise<{ widthPx: number; heightPx: number }> {
  if (activeTaskRef?.current) {
    try {
      activeTaskRef.current.cancel();
    } catch {
      // ignore cancellation race
    }
    activeTaskRef.current = null;
  }

  const page = await pdfDoc.getPage(pageNumber1Based);
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const cssViewport = page.getViewport({ scale });
  const renderViewport = page.getViewport({ scale: scale * dpr });

  canvas.width = Math.floor(renderViewport.width);
  canvas.height = Math.floor(renderViewport.height);
  canvas.style.width = `${Math.floor(cssViewport.width)}px`;
  canvas.style.height = `${Math.floor(cssViewport.height)}px`;

  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    return { widthPx: cssViewport.width, heightPx: cssViewport.height };
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Do NOT let PDF.js paint duplicate interactive DOM form widgets on top of canvas;
  // our precision overlay handles AcroForm editing directly with exact sync.
  const task = page.render({
    canvasContext: ctx,
    viewport: renderViewport,
    annotationMode: pdfjsLib.AnnotationMode.ENABLE,
  });

  if (activeTaskRef) {
    activeTaskRef.current = task;
  }

  await task.promise;
  if (activeTaskRef?.current === task) {
    activeTaskRef.current = null;
  }

  return {
    widthPx: Math.floor(cssViewport.width),
    heightPx: Math.floor(cssViewport.height),
  };
}
