from __future__ import annotations

import base64
import io
import math
import re
import zipfile
from typing import Optional, Union

import pymupdf as fitz
from PIL import Image, ImageEnhance, ImageFilter, ImageOps

try:
    import pymupdf4llm  # type: ignore[import-not-found]
except ImportError:
    pymupdf4llm = None

from app.models import (
    ApplyCanvasOverlaysRequest,
    ApplyRedactionsRequest,
    CompressRequest,
    CreateFormFieldRequest,
    CropPagesRequest,
    DeleteFormFieldRequest,
    DocumentManifest,
    DocumentMetadata,
    EditTextSpanRequest,
    EncryptExportRequest,
    EnhanceScansRequest,
    FieldValueUpdate,
    FindReplaceTextRequest,
    FlattenRequest,
    FormFieldInfo,
    HistoryStep,
    PageInfo,
    PageNumbersRequest,
    RectBox,
    SanitizeRequest,
    SplitRequest,
    TextSpanInfo,
    TocEntry,
    UpdateFormFieldsRequest,
    UpdateMetadataRequest,
    WatermarkRequest,
)
from app.services.session_store import DocumentSession


FIELD_FLAG_READ_ONLY = getattr(fitz, "PDF_FIELD_IS_READ_ONLY", 1 << 0)
FIELD_FLAG_REQUIRED = getattr(fitz, "PDF_FIELD_IS_REQUIRED", 1 << 1)
FIELD_FLAG_MULTILINE = getattr(fitz, "PDF_TX_FIELD_IS_MULTILINE", 1 << 12)
FIELD_FLAG_COMBO = getattr(fitz, "PDF_CH_FIELD_IS_COMBO", 1 << 17)

REGEX_PATTERNS: dict[str, re.Pattern[str]] = {
    "email": re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b"),
    "phone": re.compile(
        r"(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\b\d{3}[\s.-])\d{3}[\s.-]?\d{4}\b"
    ),
    "ssn": re.compile(r"\b\d{3}-\d{2}-\d{4}\b"),
    "credit_card": re.compile(r"\b(?:\d[ -]*?){13,16}\b"),
    "ipv4": re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b"),
    "date": re.compile(
        r"\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}/\d{2,4})\b"
    ),
}


def hex_to_rgb(hex_color: Optional[str], fallback: tuple[float, float, float] = (0.0, 0.0, 0.0)) -> tuple[float, float, float]:
    if not hex_color:
        return fallback
    s = hex_color.strip().lstrip("#")
    if len(s) == 3:
        s = "".join(ch * 2 for ch in s)
    if len(s) != 6:
        return fallback
    try:
        r = int(s[0:2], 16) / 255.0
        g = int(s[2:4], 16) / 255.0
        b = int(s[4:6], 16) / 255.0
        return (r, g, b)
    except ValueError:
        return fallback


def int_srgb_to_hex(color_int: int) -> str:
    r = (color_int >> 16) & 0xFF
    g = (color_int >> 8) & 0xFF
    b = color_int & 0xFF
    return f"#{r:02X}{g:02X}{b:02X}"


def resolve_base14_font(family: str = "helv", bold: bool = False, italic: bool = False) -> str:
    fam = (family or "helv").lower()
    if fam.startswith("ti") or "serif" in fam or "times" in fam:
        if bold and italic:
            return "tibi"
        if bold:
            return "tibo"
        if italic:
            return "tiit"
        return "tiro"
    if fam.startswith("co") or "mono" in fam or "courier" in fam:
        if bold and italic:
            return "cobi"
        if bold:
            return "cobo"
        if italic:
            return "coit"
        return "cour"
    if bold and italic:
        return "hebi"
    if bold:
        return "hebo"
    if italic:
        return "heit"
    return "helv"


def norm_to_page_rect(page: fitz.Page, nx: float, ny: float, nw: float, nh: float) -> fitz.Rect:
    pr = page.rect
    x0 = pr.x0 + max(0.0, min(1.0, nx)) * pr.width
    y0 = pr.y0 + max(0.0, min(1.0, ny)) * pr.height
    w = max(2.0, nw * pr.width)
    h = max(2.0, nh * pr.height)
    x1 = min(pr.x1, x0 + w)
    y1 = min(pr.y1, y0 + h)
    if x1 <= x0 + 1.0:
        x1 = min(pr.x1, x0 + 4.0)
    if y1 <= y0 + 1.0:
        y1 = min(pr.y1, y0 + 4.0)
    return fitz.Rect(x0, y0, x1, y1)


def page_rect_to_box(page: fitz.Page, r: fitz.Rect) -> RectBox:
    pr = page.rect
    pw = max(pr.width, 1.0)
    ph = max(pr.height, 1.0)
    return RectBox(
        x=round(r.x0 - pr.x0, 2),
        y=round(r.y0 - pr.y0, 2),
        w=round(r.width, 2),
        h=round(r.height, 2),
        nx=round((r.x0 - pr.x0) / pw, 6),
        ny=round((r.y0 - pr.y0) / ph, 6),
        nw=round(r.width / pw, 6),
        nh=round(r.height / ph, 6),
    )


def decode_pdf_bytes(raw_bytes: bytes, password: str = "") -> tuple[bytes, bool]:
    """Opens PDF bytes, authenticates if encrypted, and returns unencrypted working bytes."""
    doc = fitz.open("pdf", raw_bytes)
    try:
        was_encrypted = bool(doc.is_encrypted)
        if doc.needs_pass:
            if not password or not doc.authenticate(password):
                raise PermissionError("PDF is password-protected. Provide a valid password to unlock.")
            clean_bytes = doc.tobytes(encryption=fitz.PDF_ENCRYPT_NONE, garbage=1, deflate=True)
            return clean_bytes, True
        if was_encrypted:
            clean_bytes = doc.tobytes(encryption=fitz.PDF_ENCRYPT_NONE, garbage=1, deflate=True)
            return clean_bytes, True
        return raw_bytes, False
    finally:
        doc.close()


def _map_widget_type(w: fitz.Widget) -> str:
    ft = w.field_type
    if ft == fitz.PDF_WIDGET_TYPE_TEXT:
        return "text"
    if ft == fitz.PDF_WIDGET_TYPE_CHECKBOX:
        return "checkbox"
    if ft == fitz.PDF_WIDGET_TYPE_RADIOBUTTON:
        return "radiobutton"
    if ft == fitz.PDF_WIDGET_TYPE_COMBOBOX:
        return "combobox"
    if ft == fitz.PDF_WIDGET_TYPE_LISTBOX:
        return "listbox"
    if ft == fitz.PDF_WIDGET_TYPE_SIGNATURE:
        return "signature"
    if ft == fitz.PDF_WIDGET_TYPE_BUTTON:
        return "button"
    return "unknown"


def _normalize_widget_value(w: fitz.Widget, kind: str) -> Union[str, bool]:
    raw = w.field_value
    if kind == "checkbox":
        if isinstance(raw, bool):
            return raw
        sval = str(raw or "").strip()
        if not sval or sval.lower() in ("off", "false", "0", "no", "none"):
            return False
        on_val = w.on_state()
        if on_val and isinstance(on_val, str):
            return sval == on_val or sval.lower() in ("yes", "true", "on", "1")
        return True
    if raw is None:
        return ""
    return str(raw)


def _extract_choice_options(w: fitz.Widget) -> list[str]:
    opts: list[str] = []
    if not w.choice_values:
        return opts
    for item in w.choice_values:
        if isinstance(item, (list, tuple)) and item:
            opts.append(str(item[0]))
        else:
            opts.append(str(item))
    return opts


