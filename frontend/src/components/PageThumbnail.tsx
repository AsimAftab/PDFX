import React, { useEffect, useRef } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { renderPdfPageToCanvas } from '../utils/pdfjs';

interface PageThumbnailProps {
  pdfDoc: PDFDocumentProxy | null;
  pageNumber: number;
  targetWidth?: number;
}

export const PageThumbnail: React.FC<PageThumbnailProps> = ({
  pdfDoc,
  pageNumber,
  targetWidth = 175,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const taskRef = useRef<RenderTask | null>(null);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      if (!pdfDoc || !canvasRef.current) return;
      if (pageNumber < 1 || pageNumber > pdfDoc.numPages) return;
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled || !canvasRef.current) return;
        const baseVp = page.getViewport({ scale: 1 });
        const scale = targetWidth / Math.max(baseVp.width, 1);
        await renderPdfPageToCanvas(pdfDoc, pageNumber, canvasRef.current, scale, taskRef);
      } catch {
        // Ignore cancelled thumbnail render
      }
    };
    void run();
    return () => {
      cancelled = true;
      if (taskRef.current) {
        try {
          taskRef.current.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [pdfDoc, pageNumber, targetWidth]);

  return <canvas ref={canvasRef} />;
};
