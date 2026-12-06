export interface RectBox {
  x: number;
  y: number;
  w: number;
  h: number;
  nx: number;
  ny: number;
  nw: number;
  nh: number;
}

export interface PageInfo {
  index: number;
  number: number;
  width_pt: number;
  height_pt: number;
  rotation: number;
  widget_count: number;
  annot_count: number;
  image_count: number;
}

export type PdfFieldType =
  | 'text'
  | 'checkbox'
  | 'radiobutton'
  | 'combobox'
  | 'listbox'
  | 'signature'
  | 'button'
  | 'unknown';

export interface FormFieldInfo {
  xref: number;
  page_index: number;
  name: string;
  label: string;
  field_type: PdfFieldType;
  value: string | boolean;
  options: string[];
  rect: RectBox;
  read_only: boolean;
  required: boolean;
  multiline: boolean;
}

export interface TocEntry {
  level: number;
  title: string;
  page_number: number;
}

export interface DocumentMetadata {
  title: string;
  author: string;
  subject: string;
  keywords: string;
  creator: string;
  producer: string;
  creation_date: string;
  mod_date: string;
}

export interface HistoryStep {
  revision: number;
  label: string;
  timestamp: string;
  size_bytes: number;
}

export interface DocumentManifest {
  doc_id: string;
  filename: string;
  revision: number;
  total_revisions: number;
  can_undo: boolean;
  can_redo: boolean;
  history: HistoryStep[];
  file_size_bytes: number;
  original_size_bytes: number;
  page_count: number;
  pdf_version: string;
  was_encrypted: boolean;
  embedded_image_count: number;
  font_count: number;
  metadata: DocumentMetadata;
  pages: PageInfo[];
  fields: FormFieldInfo[];
  toc: TocEntry[];
}

export interface TextSpanInfo {
  id: string;
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  nx: number;
  ny: number;
  nw: number;
  nh: number;
  origin_x: number;
  origin_y: number;
  font: string;
  size: number;
  color_hex: string;
  is_bold: boolean;
  is_italic: boolean;
}

export type StudioMode =
  | 'organize'
  | 'canvas'
  | 'forms'
  | 'redact'
  | 'finishing';

export type CanvasTool =
  | 'select'
  | 'edit-text'
  | 'add-text'
  | 'ink'
  | 'highlight'
  | 'underline'
  | 'strikeout'
  | 'rect'
  | 'ellipse'
  | 'stamp'
  | 'qr'
  | 'link'
  | 'signature'
  | 'image'
  | 'crop';

export type FormBuilderTool =
  | 'inspect'
  | 'draw-text'
  | 'draw-textarea'
  | 'draw-checkbox'
  | 'draw-combobox';

export type OverlayKind =
  | 'text'
  | 'highlight'
  | 'underline'
  | 'strikeout'
  | 'rect'
  | 'ellipse'
  | 'stamp'
  | 'image'
  | 'signature'
  | 'ink'
  | 'qr'
  | 'link';

export interface DraftOverlayItem {
  id: string;
  kind: OverlayKind;
  page_index: number;
  nx: number;
  ny: number;
  nw: number;
  nh: number;
  text: string;
  sublabel: string;
  url?: string;
  points?: number[][];
  font_family: 'helv' | 'tiro' | 'cour';
  font_size: number;
  bold: boolean;
  italic: boolean;
  color_hex: string;
  fill_hex: string | null;
  stroke_width: number;
  opacity: number;
  rotation: number;
  data_url: string;
}

export interface ExtractedTableItem {
  table_index: number;
  page_number: number;
  row_count: number;
  col_count: number;
  rows: string[][];
  csv: string;
  markdown: string;
}

export interface PdfDiffPageSummary {
  page_number: number;
  changed: boolean;
  pixel_diff_pct: number;
  added_lines: string[];
  removed_lines: string[];
}

export interface PdfCompareResponse {
  diff_doc_id: string;
  diff_manifest: DocumentManifest;
  total_pages_compared: number;
  changed_pages_count: number;
  similarity_pct: number;
  pages: PdfDiffPageSummary[];
}

export interface DraftRedactionBox {
  id: string;
  page_index: number;
  nx: number;
  ny: number;
  nw: number;
  nh: number;
  overlay_text: string;
  fill_hex: string;
  text_hex: string;
}

export type RegexPreset =
  | 'email'
  | 'phone'
  | 'ssn'
  | 'credit_card'
  | 'ipv4'
  | 'date';