def build_manifest(session: DocumentSession) -> DocumentManifest:
    with session.lock:
        current_entry = session.revisions[session.current_index]
        pdf_bytes = current_entry.path.read_bytes()
        history = [
            HistoryStep(
                revision=r.revision,
                label=r.label,
                timestamp=r.timestamp,
                size_bytes=r.size_bytes,
            )
            for r in session.revisions
        ]
        can_undo = session.current_index > 0
        can_redo = session.current_index < len(session.revisions) - 1
        current_rev = current_entry.revision
        total_revs = len(session.revisions)

    doc = fitz.open("pdf", pdf_bytes)
    try:
        meta_raw = doc.metadata or {}
        metadata = DocumentMetadata(
            title=meta_raw.get("title") or "",
            author=meta_raw.get("author") or "",
            subject=meta_raw.get("subject") or "",
            keywords=meta_raw.get("keywords") or "",
            creator=meta_raw.get("creator") or "",
            producer=meta_raw.get("producer") or "",
            creation_date=meta_raw.get("creationDate") or "",
            mod_date=meta_raw.get("modDate") or "",
        )

        pages: list[PageInfo] = []
        fields: list[FormFieldInfo] = []
        unique_images: set[int] = set()
        unique_fonts: set[str] = set()

        for idx in range(doc.page_count):
            page = doc[idx]
            pr = page.rect
            page_images = page.get_images(full=False)
            for img in page_images:
                unique_images.add(img[0])
            for fnt in page.get_fonts(full=False):
                unique_fonts.add(str(fnt[3]))

            widgets = list(page.widgets() or [])
            annots = list(page.annots() or [])

            pages.append(
                PageInfo(
                    index=idx,
                    number=idx + 1,
                    width_pt=round(pr.width, 2),
                    height_pt=round(pr.height, 2),
                    rotation=page.rotation,
                    widget_count=len(widgets),
                    annot_count=len(annots),
                    image_count=len(page_images),
                )
            )

            for w in widgets:
                kind = _map_widget_type(w)
                flags = int(w.field_flags or 0)
                fields.append(
                    FormFieldInfo(
                        xref=int(w.xref),
                        page_index=idx,
                        name=w.field_name or f"field_{w.xref}",
                        label=w.field_label or "",
                        field_type=kind,  # type: ignore[arg-type]
                        value=_normalize_widget_value(w, kind),
                        options=_extract_choice_options(w),
                        rect=page_rect_to_box(page, w.rect),
                        read_only=bool(flags & FIELD_FLAG_READ_ONLY),
                        required=bool(flags & FIELD_FLAG_REQUIRED),
                        multiline=bool(flags & FIELD_FLAG_MULTILINE),
                    )
                )

        toc_raw = doc.get_toc(simple=True) or []
        toc = [
            TocEntry(level=int(item[0]), title=str(item[1]), page_number=int(item[2]))
            for item in toc_raw
            if len(item) >= 3
        ]

        pdf_ver = meta_raw.get("format") or "PDF 1.7"

        return DocumentManifest(
            doc_id=session.doc_id,
            filename=session.filename,
            revision=current_rev,
            total_revisions=total_revs,
            can_undo=can_undo,
            can_redo=can_redo,
            history=history,
            file_size_bytes=len(pdf_bytes),
            original_size_bytes=session.original_size_bytes,
            page_count=doc.page_count,
            pdf_version=pdf_ver,
            was_encrypted=session.was_encrypted,
            embedded_image_count=len(unique_images),
            font_count=len(unique_fonts),
            metadata=metadata,
            pages=pages,
            fields=fields,
            toc=toc,
        )
    finally:
        doc.close()


# ============================================================================
# 1. PAGE ORGANIZATION, MERGE, SPLIT & CROP
# ============================================================================

def reorder_pages(pdf_bytes: bytes, page_order: list[int]) -> bytes:
    doc = fitz.open("pdf", pdf_bytes)
    try:
        if not page_order:
            raise ValueError("Resulting document must have at least one page.")
        for idx in page_order:
            if idx < 0 or idx >= doc.page_count:
                raise ValueError(f"Page index {idx} out of bounds (0..{doc.page_count - 1}).")
        doc.select(page_order)
        return doc.tobytes(garbage=2, deflate=True)
    finally:
        doc.close()


def rotate_pages(pdf_bytes: bytes, page_indices: list[int], angle: int) -> bytes:
    if angle % 90 != 0:
        raise ValueError("Rotation angle must be a multiple of 90 degrees.")
    doc = fitz.open("pdf", pdf_bytes)
    try:
        for idx in page_indices:
            if 0 <= idx < doc.page_count:
                p = doc[idx]
                p.set_rotation((p.rotation + angle) % 360)
        return doc.tobytes(garbage=1, deflate=True)
    finally:
        doc.close()


def delete_pages(pdf_bytes: bytes, page_indices: list[int]) -> bytes:
    doc = fitz.open("pdf", pdf_bytes)
    try:
        to_remove = set(i for i in page_indices if 0 <= i < doc.page_count)
        remaining = [i for i in range(doc.page_count) if i not in to_remove]
        if not remaining:
            raise ValueError("Cannot delete every page in the document.")
        doc.select(remaining)
        return doc.tobytes(garbage=3, deflate=True)
    finally:
        doc.close()


def insert_blank_page(pdf_bytes: bytes, at_index: int, width_pt: float, height_pt: float) -> bytes:
    doc = fitz.open("pdf", pdf_bytes)
    try:
        pos = at_index if 0 <= at_index <= doc.page_count else -1
        doc.new_page(pno=pos, width=max(72.0, width_pt), height=max(72.0, height_pt))
        return doc.tobytes(garbage=1, deflate=True)
    finally:
        doc.close()


def crop_pages(pdf_bytes: bytes, req: CropPagesRequest) -> bytes:
    doc = fitz.open("pdf", pdf_bytes)
    try:
        for idx in req.page_indices:
            if 0 <= idx < doc.page_count:
                page = doc[idx]
                cb = page.cropbox
                new_box = fitz.Rect(
                    cb.x0 + max(0.0, req.left_pt),
                    cb.y0 + max(0.0, req.top_pt),
                    cb.x1 - max(0.0, req.right_pt),
                    cb.y1 - max(0.0, req.bottom_pt),
                )
                if new_box.width < 36.0 or new_box.height < 36.0:
                    raise ValueError("Crop margins are too large; remaining page area is smaller than 0.5 inch.")
                page.set_cropbox(new_box)
        return doc.tobytes(garbage=1, deflate=True)
    finally:
        doc.close()


def parse_page_ranges(range_spec: str, total_pages: int) -> list[int]:
    """Parses 1-based page ranges like '1-3, 5, 7-9' into 0-based indices."""
    spec = (range_spec or "").strip()
    if not spec or spec.lower() == "all":
        return list(range(total_pages))

    indices: list[int] = []
    for part in spec.split(","):
        token = part.strip()
        if not token:
            continue
        if "-" in token:
            start_s, end_s = token.split("-", 1)
            start = int(start_s.strip())
            end = int(end_s.strip())
            step = 1 if end >= start else -1
            for p in range(start, end + step, step):
                if 1 <= p <= total_pages:
                    indices.append(p - 1)
        else:
            p = int(token)
            if 1 <= p <= total_pages:
                indices.append(p - 1)
    if not indices:
        raise ValueError(f"No valid pages matched range '{range_spec}' (document has {total_pages} pages).")
    return indices


