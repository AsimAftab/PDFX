from __future__ import annotations

from typing import Literal, Optional, Union
from pydantic import BaseModel, Field


class RectBox(BaseModel):
    x: float
    y: float
    w: float
    h: float
    nx: float = 0.0
    ny: float = 0.0
    nw: float = 0.0
    nh: float = 0.0


class PageInfo(BaseModel):
    index: int
    number: int
    width_pt: float
    height_pt: float
    rotation: int
    widget_count: int = 0
    annot_count: int = 0
    image_count: int = 0


class FormFieldInfo(BaseModel):
    xref: int
    page_index: int
    name: str
    label: str = ""
    field_type: Literal[
        "text",
        "checkbox",
        "radiobutton",
        "combobox",
        "listbox",
        "signature",
        "button",
        "unknown",
    ]
    value: Union[str, bool] = ""
    options: list[str] = Field(default_factory=list)
    rect: RectBox
    read_only: bool = False
    required: bool = False
    multiline: bool = False


class TocEntry(BaseModel):
    level: int
    title: str
    page_number: int


class DocumentMetadata(BaseModel):
    title: str = ""
    author: str = ""
    subject: str = ""
    keywords: str = ""
    creator: str = ""
    producer: str = ""
    creation_date: str = ""
    mod_date: str = ""


class HistoryStep(BaseModel):
    revision: int
    label: str
    timestamp: str
    size_bytes: int


class DocumentManifest(BaseModel):
    doc_id: str
    filename: str
    revision: int
    total_revisions: int
    can_undo: bool
    can_redo: bool
    history: list[HistoryStep]
    file_size_bytes: int
    original_size_bytes: int
    page_count: int
    pdf_version: str
    was_encrypted: bool = False
    embedded_image_count: int = 0
    font_count: int = 0
    metadata: DocumentMetadata
    pages: list[PageInfo]
    fields: list[FormFieldInfo]
    toc: list[TocEntry]


class TextSpanInfo(BaseModel):
    id: str
    text: str
    x: float
    y: float
    w: float
    h: float
    nx: float
    ny: float
    nw: float
    nh: float
    origin_x: float
    origin_y: float
    font: str
    size: float
    color_hex: str
    is_bold: bool = False
    is_italic: bool = False


# --- Page Organization Requests ---

class ReorderPagesRequest(BaseModel):
    page_order: list[int] = Field(..., min_length=1)


class RotatePagesRequest(BaseModel):
    page_indices: list[int] = Field(..., min_length=1)
    angle: int = 90


class DeletePagesRequest(BaseModel):
    page_indices: list[int] = Field(..., min_length=1)


class InsertBlankPageRequest(BaseModel):
    at_index: int = -1
    width_pt: float = 612.0
    height_pt: float = 792.0


class CropPagesRequest(BaseModel):
    page_indices: list[int] = Field(..., min_length=1)
    left_pt: float = 0.0
    top_pt: float = 0.0
    right_pt: float = 0.0
    bottom_pt: float = 0.0


class SplitRequest(BaseModel):
    mode: Literal["ranges", "every_n", "burst"] = "ranges"
    ranges: str = ""
    every_n: int = 1


# --- AcroForm Requests ---

class FieldValueUpdate(BaseModel):
    xref: Optional[int] = None
    page_index: Optional[int] = None
    name: str
    value: Union[str, bool]
    read_only: Optional[bool] = None
    required: Optional[bool] = None


class UpdateFormFieldsRequest(BaseModel):
    updates: list[FieldValueUpdate] = Field(default_factory=list)
    flatten: bool = False


class CreateFormFieldRequest(BaseModel):
    page_index: int
    name: str
    label: str = ""
    field_type: Literal["text", "textarea", "checkbox", "combobox"] = "text"
    nx: float
    ny: float
    nw: float
    nh: float
    default_value: Union[str, bool] = ""
    options: list[str] = Field(default_factory=list)
    font_size: float = 11.0
    required: bool = False
    read_only: bool = False
    border_hex: str = "#334155"
    fill_hex: str = "#F8FAFC"
    text_hex: str = "#0F172A"


