import type {
  DocumentManifest,
  DocumentMetadata,
  DraftOverlayItem,
  DraftRedactionBox,
  ExtractedTableItem,
  PdfCompareResponse,
  RegexPreset,
  TextSpanInfo,
  TocEntry,
} from '../types/pdfx';

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function parseResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    let code: string | undefined;
    try {
      const body = await res.json();
      if (body?.detail) {
        if (typeof body.detail === 'string') {
          message = body.detail;
        } else if (typeof body.detail === 'object') {
          message = body.detail.message || JSON.stringify(body.detail);
          code = body.detail.code;
        }
      }
    } catch {
      const text = await res.text().catch(() => '');
      if (text) message = text;
    }
    throw new ApiError(message, res.status, code);
  }
  return res.json() as Promise<T>;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(Math.abs(bytes)) / Math.log(k)));
  const val = bytes / Math.pow(k, i);
  return `${val >= 100 || i === 0 ? val.toFixed(0) : val.toFixed(1)} ${sizes[i]}`;
}

export const pdfxApi = {
  getDocumentFileUrl(docId: string, revision: number, download = false): string {
    return `/api/documents/${encodeURIComponent(docId)}/file?rev=${revision}${download ? '&download=true' : ''}`;
  },

  async uploadDocument(file: File, password = ''): Promise<DocumentManifest> {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('password', password);
    const res = await fetch('/api/documents/upload', { method: 'POST', body: fd });
    return parseResponse<DocumentManifest>(res);
  },

  async createSampleDocument(): Promise<DocumentManifest> {
    const res = await fetch('/api/documents/sample', { method: 'POST' });
    return parseResponse<DocumentManifest>(res);
  },

  async createBlankDocument(widthPt = 612, heightPt = 792, filename = 'Untitled_Spec.pdf'): Promise<DocumentManifest> {
    const params = new URLSearchParams({
      width_pt: String(widthPt),
      height_pt: String(heightPt),
      filename,
    });
    const res = await fetch(`/api/documents/blank?${params}`, { method: 'POST' });
    return parseResponse<DocumentManifest>(res);
  },

  async renameDocument(docId: string, filename: string): Promise<DocumentManifest> {
    const params = new URLSearchParams({ filename });
    const res = await fetch(`/api/documents/${docId}/rename?${params}`, { method: 'POST' });
    return parseResponse<DocumentManifest>(res);
  },

  async undo(docId: string): Promise<DocumentManifest> {
    const res = await fetch(`/api/documents/${docId}/undo`, { method: 'POST' });
    return parseResponse<DocumentManifest>(res);
  },

  async redo(docId: string): Promise<DocumentManifest> {
    const res = await fetch(`/api/documents/${docId}/redo`, { method: 'POST' });
    return parseResponse<DocumentManifest>(res);
  },

  async restoreRevision(docId: string, revision: number): Promise<DocumentManifest> {
    const res = await fetch(`/api/documents/${docId}/revisions/${revision}/restore`, {
      method: 'POST',
    });
    return parseResponse<DocumentManifest>(res);
  },

  // --- Page Organization & Batch Operations ---
  async reorderPages(docId: string, pageOrder: number[]): Promise<DocumentManifest> {
    const res = await fetch(`/api/documents/${docId}/pages/reorder`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page_order: pageOrder }),
    });
    return parseResponse<DocumentManifest>(res);
  },

  async rotatePages(docId: string, pageIndices: number[], angle: number): Promise<DocumentManifest> {
    const res = await fetch(`/api/documents/${docId}/pages/rotate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page_indices: pageIndices, angle }),
    });
    return parseResponse<DocumentManifest>(res);
  },

  async deletePages(docId: string, pageIndices: number[]): Promise<DocumentManifest> {
    const res = await fetch(`/api/documents/${docId}/pages/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page_indices: pageIndices }),
    });
    return parseResponse<DocumentManifest>(res);
  },

  async insertBlankPage(docId: string, atIndex: number, widthPt = 612, heightPt = 792): Promise<DocumentManifest> {
    const res = await fetch(`/api/documents/${docId}/pages/insert-blank`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ at_index: atIndex, width_pt: widthPt, height_pt: heightPt }),
    });
    return parseResponse<DocumentManifest>(res);
  },

  async cropPages(
    docId: string,
    pageIndices: number[],
    margins: { left_pt: number; top_pt: number; right_pt: number; bottom_pt: number }
  ): Promise<DocumentManifest> {
    const res = await fetch(`/api/documents/${docId}/pages/crop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page_indices: pageIndices, ...margins }),
    });
    return parseResponse<DocumentManifest>(res);
  },

  async insertPdfIntoDocument(docId: string, file: File, atIndex = -1): Promise<DocumentManifest> {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('at_index', String(atIndex));
    const res = await fetch(`/api/documents/${docId}/pages/insert-pdf`, {
      method: 'POST',
      body: fd,
    });
    return parseResponse<DocumentManifest>(res);
  },

  async extractPagesToNewSession(docId: string, ranges: string): Promise<DocumentManifest> {
    const params = new URLSearchParams({ ranges });
    const res = await fetch(`/api/documents/${docId}/extract-pages?${params}`, {
      method: 'POST',
    });
    return parseResponse<DocumentManifest>(res);
  },

  async downloadSplitZip(
    docId: string,
    mode: 'ranges' | 'every_n' | 'burst',
    ranges: string,
    everyN: number,
    outName: string
  ): Promise<void> {
    const res = await fetch(`/api/documents/${docId}/split-zip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode, ranges, every_n: everyN }),
    });
    if (!res.ok) await parseResponse(res);
    const blob = await res.blob();
    triggerBlobDownload(blob, outName);
  },

  async batchMergePdfs(files: File[], ranges: string[], filename: string): Promise<DocumentManifest> {
    const fd = new FormData();
    files.forEach((f) => fd.append('files', f));
    fd.append('ranges_json', JSON.stringify(ranges));
    fd.append('filename', filename);
    const res = await fetch('/api/batch/merge', { method: 'POST', body: fd });
    return parseResponse<DocumentManifest>(res);
  },

  async batchImagesToPdf(
    files: File[],
    pageSize: 'fit' | 'a4' | 'letter',
    marginPt: number,
    filename: string,
    options?: {
      orientation?: 'uniform_portrait' | 'uniform_landscape' | 'keep';
      enhanceMode?: 'none' | 'magic_scan' | 'crisp_bw' | 'vivid';
      rotations?: number[];
    }
  ): Promise<DocumentManifest> {
    const fd = new FormData();
    files.forEach((f) => fd.append('files', f));
    fd.append('page_size', pageSize);
    fd.append('margin_pt', String(marginPt));
    fd.append('orientation', options?.orientation || 'uniform_portrait');
    fd.append('enhance_mode', options?.enhanceMode || 'none');
    fd.append('rotations_json', JSON.stringify(options?.rotations || []));
    fd.append('filename', filename);
    const res = await fetch('/api/batch/images-to-pdf', { method: 'POST', body: fd });
    return parseResponse<DocumentManifest>(res);
  },

  async batchCompressPdf(
    file: File,
    preset: 'lossless' | 'balanced' | 'extreme' | 'grayscale',
    password = ''
  ): Promise<{
    manifest: DocumentManifest;
    before_bytes: number;
    after_bytes: number;
    saved_bytes: number;
  }> {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('preset', preset);
    fd.append('password', password);
    const res = await fetch('/api/batch/compress', { method: 'POST', body: fd });
    return parseResponse(res);
  },

  async batchPdfToImages(
    file: File,
    fmt: 'png' | 'jpg',
    dpi: number,
    ranges = '',
    password = ''
  ): Promise<{ pageCount: number; filename: string }> {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('fmt', fmt);
    fd.append('dpi', String(dpi));
    fd.append('ranges', ranges);
    fd.append('password', password);
    const res = await fetch('/api/batch/pdf-to-images', { method: 'POST', body: fd });
    if (!res.ok) await parseResponse(res);
    const pageCount = Number(res.headers.get('X-PDFX-Page-Count') || '1');
    const disp = res.headers.get('Content-Disposition') || '';
    const m = disp.match(/filename="([^"]+)"/);
    const stem = file.name.replace(/\.pdf$/i, '') || 'document';
    const fallbackName = pageCount === 1 ? `${stem}_page_001.${fmt}` : `${stem}_${fmt}_${dpi}dpi.zip`;
    const filename = m?.[1] || fallbackName;
    const blob = await res.blob();
    triggerBlobDownload(blob, filename);
    return { pageCount, filename };
  },

  // --- AcroForms ---
  async updateFormFields(
    docId: string,
    updates: Array<{
      xref?: number;
      page_index?: number;
      name: string;
      value: string | boolean;
      read_only?: boolean;
      required?: boolean;
    }>,
    flatten = false
  ): Promise<DocumentManifest> {
    const res = await fetch(`/api/documents/${docId}/forms/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ updates, flatten }),
    });
    return parseResponse<DocumentManifest>(res);
  },

  async createFormField(
    docId: string,
    payload: {
      page_index: number;
      name: string;
      label: string;
      field_type: 'text' | 'textarea' | 'checkbox' | 'combobox';
      nx: number;
      ny: number;
      nw: number;
      nh: number;
      default_value: string | boolean;
      options: string[];
      font_size: number;
      required: boolean;
      read_only: boolean;
    }
  ): Promise<DocumentManifest> {
    const res = await fetch(`/api/documents/${docId}/forms/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseResponse<DocumentManifest>(res);
  },

  async deleteFormField(docId: string, pageIndex: number, xref?: number, name?: string): Promise<DocumentManifest> {
    const res = await fetch(`/api/documents/${docId}/forms/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page_index: pageIndex, xref, name }),
    });
    return parseResponse<DocumentManifest>(res);
  },

  async flattenDocument(docId: string, widgets = true, annotations = false): Promise<DocumentManifest> {
    const res = await fetch(`/api/documents/${docId}/flatten`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ widgets, annotations }),
    });
    return parseResponse<DocumentManifest>(res);
  },

  // --- Text Spans & In-Place Editing ---
  async getPageTextSpans(docId: string, pageIndex: number): Promise<TextSpanInfo[]> {
    const res = await fetch(`/api/documents/${docId}/pages/${pageIndex}/text-spans`);
    return parseResponse<TextSpanInfo[]>(res);
  },

  async editTextSpan(
    docId: string,
    payload: {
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
    }
  ): Promise<DocumentManifest> {
    const res = await fetch(`/api/documents/${docId}/text/edit-span`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseResponse<DocumentManifest>(res);
  },

  async findAndReplaceText(
    docId: string,
    payload: {
      find_text: string;
      replace_text: string;
      color_hex?: string;
      fill_bg_hex?: string;
    }
  ): Promise<{ manifest: DocumentManifest; replaced_count: number }> {
    const res = await fetch(`/api/documents/${docId}/text/find-replace`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseResponse<{ manifest: DocumentManifest; replaced_count: number }>(res);
  },

  // --- Canvas Overlays ---
  async applyCanvasOverlays(docId: string, items: DraftOverlayItem[]): Promise<DocumentManifest> {
    const res = await fetch(`/api/documents/${docId}/canvas/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items }),
    });
    return parseResponse<DocumentManifest>(res);
  },

  // --- Redaction, Security & Metadata ---
  async applyRedactions(
    docId: string,
    payload: {
      boxes: DraftRedactionBox[];
      search_terms: string[];
      regex_presets: RegexPreset[];
      fill_hex: string;
      text_hex: string;
      overlay_text: string;
    }
  ): Promise<{ manifest: DocumentManifest; redacted_count: number }> {
    const res = await fetch(`/api/documents/${docId}/redact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseResponse<{ manifest: DocumentManifest; redacted_count: number }>(res);
  },

  async updateMetadata(
    docId: string,
    metadata: Omit<DocumentMetadata, 'creation_date' | 'mod_date'>
  ): Promise<DocumentManifest> {
    const res = await fetch(`/api/documents/${docId}/metadata`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(metadata),
    });
    return parseResponse<DocumentManifest>(res);
  },

  async sanitizeDocument(
    docId: string,
    options: {
      metadata: boolean;
      xml_metadata: boolean;
      javascript: boolean;
      embedded_files: boolean;
      attached_files: boolean;
      thumbnails: boolean;
      hidden_text: boolean;
      remove_links: boolean;
    }
  ): Promise<DocumentManifest> {
    const res = await fetch(`/api/documents/${docId}/sanitize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options),
    });
    return parseResponse<DocumentManifest>(res);
  },

  async downloadEncryptedPdf(
    docId: string,
    payload: {
      user_password: string;
      owner_password: string;
      allow_print: boolean;
      allow_copy: boolean;
      allow_annotate: boolean;
      allow_form_fill: boolean;
      allow_modify: boolean;
    },
    outName: string
  ): Promise<void> {
    const res = await fetch(`/api/documents/${docId}/export-encrypted`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) await parseResponse(res);
    const blob = await res.blob();
    triggerBlobDownload(blob, outName);
  },

  // --- Finishing, Compression & Exports ---
  async applyWatermark(
    docId: string,
    payload: {
      text: string;
      font_size: number;
      rotation: number;
      color_hex: string;
      opacity: number;
      mode: 'center' | 'tiled' | 'header' | 'footer';
      overlay: boolean;
    }
  ): Promise<DocumentManifest> {
    const res = await fetch(`/api/documents/${docId}/watermark`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseResponse<DocumentManifest>(res);
  },

  async applyPageNumbers(
    docId: string,
    payload: {
      position:
        | 'bottom-right'
        | 'bottom-center'
        | 'bottom-left'
        | 'top-right'
        | 'top-center'
        | 'top-left';
      format_template: string;
      start_number: number;
      font_size: number;
      color_hex: string;
      margin_pt: number;
      skip_first_page: boolean;
    }
  ): Promise<DocumentManifest> {
    const res = await fetch(`/api/documents/${docId}/page-numbers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseResponse<DocumentManifest>(res);
  },

  async compressDocument(
    docId: string,
    payload: {
      deflate: boolean;
      garbage_level: number;
      clean_streams: boolean;
      subset_fonts?: boolean;
      downsample_images: boolean;
      grayscale?: boolean;
      max_image_dpi: number;
      jpeg_quality: number;
    }
  ): Promise<{
    manifest: DocumentManifest;
    before_bytes: number;
    after_bytes: number;
    saved_bytes: number;
  }> {
    const res = await fetch(`/api/documents/${docId}/compress`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseResponse(res);
  },

  async enhanceDocumentScans(
    docId: string,
    payload: {
      orientation: 'uniform_portrait' | 'uniform_landscape' | 'keep';
      enhance_mode: 'none' | 'magic_scan' | 'crisp_bw' | 'vivid';
      dpi: number;
      page_indices?: number[];
    }
  ): Promise<DocumentManifest> {
    const res = await fetch(`/api/documents/${docId}/enhance-scans`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseResponse<DocumentManifest>(res);
  },

  async downloadSinglePageImage(
    docId: string,
    pageIndex: number,
    fmt: 'png' | 'jpg',
    dpi: number,
    outName: string
  ): Promise<void> {
    const params = new URLSearchParams({ fmt, dpi: String(dpi) });
    const res = await fetch(`/api/documents/${docId}/pages/${pageIndex}/image?${params}`);
    if (!res.ok) await parseResponse(res);
    const blob = await res.blob();
    triggerBlobDownload(blob, outName);
  },

  async downloadPagesImagesZip(
    docId: string,
    fmt: 'png' | 'jpg',
    dpi: number,
    outName: string,
    ranges = ''
  ): Promise<void> {
    const params = new URLSearchParams({ fmt, dpi: String(dpi) });
    if (ranges.trim()) params.set('ranges', ranges.trim());
    const res = await fetch(`/api/documents/${docId}/export/images-zip?${params}`);
    if (!res.ok) await parseResponse(res);
    const blob = await res.blob();
    triggerBlobDownload(blob, outName);
  },

  async downloadEmbeddedImagesZip(docId: string, outName: string): Promise<number> {
    const res = await fetch(`/api/documents/${docId}/export/embedded-images-zip`);
    if (!res.ok) await parseResponse(res);
    const count = Number(res.headers.get('X-PDFX-Extracted-Count') || '0');
    const blob = await res.blob();
    triggerBlobDownload(blob, outName);
    return count;
  },

  async extractTextAndMarkdown(docId: string): Promise<{
    markdown: string;
    plain_text: string;
    word_count: number;
    char_count: number;
    page_count: number;
  }> {
    const res = await fetch(`/api/documents/${docId}/export/text`);
    return parseResponse(res);
  },

  // --- Everyday Pro Suite APIs ---
  async extractTables(docId: string, ranges = ''): Promise<ExtractedTableItem[]> {
    const params = new URLSearchParams();
    if (ranges.trim()) params.set('ranges', ranges.trim());
    const res = await fetch(`/api/documents/${docId}/tables?${params}`);
    return parseResponse<ExtractedTableItem[]>(res);
  },

  async downloadTablesCsvZip(docId: string, outName: string, ranges = ''): Promise<number> {
    const params = new URLSearchParams();
    if (ranges.trim()) params.set('ranges', ranges.trim());
    const res = await fetch(`/api/documents/${docId}/export/tables-zip?${params}`);
    if (!res.ok) await parseResponse(res);
    const count = Number(res.headers.get('X-PDFX-Table-Count') || '0');
    const blob = await res.blob();
    triggerBlobDownload(blob, outName);
    return count;
  },

  async batchComparePdfs(fileA: File, fileB: File, dpi = 120): Promise<PdfCompareResponse> {
    const fd = new FormData();
    fd.append('file_a', fileA);
    fd.append('file_b', fileB);
    fd.append('dpi', String(dpi));
    const res = await fetch('/api/batch/compare', { method: 'POST', body: fd });
    return parseResponse<PdfCompareResponse>(res);
  },

  async compareCurrentDocument(docId: string, fileB: File, dpi = 120): Promise<PdfCompareResponse> {
    const fd = new FormData();
    fd.append('file_b', fileB);
    fd.append('dpi', String(dpi));
    const res = await fetch(`/api/documents/${docId}/compare`, { method: 'POST', body: fd });
    return parseResponse<PdfCompareResponse>(res);
  },

  async batchUnlockPdf(file: File, password = ''): Promise<DocumentManifest> {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('password', password);
    const res = await fetch('/api/batch/unlock', { method: 'POST', body: fd });
    return parseResponse<DocumentManifest>(res);
  },

  async imposeNUp(
    docId: string,
    payload: {
      pages_per_sheet: 2 | 4 | 6;
      paper_size: 'a4' | 'letter';
      orientation: 'landscape' | 'portrait';
      margin_pt: number;
      draw_border: boolean;
    }
  ): Promise<DocumentManifest> {
    const res = await fetch(`/api/documents/${docId}/pages/nup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseResponse<DocumentManifest>(res);
  },

  async normalizePageSizes(
    docId: string,
    payload: {
      target_size: 'a4' | 'letter';
      orientation: 'auto' | 'portrait' | 'landscape';
      margin_pt: number;
    }
  ): Promise<DocumentManifest> {
    const res = await fetch(`/api/documents/${docId}/pages/normalize-size`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseResponse<DocumentManifest>(res);
  },

  async despreadBookScans(
    docId: string,
    payload: {
      axis: 'vertical' | 'horizontal';
      reading_order: 'ltr' | 'rtl';
      split_ratio: number;
      only_wide_pages: boolean;
      page_indices?: number[];
    }
  ): Promise<DocumentManifest> {
    const res = await fetch(`/api/documents/${docId}/pages/despread`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseResponse<DocumentManifest>(res);
  },

  async getQrPreviewDataUrl(text: string, dark = '#0A0A0A'): Promise<string> {
    const params = new URLSearchParams({ text, dark });
    const res = await fetch(`/api/utils/qr-preview?${params}`);
    const body = await parseResponse<{ data_url: string }>(res);
    return body.data_url;
  },

  async updateToc(docId: string, entries: TocEntry[]): Promise<DocumentManifest> {
    const res = await fetch(`/api/documents/${docId}/toc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entries }),
    });
    return parseResponse<DocumentManifest>(res);
  },

  async downloadSplitByBookmarksZip(docId: string, outName: string, maxLevel = 1): Promise<number> {
    const params = new URLSearchParams({ max_level: String(maxLevel) });
    const res = await fetch(`/api/documents/${docId}/split-bookmarks-zip?${params}`);
    if (!res.ok) await parseResponse(res);
    const count = Number(res.headers.get('X-PDFX-Chapter-Count') || '0');
    const blob = await res.blob();
    triggerBlobDownload(blob, outName);
    return count;
  },

  async applyMultiZoneHeadersFooters(
    docId: string,
    payload: {
      header_left: string;
      header_center: string;
      header_right: string;
      footer_left: string;
      footer_center: string;
      footer_right: string;
      bates_prefix: string;
      bates_start: number;
      bates_digits: number;
      font_size: number;
      color_hex: string;
      margin_pt: number;
      skip_first_page: boolean;
    }
  ): Promise<DocumentManifest> {
    const res = await fetch(`/api/documents/${docId}/headers-footers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseResponse<DocumentManifest>(res);
  },

  async exportFormData(docId: string): Promise<{
    values: Record<string, string | boolean>;
    fields: Array<{ name: string; page: number; type: string; value: string | boolean }>;
    csv: string;
    json: string;
  }> {
    const res = await fetch(`/api/documents/${docId}/forms/export-data`);
    return parseResponse(res);
  },

  async importFormData(
    docId: string,
    values: Record<string, string | boolean>,
    flatten = false
  ): Promise<DocumentManifest> {
    const res = await fetch(`/api/documents/${docId}/forms/import-data`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ values, flatten }),
    });
    return parseResponse<DocumentManifest>(res);
  },

  async resetFormFields(docId: string): Promise<DocumentManifest> {
    const res = await fetch(`/api/documents/${docId}/forms/reset`, {
      method: 'POST',
    });
    return parseResponse<DocumentManifest>(res);
  },

  async convertReaderTheme(
    docId: string,
    theme: 'dark' | 'sepia' | 'grayscale_print',
    dpi = 150
  ): Promise<DocumentManifest> {
    const res = await fetch(`/api/documents/${docId}/reader-theme`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme, dpi }),
    });
    return parseResponse<DocumentManifest>(res);
  },
};