def merge_pdfs(
    files: list[tuple[str, bytes]],
    ranges: Optional[list[str]] = None,
) -> bytes:
    if not files:
        raise ValueError("Provide at least one PDF file to merge.")
    out_doc = fitz.open()
    try:
        for i, (_fname, raw) in enumerate(files):
            clean_bytes, _ = decode_pdf_bytes(raw)
            src = fitz.open("pdf", clean_bytes)
            try:
                r_spec = ranges[i] if ranges and i < len(ranges) else ""
                if r_spec and r_spec.strip() and r_spec.strip().lower() != "all":
                    sel = parse_page_ranges(r_spec, src.page_count)
                    src.select(sel)
                out_doc.insert_pdf(src)
            finally:
                src.close()
        return out_doc.tobytes(garbage=3, deflate=True)
    finally:
        out_doc.close()


def append_or_insert_pdf(base_bytes: bytes, addition_bytes: bytes, at_index: int = -1) -> bytes:
    base_doc = fitz.open("pdf", base_bytes)
    clean_add, _ = decode_pdf_bytes(addition_bytes)
    add_doc = fitz.open("pdf", clean_add)
    try:
        start_at = at_index if 0 <= at_index <= base_doc.page_count else -1
        base_doc.insert_pdf(add_doc, start_at=start_at)
        return base_doc.tobytes(garbage=2, deflate=True)
    finally:
        add_doc.close()
        base_doc.close()


def extract_pages_pdf(pdf_bytes: bytes, range_spec: str) -> bytes:
    doc = fitz.open("pdf", pdf_bytes)
    try:
        indices = parse_page_ranges(range_spec, doc.page_count)
        doc.select(indices)
        return doc.tobytes(garbage=3, deflate=True)
    finally:
        doc.close()


def split_pdf_to_zip(pdf_bytes: bytes, base_filename: str, req: SplitRequest) -> bytes:
    stem = re.sub(r"\.pdf$", "", base_filename, flags=re.IGNORECASE) or "document"
    src = fitz.open("pdf", pdf_bytes)
    try:
        total = src.page_count
        groups: list[tuple[str, list[int]]] = []

        if req.mode == "burst":
            for i in range(total):
                groups.append((f"{stem}_page_{i + 1:03d}.pdf", [i]))
        elif req.mode == "every_n":
            step = max(1, req.every_n)
            chunk_idx = 1
            for start in range(0, total, step):
                pages = list(range(start, min(total, start + step)))
                groups.append((f"{stem}_part_{chunk_idx:02d}_p{pages[0]+1}-{pages[-1]+1}.pdf", pages))
                chunk_idx += 1
        else:
            # Ranges separated by semicolon or comma groups
            raw_groups = [g.strip() for g in re.split(r"[;|]", req.ranges) if g.strip()]
            if not raw_groups:
                raw_groups = [g.strip() for g in req.ranges.split(",") if g.strip()]
            if not raw_groups:
                raise ValueError("Specify page ranges to split (e.g. '1-2, 3-5').")
            for idx, g_spec in enumerate(raw_groups, start=1):
                pages = parse_page_ranges(g_spec, total)
                safe_label = re.sub(r"[^0-9A-Za-z_-]+", "_", g_spec)
                groups.append((f"{stem}_split_{idx:02d}_p{safe_label}.pdf", pages))

        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for out_name, page_list in groups:
                part = fitz.open()
                try:
                    for p_idx in page_list:
                        part.insert_pdf(src, from_page=p_idx, to_page=p_idx)
                    zf.writestr(out_name, part.tobytes(garbage=3, deflate=True))
                finally:
                    part.close()
        return buf.getvalue()
    finally:
        src.close()


# ============================================================================
# 2. ACROFORM INSPECTOR, FIELD EDITOR, BUILDER & FLATTENING
# ============================================================================

def update_form_fields(pdf_bytes: bytes, req: UpdateFormFieldsRequest) -> bytes:
    doc = fitz.open("pdf", pdf_bytes)
    try:
        by_xref: dict[int, FieldValueUpdate] = {}
        by_name: dict[str, FieldValueUpdate] = {}
        for upd in req.updates:
            if upd.xref is not None:
                by_xref[upd.xref] = upd
            by_name[upd.name] = upd

        for page in doc:
            for w in page.widgets() or []:
                match = by_xref.get(int(w.xref)) or by_name.get(w.field_name or "")
                if match is None:
                    continue
                kind = _map_widget_type(w)
                if kind == "checkbox":
                    truthy = (
                        match.value
                        if isinstance(match.value, bool)
                        else str(match.value).lower() in ("true", "1", "yes", "on")
                    )
                    if truthy:
                        on_st = w.on_state()
                        w.field_value = on_st if isinstance(on_st, str) and on_st else True
                    else:
                        w.field_value = False
                else:
                    s_val = str(match.value)
                    if s_val == "":
                        w.reset()
                        doc.xref_set_key(w.xref, "V", "()")
                    w.field_value = s_val

                flags = int(w.field_flags or 0)
                if match.read_only is not None:
                    flags = (flags | FIELD_FLAG_READ_ONLY) if match.read_only else (flags & ~FIELD_FLAG_READ_ONLY)
                if match.required is not None:
                    flags = (flags | FIELD_FLAG_REQUIRED) if match.required else (flags & ~FIELD_FLAG_REQUIRED)
                w.field_flags = flags
                w.update()

        if req.flatten:
            doc.bake(annots=False, widgets=True)

        return doc.tobytes(garbage=2, deflate=True)
    finally:
        doc.close()


def create_form_field(pdf_bytes: bytes, req: CreateFormFieldRequest) -> bytes:
    doc = fitz.open("pdf", pdf_bytes)
    try:
        if req.page_index < 0 or req.page_index >= doc.page_count:
            raise ValueError("Target page index is out of range.")
        page = doc[req.page_index]

        clean_name = re.sub(r"[^A-Za-z0-9_.-]+", "_", req.name.strip()) or f"field_p{req.page_index + 1}"
        # Ensure uniqueness across existing fields on page
        existing_names = {w.field_name for p in doc for w in (p.widgets() or []) if w.field_name}
        base_name = clean_name
        suffix = 2
        while clean_name in existing_names:
            clean_name = f"{base_name}_{suffix}"
            suffix += 1

        w = fitz.Widget()
        w.field_name = clean_name
        w.field_label = req.label or clean_name
        w.rect = norm_to_page_rect(page, req.nx, req.ny, req.nw, req.nh)
        w.border_color = hex_to_rgb(req.border_hex, (0.2, 0.25, 0.33))
        w.fill_color = hex_to_rgb(req.fill_hex, (0.97, 0.98, 0.99))
        w.text_color = hex_to_rgb(req.text_hex, (0.06, 0.09, 0.16))
        w.border_width = 1.0
        w.text_fontsize = req.font_size

        flags = 0
        if req.read_only:
            flags |= FIELD_FLAG_READ_ONLY
        if req.required:
            flags |= FIELD_FLAG_REQUIRED

        if req.field_type == "checkbox":
            w.field_type = fitz.PDF_WIDGET_TYPE_CHECKBOX
            w.field_flags = flags
            truthy = (
                req.default_value
                if isinstance(req.default_value, bool)
                else str(req.default_value).lower() in ("true", "1", "yes", "on")
            )
            w.field_value = True if truthy else False
        elif req.field_type == "combobox":
            w.field_type = fitz.PDF_WIDGET_TYPE_COMBOBOX
            opts = [o.strip() for o in req.options if o.strip()] or ["Option 1", "Option 2"]
            w.choice_values = opts
            w.field_flags = flags | FIELD_FLAG_COMBO
            default_str = str(req.default_value).strip()
            w.field_value = default_str if default_str in opts else opts[0]
        elif req.field_type == "textarea":
            w.field_type = fitz.PDF_WIDGET_TYPE_TEXT
            w.field_flags = flags | FIELD_FLAG_MULTILINE
            w.field_value = str(req.default_value or "")
        else:
            w.field_type = fitz.PDF_WIDGET_TYPE_TEXT
            w.field_flags = flags
            w.field_value = str(req.default_value or "")

        page.add_widget(w)
        return doc.tobytes(garbage=2, deflate=True)
    finally:
        doc.close()