class DeleteFormFieldRequest(BaseModel):
    page_index: int
    xref: Optional[int] = None
    name: Optional[str] = None


class FlattenRequest(BaseModel):
    widgets: bool = True
    annotations: bool = False


# --- Text Editing & Search/Replace Requests ---

class EditTextSpanRequest(BaseModel):
    page_index: int
    nx: float
    ny: float
    nw: float
    nh: float
    original_text: str = ""
    new_text: str
    font_name: Literal["helv", "tiro", "cour"] = "helv"
    font_size: float = 11.0
    bold: bool = False
    italic: bool = False
    color_hex: str = "#111827"
    fill_bg_hex: str = "#FFFFFF"


class FindReplaceTextRequest(BaseModel):
    find_text: str = Field(..., min_length=1)
    replace_text: str = ""
    font_size_scale: float = 1.0
    color_hex: str = "#111827"
    fill_bg_hex: str = "#FFFFFF"
    page_indices: Optional[list[int]] = None


# --- Canvas Annotations, Shapes, Stamps & Signatures ---

class CanvasOverlayItem(BaseModel):
    kind: Literal[
        "text",
        "highlight",
        "underline",
        "strikeout",
        "rect",
        "ellipse",
        "stamp",
        "image",
        "signature",
        "ink",
        "qr",
        "link",
    ]
    page_index: int
    nx: float
    ny: float
    nw: float
    nh: float
    text: str = ""
    sublabel: str = ""
    url: str = ""
    points: list[list[float]] = Field(default_factory=list)
    font_family: Literal["helv", "tiro", "cour"] = "helv"
    font_size: float = 14.0
    bold: bool = False
    italic: bool = False
    color_hex: str = "#111111"
    fill_hex: Optional[str] = None
    stroke_width: float = 2.0
    opacity: float = 1.0
    rotation: int = 0
    data_url: str = ""


class ApplyCanvasOverlaysRequest(BaseModel):
    items: list[CanvasOverlayItem] = Field(..., min_length=1)


# --- Redaction Requests ---

class RedactionBox(BaseModel):
    page_index: int
    nx: float
    ny: float
    nw: float
    nh: float
    overlay_text: str = ""
    fill_hex: str = "#000000"
    text_hex: str = "#FFFFFF"


class ApplyRedactionsRequest(BaseModel):
    boxes: list[RedactionBox] = Field(default_factory=list)
    search_terms: list[str] = Field(default_factory=list)
    regex_presets: list[
        Literal["email", "phone", "ssn", "credit_card", "ipv4", "date"]
    ] = Field(default_factory=list)
    fill_hex: str = "#000000"
    text_hex: str = "#FFFFFF"
    overlay_text: str = ""


# --- Metadata, Sanitization & Encryption ---

class UpdateMetadataRequest(BaseModel):
    title: str = ""
    author: str = ""
    subject: str = ""
    keywords: str = ""
    creator: str = "PDFX Precision Studio"
    producer: str = "PDFX Engine (PyMuPDF)"


class SanitizeRequest(BaseModel):
    metadata: bool = True
    xml_metadata: bool = True
    javascript: bool = True
    embedded_files: bool = True
    attached_files: bool = True
    thumbnails: bool = True
    hidden_text: bool = False
    remove_links: bool = False


class EncryptExportRequest(BaseModel):
    user_password: str = ""
    owner_password: str = ""
    allow_print: bool = True
    allow_copy: bool = True
    allow_annotate: bool = True
    allow_form_fill: bool = True
    allow_modify: bool = False


# --- Watermark, Page Numbers, Compression & Exports ---

class WatermarkRequest(BaseModel):
    text: str = Field(..., min_length=1)
    font_size: float = 48.0
    rotation: float = -35.0
    color_hex: str = "#64748B"
    opacity: float = 0.20
    mode: Literal["center", "tiled", "header", "footer"] = "center"
    overlay: bool = True
    page_indices: Optional[list[int]] = None