def delete_form_field(pdf_bytes: bytes, req: DeleteFormFieldRequest) -> bytes:
    doc = fitz.open("pdf", pdf_bytes)
    try:
        if req.page_index < 0 or req.page_index >= doc.page_count:
            raise ValueError("Page index out of bounds.")
        page = doc[req.page_index]
        removed = False
        for w in list(page.widgets() or []):
            if (req.xref is not None and int(w.xref) == req.xref) or (
                req.name and w.field_name == req.name
            ):
                page.delete_widget(w)
                removed = True
        if not removed:
            raise ValueError("Target form field was not found on the specified page.")
        return doc.tobytes(garbage=2, deflate=True)
    finally:
        doc.close()


def flatten_document(pdf_bytes: bytes, req: FlattenRequest) -> bytes:
    doc = fitz.open("pdf", pdf_bytes)
    try:
        doc.bake(annots=req.annotations, widgets=req.widgets)
        return doc.tobytes(garbage=3, deflate=True)
    finally:
        doc.close()


# ============================================================================
# 3. EXISTING TEXT EXTRACTION, IN-PLACE EDITING & SEARCH/REPLACE
# ============================================================================

def extract_page_text_spans(pdf_bytes: bytes, page_index: int) -> list[TextSpanInfo]:
    doc = fitz.open("pdf", pdf_bytes)
    try:
        if page_index < 0 or page_index >= doc.page_count:
            raise ValueError("Page index out of bounds.")
        page = doc[page_index]
        pr = page.rect
        pw = max(pr.width, 1.0)
        ph = max(pr.height, 1.0)

        text_dict = page.get_text("dict", flags=fitz.TEXT_PRESERVE_WHITESPACE)
        spans_out: list[TextSpanInfo] = []
        seq = 0

        for block in text_dict.get("blocks", []):
            if block.get("type") != 0:
                continue
            for line in block.get("lines", []):
                for span in line.get("spans", []):
                    txt = span.get("text", "")
                    if not txt or not txt.strip():
                        continue
                    bbox = span.get("bbox", (0, 0, 0, 0))
                    r = fitz.Rect(bbox)
                    if r.width < 1.0 or r.height < 1.0:
                        continue
                    origin = span.get("origin", (r.x0, r.y1 - 2.0))
                    font_raw = str(span.get("font") or "Helvetica")
                    flags = int(span.get("flags") or 0)
                    is_italic = bool(flags & (1 << 1)) or "italic" in font_raw.lower() or "oblique" in font_raw.lower()
                    is_bold = bool(flags & (1 << 4)) or "bold" in font_raw.lower()
                    color_hex = int_srgb_to_hex(int(span.get("color") or 0))
                    seq += 1
                    spans_out.append(
                        TextSpanInfo(
                            id=f"p{page_index}_s{seq}",
                            text=txt,
                            x=round(r.x0 - pr.x0, 2),
                            y=round(r.y0 - pr.y0, 2),
                            w=round(r.width, 2),
                            h=round(r.height, 2),
                            nx=round((r.x0 - pr.x0) / pw, 6),
                            ny=round((r.y0 - pr.y0) / ph, 6),
                            nw=round(r.width / pw, 6),
                            nh=round(r.height / ph, 6),
                            origin_x=round(float(origin[0]) - pr.x0, 2),
                            origin_y=round(float(origin[1]) - pr.y0, 2),
                            font=font_raw,
                            size=round(float(span.get("size") or 11.0), 2),
                            color_hex=color_hex,
                            is_bold=is_bold,
                            is_italic=is_italic,
                        )
                    )
        return spans_out
    finally:
        doc.close()


def edit_text_span_in_place(pdf_bytes: bytes, req: EditTextSpanRequest) -> bytes:
    """Scrubs original text inside target span bounding box and writes replacement text cleanly."""
    doc = fitz.open("pdf", pdf_bytes)
    try:
        if req.page_index < 0 or req.page_index >= doc.page_count:
            raise ValueError("Page index out of bounds.")
        page = doc[req.page_index]
        target_rect = norm_to_page_rect(page, req.nx, req.ny, req.nw, req.nh)
        # Slightly inset vertical box by 0.5pt to avoid touching adjacent lines
        scrub_rect = fitz.Rect(
            target_rect.x0,
            target_rect.y0 + 0.4,
            target_rect.x1,
            max(target_rect.y0 + 1.5, target_rect.y1 - 0.4),
        )
        bg_rgb = hex_to_rgb(req.fill_bg_hex, (1.0, 1.0, 1.0))
        page.add_redact_annot(scrub_rect, fill=bg_rgb)
        page.apply_redactions(
            images=fitz.PDF_REDACT_IMAGE_NONE,
            graphics=fitz.PDF_REDACT_LINE_ART_NONE,
            text=fitz.PDF_REDACT_TEXT_REMOVE,
        )

        if req.new_text:
            fontname = resolve_base14_font(req.font_name, req.bold, req.italic)
            text_rgb = hex_to_rgb(req.color_hex, (0.07, 0.09, 0.15))
            # Insert at baseline inside expanded horizontal space so slightly longer edits never clip!
            baseline_y = target_rect.y0 + min(target_rect.height * 0.82, req.font_size * 0.95)
            page.insert_text(
                fitz.Point(target_rect.x0, baseline_y),
                req.new_text,
                fontname=fontname,
                fontsize=max(5.0, req.font_size),
                color=text_rgb,
            )

        return doc.tobytes(garbage=2, deflate=True)
    finally:
        doc.close()


def find_and_replace_text(pdf_bytes: bytes, req: FindReplaceTextRequest) -> tuple[bytes, int]:
    doc = fitz.open("pdf", pdf_bytes)
    replaced_count = 0
    try:
        target_pages = (
            [i for i in req.page_indices if 0 <= i < doc.page_count]
            if req.page_indices is not None
            else list(range(doc.page_count))
        )
        bg_rgb = hex_to_rgb(req.fill_bg_hex, (1.0, 1.0, 1.0))
        fg_rgb = hex_to_rgb(req.color_hex, (0.07, 0.09, 0.15))

        for p_idx in target_pages:
            page = doc[p_idx]
            hits = page.search_for(req.find_text)
            if not hits:
                continue
            insertions: list[tuple[fitz.Rect, float]] = []
            for rect in hits:
                est_size = max(6.0, round(rect.height * 0.78 * req.font_size_scale, 1))
                insertions.append((rect, est_size))
                page.add_redact_annot(rect, fill=bg_rgb)
                replaced_count += 1

            page.apply_redactions(
                images=fitz.PDF_REDACT_IMAGE_NONE,
                graphics=fitz.PDF_REDACT_LINE_ART_NONE,
                text=fitz.PDF_REDACT_TEXT_REMOVE,
            )
            if req.replace_text:
                for rect, fsize in insertions:
                    baseline = rect.y0 + rect.height * 0.82
                    page.insert_text(
                        fitz.Point(rect.x0, baseline),
                        req.replace_text,
                        fontname="helv",
                        fontsize=fsize,
                        color=fg_rgb,
                    )

        return doc.tobytes(garbage=2, deflate=True), replaced_count
    finally:
        doc.close()


# ============================================================================
# 4. CANVAS OVERLAYS: TEXT BOXES, MARKUP, SHAPES, STAMPS & SIGNATURES
# ============================================================================

def _decode_data_url_bytes(data_url: str) -> bytes:
    if "," in data_url and data_url.startswith("data:"):
        _, b64 = data_url.split(",", 1)
    else:
        b64 = data_url
    return base64.b64decode(b64)


def apply_canvas_overlays(pdf_bytes: bytes, req: ApplyCanvasOverlaysRequest) -> bytes:
    doc = fitz.open("pdf", pdf_bytes)
    try:
        for item in req.items:
            if item.page_index < 0 or item.page_index >= doc.page_count:
                continue
            page = doc[item.page_index]
            rect = norm_to_page_rect(page, item.nx, item.ny, item.nw, item.nh)
            stroke_rgb = hex_to_rgb(item.color_hex, (1.0, 0.31, 0.12))
            fill_rgb = hex_to_rgb(item.fill_hex, stroke_rgb) if item.fill_hex else None
            alpha = max(0.05, min(1.0, item.opacity))

            if item.kind == "text":
                if fill_rgb is not None:
                    page.draw_rect(
                        rect,
                        color=None,
                        fill=fill_rgb,
                        fill_opacity=alpha,
                        overlay=True,
                    )
                fontname = resolve_base14_font(item.font_family, item.bold, item.italic)
                # Use generous bottom bound so multiline text never clips unexpectedly
                expanded_rect = fitz.Rect(
                    rect.x0,
                    rect.y0,
                    max(rect.x1, rect.x0 + 40),
                    max(rect.y1, rect.y0 + item.font_size * 1.6),
                )
                written = page.insert_textbox(
                    expanded_rect,
                    item.text or "Text",
                    fontname=fontname,
                    fontsize=max(6.0, item.font_size),
                    color=stroke_rgb,
                    fill_opacity=alpha,
                    overlay=True,
                )
                if written < 0:
                    page.insert_text(
                        fitz.Point(rect.x0 + 2, rect.y0 + max(8.0, item.font_size)),
                        item.text or "Text",
                        fontname=fontname,
                        fontsize=max(6.0, item.font_size),
                        color=stroke_rgb,
                        fill_opacity=alpha,
                        overlay=True,
                    )

            elif item.kind == "highlight":
                hl_rgb = hex_to_rgb(item.color_hex, (0.98, 0.88, 0.15))
                annot = page.add_highlight_annot(rect)
                annot.set_colors(stroke=hl_rgb)
                annot.set_opacity(min(0.55, alpha))
                annot.update()

            elif item.kind == "underline":
                annot = page.add_underline_annot(rect)
                annot.set_colors(stroke=stroke_rgb)
                annot.set_opacity(alpha)
                annot.update()

            elif item.kind == "strikeout":
                annot = page.add_strikeout_annot(rect)
                annot.set_colors(stroke=stroke_rgb)
                annot.set_opacity(alpha)
                annot.update()

            elif item.kind == "rect":
                page.draw_rect(
                    rect,
                    color=stroke_rgb,
                    fill=fill_rgb,
                    width=max(0.5, item.stroke_width),
                    stroke_opacity=alpha,
                    fill_opacity=alpha * 0.35 if fill_rgb else 0.0,
                    overlay=True,
                )

            elif item.kind == "ellipse":
                page.draw_oval(
                    rect,
                    color=stroke_rgb,
                    fill=fill_rgb,
                    width=max(0.5, item.stroke_width),
                    stroke_opacity=alpha,
                    fill_opacity=alpha * 0.35 if fill_rgb else 0.0,
                    overlay=True,
                )

            elif item.kind == "stamp":
                # Precision vector stamp badge with border, label, and optional timestamp/sublabel
                label = (item.text or "APPROVED").upper()
                page.draw_rect(
                    rect,
                    color=stroke_rgb,
                    fill=stroke_rgb,
                    width=2.0,
                    stroke_opacity=alpha,
                    fill_opacity=alpha * 0.10,
                    radius=0.08,
                    overlay=True,
                )
                inner = fitz.Rect(rect.x0 + 3, rect.y0 + 3, rect.x1 - 3, rect.y1 - 3)
                if inner.width > 8 and inner.height > 8:
                    page.draw_rect(
                        inner,
                        color=stroke_rgb,
                        width=0.75,
                        stroke_opacity=alpha * 0.7,
                        overlay=True,
                    )
                main_fs = min(rect.height * (0.44 if item.sublabel else 0.56), max(8.0, rect.width / max(len(label) * 0.62, 1.0)))
                tw = fitz.get_text_length(label, fontname="hebo", fontsize=main_fs)
                tx = rect.x0 + max(4.0, (rect.width - tw) / 2.0)
                ty = rect.y0 + (rect.height * 0.54 if item.sublabel else rect.height * 0.66)
                page.insert_text(
                    fitz.Point(tx, ty),
                    label,
                    fontname="hebo",
                    fontsize=main_fs,
                    color=stroke_rgb,
                    fill_opacity=alpha,
                    overlay=True,
                )
                if item.sublabel:
                    sub_fs = max(6.5, main_fs * 0.45)
                    stw = fitz.get_text_length(item.sublabel, fontname="cour", fontsize=sub_fs)
                    stx = rect.x0 + max(4.0, (rect.width - stw) / 2.0)
                    sty = rect.y1 - max(5.0, rect.height * 0.16)
                    page.insert_text(
                        fitz.Point(stx, sty),
                        item.sublabel,
                        fontname="cour",
                        fontsize=sub_fs,
                        color=stroke_rgb,
                        fill_opacity=alpha * 0.9,
                        overlay=True,
                    )

            elif item.kind in ("image", "signature") and item.data_url:
                img_bytes = _decode_data_url_bytes(item.data_url)
                page.insert_image(
                    rect,
                    stream=img_bytes,
                    keep_proportion=True,
                    overlay=True,
                )

            elif item.kind == "ink" and len(item.points) >= 2:
                pr = page.rect
                pts = [
                    fitz.Point(
                        pr.x0 + max(0.0, min(1.0, float(pt[0]))) * pr.width,
                        pr.y0 + max(0.0, min(1.0, float(pt[1]))) * pr.height,
                    )
                    for pt in item.points
                    if isinstance(pt, (list, tuple)) and len(pt) >= 2
                ]
                if len(pts) >= 2:
                    page.draw_polyline(
                        pts,
                        color=stroke_rgb,
                        width=max(0.75, item.stroke_width),
                        stroke_opacity=alpha,
                        lineCap=1,
                        lineJoin=1,
                        overlay=True,
                    )

            elif item.kind == "qr":
                import segno

                qr_payload = (item.url or item.text or "https://example.com").strip()
                qr = segno.make(qr_payload, micro=False)
                svg_buf = io.BytesIO()
                qr.save(
                    svg_buf,
                    kind="svg",
                    scale=6,
                    border=2,
                    dark=item.color_hex or "#0A0A0A",
                    light="#FFFFFF",
                )
                svg_doc = fitz.open(stream=svg_buf.getvalue(), filetype="svg")
                try:
                    qr_pdf = fitz.open("pdf", svg_doc.convert_to_pdf())
                    try:
                        page.show_pdf_page(
                            rect,
                            qr_pdf,
                            0,
                            keep_proportion=True,
                            overlay=True,
                        )
                    finally:
                        qr_pdf.close()
                finally:
                    svg_doc.close()

                if qr_payload.startswith(("http://", "https://", "mailto:")):
                    page.insert_link(
                        {
                            "kind": fitz.LINK_URI,
                            "from": rect,
                            "uri": qr_payload,
                        }
                    )

            elif item.kind == "link":
                raw_uri = (item.url or item.text or "").strip()
                if raw_uri:
                    if not raw_uri.startswith(("http://", "https://", "mailto:", "tel:")):
                        raw_uri = f"https://{raw_uri}"
                    if item.text and item.text.strip() and item.text.strip() != raw_uri:
                        fontname = resolve_base14_font(item.font_family, item.bold, item.italic)
                        page.draw_rect(
                            rect,
                            color=stroke_rgb,
                            width=0.75,
                            stroke_opacity=alpha * 0.55,
                            overlay=True,
                        )
                        page.insert_textbox(
                            fitz.Rect(rect.x0 + 4, rect.y0 + 2, rect.x1 - 4, rect.y1 - 2),
                            item.text.strip(),
                            fontname=fontname,
                            fontsize=max(7.0, item.font_size),
                            color=stroke_rgb,
                            fill_opacity=alpha,
                            overlay=True,
                        )
                    else:
                        page.draw_line(
                            fitz.Point(rect.x0, rect.y1 - 1),
                            fitz.Point(rect.x1, rect.y1 - 1),
                            color=stroke_rgb,
                            width=1.0,
                            stroke_opacity=alpha * 0.65,
                            overlay=True,
                        )
                    page.insert_link(
                        {
                            "kind": fitz.LINK_URI,
                            "from": rect,
                            "uri": raw_uri,
                        }
                    )

        return doc.tobytes(garbage=2, deflate=True)
    finally:
        doc.close()