class PageNumbersRequest(BaseModel):
    position: Literal[
        "bottom-right",
        "bottom-center",
        "bottom-left",
        "top-right",
        "top-center",
        "top-left",
    ] = "bottom-right"
    format_template: str = "Page {n} of {total}"
    start_number: int = 1
    font_size: float = 10.0
    color_hex: str = "#334155"
    margin_pt: float = 28.0
    skip_first_page: bool = False


class CompressRequest(BaseModel):
    deflate: bool = True
    garbage_level: int = Field(default=4, ge=0, le=4)
    clean_streams: bool = True
    subset_fonts: bool = True
    downsample_images: bool = False
    grayscale: bool = False
    max_image_dpi: int = Field(default=150, ge=50, le=600)
    jpeg_quality: int = Field(default=75, ge=20, le=95)


class EnhanceScansRequest(BaseModel):
    orientation: Literal["uniform_portrait", "uniform_landscape", "keep"] = "uniform_portrait"
    enhance_mode: Literal["none", "magic_scan", "crisp_bw", "vivid"] = "magic_scan"
    dpi: int = Field(default=180, ge=96, le=300)
    page_indices: Optional[list[int]] = None


# --- Everyday Pro Suite Schemas (10 Market-Beating Features) ---

class NUpRequest(BaseModel):
    pages_per_sheet: Literal[2, 4, 6] = 2
    paper_size: Literal["a4", "letter"] = "a4"
    orientation: Literal["landscape", "portrait"] = "landscape"
    margin_pt: float = Field(default=20.0, ge=0.0, le=72.0)
    draw_border: bool = True


class NormalizePageSizeRequest(BaseModel):
    target_size: Literal["a4", "letter"] = "a4"
    orientation: Literal["auto", "portrait", "landscape"] = "auto"
    margin_pt: float = Field(default=0.0, ge=0.0, le=72.0)


class DeSpreadRequest(BaseModel):
    axis: Literal["vertical", "horizontal"] = "vertical"
    reading_order: Literal["ltr", "rtl"] = "ltr"
    split_ratio: float = Field(default=0.5, ge=0.25, le=0.75)
    only_wide_pages: bool = False
    page_indices: Optional[list[int]] = None


class UpdateTocRequest(BaseModel):
    entries: list[TocEntry] = Field(default_factory=list)


class HeaderFooterZoneRequest(BaseModel):
    header_left: str = ""
    header_center: str = ""
    header_right: str = ""
    footer_left: str = ""
    footer_center: str = ""
    footer_right: str = ""
    bates_prefix: str = "DOC-"
    bates_start: int = 1
    bates_digits: int = Field(default=4, ge=1, le=10)
    font_size: float = Field(default=9.0, ge=6.0, le=24.0)
    color_hex: str = "#333333"
    margin_pt: float = Field(default=24.0, ge=10.0, le=72.0)
    skip_first_page: bool = False


class ImportFormDataRequest(BaseModel):
    values: dict[str, Union[str, bool]] = Field(default_factory=dict)
    flatten: bool = False


class ReaderThemeRequest(BaseModel):
    theme: Literal["dark", "sepia", "grayscale_print"] = "dark"
    dpi: int = Field(default=150, ge=96, le=240)


class ExtractedTableItem(BaseModel):
    table_index: int
    page_number: int
    row_count: int
    col_count: int
    rows: list[list[str]]
    csv: str
    markdown: str


class PdfDiffPageSummary(BaseModel):
    page_number: int
    changed: bool
    pixel_diff_pct: float
    added_lines: list[str]
    removed_lines: list[str]


class PdfCompareResponse(BaseModel):
    diff_doc_id: str
    diff_manifest: DocumentManifest
    total_pages_compared: int
    changed_pages_count: int
    similarity_pct: float
    pages: list[PdfDiffPageSummary]