# ============================================================================
# 5. TRUE CONTENT-STREAM REDACTION, SECURITY & METADATA SANITIZER
# ============================================================================

def apply_redactions(pdf_bytes: bytes, req: ApplyRedactionsRequest) -> tuple[bytes, int]:
    doc = fitz.open("pdf", pdf_bytes)
    total_redacted = 0
    try:
        default_fill = hex_to_rgb(req.fill_hex, (0.0, 0.0, 0.0))
        default_text_rgb = hex_to_rgb(req.text_hex, (1.0, 1.0, 1.0))

        # 1. Explicit redaction boxes drawn on canvas
        pages_touched: set[int] = set()
        for box in req.boxes:
            if 0 <= box.page_index < doc.page_count:
                page = doc[box.page_index]
                rect = norm_to_page_rect(page, box.nx, box.ny, box.nw, box.nh)
                f_rgb = hex_to_rgb(box.fill_hex, default_fill)
                t_rgb = hex_to_rgb(box.text_hex, default_text_rgb)
                label = box.overlay_text if box.overlay_text else req.overlay_text
                page.add_redact_annot(
                    rect,
                    text=label or None,
                    fontname="cour",
                    fontsize=9,
                    fill=f_rgb,
                    text_color=t_rgb,
                )
                pages_touched.add(box.page_index)
                total_redacted += 1

        # 2. Exact search term redactions across all pages
        clean_terms = [t.strip() for t in req.search_terms if t and t.strip()]
        if clean_terms or req.regex_presets:
            for p_idx in range(doc.page_count):
                page = doc[p_idx]
                matched_Strings: set[str] = set(clean_terms)

                if req.regex_presets:
                    page_text = page.get_text("text")
                    for preset_key in req.regex_presets:
                        pat = REGEX_PATTERNS.get(preset_key)
                        if pat:
                            for m in pat.finditer(page_text):
                                token = m.group(0).strip()
                                if token:
                                    matched_Strings.add(token)

                for term in matched_Strings:
                    for rect in page.search_for(term):
                        page.add_redact_annot(
                            rect,
                            text=req.overlay_text or None,
                            fontname="cour",
                            fontsize=8,
                            fill=default_fill,
                            text_color=default_text_rgb,
                        )
                        pages_touched.add(p_idx)
                        total_redacted += 1

        for p_idx in sorted(pages_touched):
            doc[p_idx].apply_redactions(
                images=fitz.PDF_REDACT_IMAGE_PIXELS,
                graphics=fitz.PDF_REDACT_LINE_ART_REMOVE_IF_TOUCHED,
                text=fitz.PDF_REDACT_TEXT_REMOVE,
            )

        return doc.tobytes(garbage=4, deflate=True, clean=True), total_redacted
    finally:
        doc.close()


def update_metadata(pdf_bytes: bytes, req: UpdateMetadataRequest) -> bytes:
    doc = fitz.open("pdf", pdf_bytes)
    try:
        doc.set_metadata(
            {
                "title": req.title,
                "author": req.author,
                "subject": req.subject,
                "keywords": req.keywords,
                "creator": req.creator,
                "producer": req.producer,
            }
        )
        return doc.tobytes(garbage=2, deflate=True)
    finally:
        doc.close()


def sanitize_document(pdf_bytes: bytes, req: SanitizeRequest) -> bytes:
    doc = fitz.open("pdf", pdf_bytes)
    try:
        doc.scrub(
            attached_files=req.attached_files,
            clean_pages=True,
            embedded_files=req.embedded_files,
            hidden_text=req.hidden_text,
            javascript=req.javascript,
            metadata=req.metadata,
            redactions=True,
            remove_links=req.remove_links,
            reset_fields=False,
            reset_responses=False,
            thumbnails=req.thumbnails,
            xml_metadata=req.xml_metadata,
        )
        if req.metadata:
            doc.set_metadata({})
        return doc.tobytes(garbage=4, deflate=True, clean=True)
    finally:
        doc.close()


def encrypt_pdf_for_export(pdf_bytes: bytes, req: EncryptExportRequest) -> bytes:
    if not req.user_password and not req.owner_password:
        raise ValueError("Provide at least a User Password or an Owner Password to encrypt the PDF.")
    doc = fitz.open("pdf", pdf_bytes)
    try:
        owner_pw = req.owner_password or req.user_password
        perms = int(getattr(fitz, "PDF_PERM_ACCESSIBILITY", 512))
        if req.allow_print:
            perms |= int(fitz.PDF_PERM_PRINT) | int(fitz.PDF_PERM_PRINT_HQ)
        if req.allow_copy:
            perms |= int(fitz.PDF_PERM_COPY)
        if req.allow_annotate:
            perms |= int(fitz.PDF_PERM_ANNOTATE)
        if req.allow_form_fill:
            perms |= int(fitz.PDF_PERM_FORM)
        if req.allow_modify:
            perms |= int(fitz.PDF_PERM_MODIFY) | int(fitz.PDF_PERM_ASSEMBLE)

        return doc.tobytes(
            garbage=3,
            deflate=True,
            encryption=fitz.PDF_ENCRYPT_AES_256,
            user_pw=req.user_password,
            owner_pw=owner_pw,
            permissions=perms,
        )
    finally:
        doc.close()


# ============================================================================
# 6. WATERMARKS, BATES / PAGE NUMBERING, COMPRESSION & CONVERSIONS
# ============================================================================

def apply_watermark(pdf_bytes: bytes, req: WatermarkRequest) -> bytes:
    doc = fitz.open("pdf", pdf_bytes)
    try:
        rgb = hex_to_rgb(req.color_hex, (0.39, 0.45, 0.55))
        alpha = max(0.04, min(1.0, req.opacity))
        targets = (
            [i for i in req.page_indices if 0 <= i < doc.page_count]
            if req.page_indices is not None
            else list(range(doc.page_count))
        )

        for idx in targets:
            page = doc[idx]
            pr = page.rect
            fs = max(10.0, req.font_size)
            tw = fitz.get_text_length(req.text, fontname="hebo", fontsize=fs)

            if req.mode == "tiled":
                step_x = max(tw + 90.0, 220.0)
                step_y = max(fs * 3.4, 160.0)
                y = pr.y0 + 60.0
                row = 0
                while y < pr.y1 + 60.0:
                    x = pr.x0 + (40.0 if row % 2 == 0 else -40.0)
                    while x < pr.x1 + 80.0:
                        pivot = fitz.Point(x + tw / 2.0, y)
                        page.insert_text(
                            fitz.Point(x, y),
                            req.text,
                            fontname="hebo",
                            fontsize=fs * 0.72,
                            color=rgb,
                            fill_opacity=alpha,
                            morph=(pivot, fitz.Matrix(req.rotation)),
                            overlay=req.overlay,
                        )
                        x += step_x
                    y += step_y
                    row += 1
            elif req.mode in ("header", "footer"):
                cx = pr.x0 + (pr.width - tw) / 2.0
                cy = (pr.y0 + 34.0 + fs * 0.4) if req.mode == "header" else (pr.y1 - 26.0)
                page.insert_text(
                    fitz.Point(cx, cy),
                    req.text,
                    fontname="hebo",
                    fontsize=fs,
                    color=rgb,
                    fill_opacity=alpha,
                    overlay=req.overlay,
                )
            else:
                cx = pr.x0 + pr.width / 2.0
                cy = pr.y0 + pr.height / 2.0
                start_pt = fitz.Point(cx - tw / 2.0, cy + fs * 0.32)
                pivot = fitz.Point(cx, cy)
                page.insert_text(
                    start_pt,
                    req.text,
                    fontname="hebo",
                    fontsize=fs,
                    color=rgb,
                    fill_opacity=alpha,
                    morph=(pivot, fitz.Matrix(req.rotation)),
                    overlay=req.overlay,
                )

        return doc.tobytes(garbage=2, deflate=True)
    finally:
        doc.close()


def apply_page_numbers(pdf_bytes: bytes, req: PageNumbersRequest) -> bytes:
    doc = fitz.open("pdf", pdf_bytes)
    try:
        total = doc.page_count
        rgb = hex_to_rgb(req.color_hex, (0.20, 0.25, 0.33))
        fs = max(6.0, req.font_size)
        margin = max(12.0, req.margin_pt)

        for idx in range(total):
            if req.skip_first_page and idx == 0:
                continue
            page = doc[idx]
            pr = page.rect
            num = req.start_number + idx
            try:
                label = req.format_template.format(n=num, total=total, index=idx + 1)
            except Exception:
                label = f"Page {num} of {total}"

            tw = fitz.get_text_length(label, fontname="cour", fontsize=fs)
            v_part, h_part = req.position.split("-")
            y = (pr.y0 + margin + fs) if v_part == "top" else (pr.y1 - margin)
            if h_part == "left":
                x = pr.x0 + margin
            elif h_part == "center":
                x = pr.x0 + (pr.width - tw) / 2.0
            else:
                x = pr.x1 - margin - tw

            page.insert_text(
                fitz.Point(x, y),
                label,
                fontname="cour",
                fontsize=fs,
                color=rgb,
                overlay=True,
            )

        return doc.tobytes(garbage=2, deflate=True)
    finally:
        doc.close()


def compress_pdf(pdf_bytes: bytes, req: CompressRequest) -> bytes:
    doc = fitz.open("pdf", pdf_bytes)
    try:
        if req.subset_fonts and hasattr(doc, "subset_fonts"):
            try:
                doc.subset_fonts()
            except Exception:
                pass
        if (req.downsample_images or req.grayscale) and hasattr(doc, "rewrite_images"):
            dpi_target = req.max_image_dpi if req.downsample_images else 300
            dpi_thresh = (req.max_image_dpi + 15) if req.downsample_images else 350
            doc.rewrite_images(
                dpi_threshold=dpi_thresh,
                dpi_target=dpi_target,
                quality=req.jpeg_quality,
                set_to_gray=req.grayscale,
            )
        compressed = doc.tobytes(
            garbage=req.garbage_level,
            deflate=req.deflate,
            deflate_images=req.deflate,
            deflate_fonts=req.deflate,
            clean=req.clean_streams,
        )
        if not req.grayscale and len(compressed) > len(pdf_bytes):
            return pdf_bytes
        return compressed
    finally:
        doc.close()


def _process_scan_image(
    im: Image.Image,
    manual_rotate_deg: int = 0,
    orientation: str = "uniform_portrait",
    enhance_mode: str = "none",
) -> Image.Image:
    # 1. Respect smartphone / scanner EXIF orientation metadata automatically
    im = ImageOps.exif_transpose(im) or im

    # 2. Composite transparency onto crisp white paper
    if im.mode in ("RGBA", "LA", "P"):
        bg = Image.new("RGB", im.size, (255, 255, 255))
        rgba = im.convert("RGBA")
        bg.paste(rgba, mask=rgba.split()[3])
        im_out: Image.Image = bg
    else:
        im_out = im.convert("RGB")

    # 3. Apply explicit clockwise per-image rotation if requested (90, 180, 270)
    rot_cw = manual_rotate_deg % 360
    if rot_cw:
        im_out = im_out.rotate(-rot_cw, expand=True)

    # 4. Uniform orientation straightening so rotated scans align into one consistent format
    if orientation == "uniform_portrait" and im_out.width > im_out.height:
        im_out = im_out.rotate(90, expand=True)
    elif orientation == "uniform_landscape" and im_out.height > im_out.width:
        im_out = im_out.rotate(90, expand=True)

    # 5. Document & scan image enhancement filters
    if enhance_mode == "magic_scan":
        im_out = ImageOps.autocontrast(im_out, cutoff=1)
        im_out = ImageEnhance.Brightness(im_out).enhance(1.05)
        im_out = ImageEnhance.Contrast(im_out).enhance(1.28)
        im_out = im_out.filter(ImageFilter.UnsharpMask(radius=1.2, percent=135, threshold=3))
    elif enhance_mode == "crisp_bw":
        gray = ImageOps.grayscale(im_out)
        gray = ImageOps.autocontrast(gray, cutoff=2)
        gray = ImageEnhance.Contrast(gray).enhance(1.65)
        im_out = gray.filter(ImageFilter.UnsharpMask(radius=1.1, percent=150, threshold=3))
    elif enhance_mode == "vivid":
        im_out = ImageOps.autocontrast(im_out, cutoff=0.5)
        im_out = ImageEnhance.Color(im_out).enhance(1.20)
        im_out = ImageEnhance.Contrast(im_out).enhance(1.14)
        im_out = ImageEnhance.Sharpness(im_out).enhance(1.28)

    return im_out


def images_to_pdf(
    images: list[tuple[str, bytes]],
    page_size: str = "fit",
    margin_pt: float = 24.0,
    orientation: str = "uniform_portrait",
    enhance_mode: str = "none",
    rotations: Optional[list[int]] = None,
) -> bytes:
    if not images:
        raise ValueError("Upload at least one image to create a PDF.")
    out = fitz.open()
    try:
        for idx, (_fname, raw_img) in enumerate(images):
            manual_rot = rotations[idx] if rotations and idx < len(rotations) else 0
            with Image.open(io.BytesIO(raw_img)) as im:
                processed = _process_scan_image(
                    im,
                    manual_rotate_deg=manual_rot,
                    orientation=orientation,
                    enhance_mode=enhance_mode,
                )
                img_w, img_h = processed.size
                img_buf = io.BytesIO()
                processed.save(img_buf, format="JPEG", quality=90, optimize=True)
                jpeg_bytes = img_buf.getvalue()

            if page_size == "a4":
                if orientation == "uniform_portrait":
                    pw, ph = 595.28, 841.89
                elif orientation == "uniform_landscape":
                    pw, ph = 841.89, 595.28
                else:
                    pw, ph = (595.28, 841.89) if img_h >= img_w else (841.89, 595.28)
            elif page_size == "letter":
                if orientation == "uniform_portrait":
                    pw, ph = 612.0, 792.0
                elif orientation == "uniform_landscape":
                    pw, ph = 792.0, 612.0
                else:
                    pw, ph = (612.0, 792.0) if img_h >= img_w else (792.0, 612.0)
            else:
                scale = min(1.0, 1200.0 / max(img_w, img_h, 1))
                pw = max(144.0, img_w * scale + margin_pt * 2)
                ph = max(144.0, img_h * scale + margin_pt * 2)

            page = out.new_page(width=pw, height=ph)
            avail_w = max(36.0, pw - margin_pt * 2)
            avail_h = max(36.0, ph - margin_pt * 2)
            ratio = min(avail_w / max(img_w, 1), avail_h / max(img_h, 1))
            draw_w = img_w * ratio
            draw_h = img_h * ratio
            x0 = (pw - draw_w) / 2.0
            y0 = (ph - draw_h) / 2.0
            page.insert_image(fitz.Rect(x0, y0, x0 + draw_w, y0 + draw_h), stream=jpeg_bytes)

        return out.tobytes(garbage=3, deflate=True)
    finally:
        out.close()


def enhance_pdf_scans(pdf_bytes: bytes, req: EnhanceScansRequest) -> bytes:
    """Uniformly straightens page orientations and optionally enhances scanned page contrast/sharpness."""
    src = fitz.open("pdf", pdf_bytes)
    try:
        targets = (
            set(i for i in req.page_indices if 0 <= i < src.page_count)
            if req.page_indices is not None
            else set(range(src.page_count))
        )

        # Pure lossless orientation normalization when no pixel enhancement is requested
        if req.enhance_mode == "none":
            for idx in targets:
                p = src[idx]
                pr = p.rect
                if req.orientation == "uniform_portrait" and pr.width > pr.height:
                    p.set_rotation((p.rotation + 90) % 360)
                elif req.orientation == "uniform_landscape" and pr.height > pr.width:
                    p.set_rotation((p.rotation + 90) % 360)
            return src.tobytes(garbage=2, deflate=True)

        # Raster scan enhancement + uniform straightening
        out = fitz.open()
        try:
            clamped_dpi = max(96, min(300, req.dpi))
            for idx in range(src.page_count):
                if idx not in targets:
                    out.insert_pdf(src, from_page=idx, to_page=idx)
                    continue
                page = src[idx]
                pix = page.get_pixmap(dpi=clamped_dpi, alpha=False)
                with Image.open(io.BytesIO(pix.tobytes("png"))) as im:
                    processed = _process_scan_image(
                        im,
                        manual_rotate_deg=0,
                        orientation=req.orientation,
                        enhance_mode=req.enhance_mode,
                    )
                    img_w, img_h = processed.size
                    img_buf = io.BytesIO()
                    processed.save(img_buf, format="JPEG", quality=88, optimize=True)
                    jpeg_bytes = img_buf.getvalue()

                orig_w, orig_h = page.rect.width, page.rect.height
                if req.orientation == "uniform_portrait" and orig_w > orig_h:
                    pw, ph = orig_h, orig_w
                elif req.orientation == "uniform_landscape" and orig_h > orig_w:
                    pw, ph = orig_h, orig_w
                else:
                    pw, ph = orig_w, orig_h

                new_p = out.new_page(width=pw, height=ph)
                new_p.insert_image(fitz.Rect(0, 0, pw, ph), stream=jpeg_bytes)

            return out.tobytes(garbage=3, deflate=True)
        finally:
            out.close()
    finally:
        src.close()


def render_single_page_image(
    pdf_bytes: bytes,
    page_index: int,
    fmt: str = "png",
    dpi: int = 150,
) -> tuple[bytes, str]:
    ext = "jpg" if fmt.lower() in ("jpg", "jpeg") else "png"
    clamped_dpi = max(72, min(300, dpi))
    doc = fitz.open("pdf", pdf_bytes)
    try:
        if page_index < 0 or page_index >= doc.page_count:
            raise ValueError("Page index out of bounds.")
        pix = doc[page_index].get_pixmap(dpi=clamped_dpi, alpha=False)
        img_bytes = pix.tobytes("jpeg" if ext == "jpg" else "png")
        media = "image/jpeg" if ext == "jpg" else "image/png"
        return img_bytes, media
    finally:
        doc.close()


def export_pages_to_images_zip(
    pdf_bytes: bytes,
    base_filename: str,
    fmt: str = "png",
    dpi: int = 150,
    ranges: str = "",
) -> bytes:
    stem = re.sub(r"\.pdf$", "", base_filename, flags=re.IGNORECASE) or "document"
    ext = "jpg" if fmt.lower() in ("jpg", "jpeg") else "png"
    clamped_dpi = max(72, min(300, dpi))
    doc = fitz.open("pdf", pdf_bytes)
    try:
        indices = parse_page_ranges(ranges, doc.page_count) if ranges.strip() else list(range(doc.page_count))
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for idx in indices:
                pix = doc[idx].get_pixmap(dpi=clamped_dpi, alpha=False)
                img_bytes = pix.tobytes("jpeg" if ext == "jpg" else "png")
                zf.writestr(f"{stem}_page_{idx + 1:03d}.{ext}", img_bytes)
        return buf.getvalue()
    finally:
        doc.close()


def extract_embedded_images_zip(pdf_bytes: bytes, base_filename: str) -> tuple[bytes, int]:
    stem = re.sub(r"\.pdf$", "", base_filename, flags=re.IGNORECASE) or "document"
    doc = fitz.open("pdf", pdf_bytes)
    seen_xrefs: set[int] = set()
    extracted = 0
    try:
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for p_idx in range(doc.page_count):
                for img_info in doc[p_idx].get_images(full=True):
                    xref = int(img_info[0])
                    if xref in seen_xrefs:
                        continue
                    seen_xrefs.add(xref)
                    extracted_dict = doc.extract_image(xref)
                    if not extracted_dict or "image" not in extracted_dict:
                        continue
                    ext = extracted_dict.get("ext", "png")
                    extracted += 1
                    zf.writestr(
                        f"{stem}_img_{extracted:03d}_p{p_idx + 1}.{ext}",
                        extracted_dict["image"],
                    )
        return buf.getvalue(), extracted
    finally:
        doc.close()


def extract_markdown_and_text(pdf_bytes: bytes) -> dict[str, Union[str, int]]:
    doc = fitz.open("pdf", pdf_bytes)
    try:
        plain_pages = [doc[i].get_text("text") for i in range(doc.page_count)]
        plain_text = "\n\n--- Page Break ---\n\n".join(plain_pages)
        if pymupdf4llm is not None:
            try:
                md_text = pymupdf4llm.to_markdown(doc)
            except Exception:
                md_text = "\n\n".join(
                    f"## Page {i + 1}\n\n{txt.strip()}" for i, txt in enumerate(plain_pages)
                )
        else:
            md_text = "\n\n".join(
                f"## Page {i + 1}\n\n{txt.strip()}" for i, txt in enumerate(plain_pages)
            )
        words = len(plain_text.split())
        return {
            "markdown": md_text,
            "plain_text": plain_text,
            "word_count": words,
            "char_count": len(plain_text),
            "page_count": doc.page_count,
        }
    finally:
        doc.close()
