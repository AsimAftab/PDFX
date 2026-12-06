from __future__ import annotations

import csv
import difflib
import io
import json
import re
import zipfile
from datetime import datetime, timezone
from typing import Optional, Union

import pymupdf as fitz
import segno
from PIL import Image, ImageChops, ImageEnhance, ImageOps

from app.models import (
    DeSpreadRequest,
    ExtractedTableItem,
    FieldValueUpdate,
    HeaderFooterZoneRequest,
    ImportFormDataRequest,
    NormalizePageSizeRequest,
    NUpRequest,
    PdfDiffPageSummary,
    ReaderThemeRequest,
    TocEntry,
    UpdateFormFieldsRequest,
    UpdateTocRequest,
)
from app.services.pdf_engine import (
    _map_widget_type,
    _normalize_widget_value,
    decode_pdf_bytes,
    hex_to_rgb,
    parse_page_ranges,
    update_form_fields,
)


PAPER_DIMENSIONS_PT: dict[str, tuple[float, float]] = {
    "a4": (595.28, 841.89),
    "letter": (612.0, 792.0),
}


# ============================================================================
# 1. SMART TABLE EXTRACTOR (PDF -> CSV / MARKDOWN / ZIP)
# ============================================================================

def _rows_to_csv(rows: list[list[str]]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    for row in rows:
        writer.writerow(row)
    return buf.getvalue()


def _rows_to_markdown(rows: list[list[str]]) -> str:
    if not rows:
        return ""
    col_count = max(len(r) for r in rows)
    padded = [r + [""] * (col_count - len(r)) for r in rows]
    clean = [[cell.replace("\n", " ").replace("|", "\\|").strip() for cell in r] for r in padded]
    header = "| " + " | ".join(clean[0]) + " |"
    divider = "| " + " | ".join(["---"] * col_count) + " |"
    body = ["| " + " | ".join(r) + " |" for r in clean[1:]]
    return "\n".join([header, divider, *body])


def extract_tables_from_pdf(
    pdf_bytes: bytes,
    ranges: str = "",
) -> list[ExtractedTableItem]:
    doc = fitz.open("pdf", pdf_bytes)
    results: list[ExtractedTableItem] = []
    try:
        page_indices = (
            parse_page_ranges(ranges, doc.page_count)
            if ranges.strip()
            else list(range(doc.page_count))
        )
        seq = 0
        for p_idx in page_indices:
            page = doc[p_idx]
            if not hasattr(page, "find_tables"):
                continue
            finder = page.find_tables(strategy="lines")
            tables = getattr(finder, "tables", []) or []
            if not tables:
                try:
                    finder = page.find_tables(
                        strategy="text",
                        min_words_vertical=3,
                        min_words_horizontal=2,
                    )
                    tables = getattr(finder, "tables", []) or []
                except Exception:
                    tables = []
            for tbl in tables:
                raw_rows = tbl.extract() or []
                cleaned_rows: list[list[str]] = []
                for r in raw_rows:
                    if not r:
                        continue
                    row_cells = [str(c).strip() if c is not None else "" for c in r]
                    if any(row_cells):
                        cleaned_rows.append(row_cells)
                if len(cleaned_rows) < 2:
                    continue
                col_count = max(len(r) for r in cleaned_rows)
                if col_count < 2:
                    continue
                seq += 1
                results.append(
                    ExtractedTableItem(
                        table_index=seq,
                        page_number=p_idx + 1,
                        row_count=len(cleaned_rows),
                        col_count=col_count,
                        rows=cleaned_rows,
                        csv=_rows_to_csv(cleaned_rows),
                        markdown=_rows_to_markdown(cleaned_rows),
                    )
                )
        return results
    finally:
        doc.close()


def export_tables_csv_zip(
    pdf_bytes: bytes,
    base_filename: str,
    ranges: str = "",
) -> tuple[bytes, int]:
    stem = re.sub(r"\.pdf$", "", base_filename, flags=re.IGNORECASE) or "document"
    tables = extract_tables_from_pdf(pdf_bytes, ranges=ranges)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for t in tables:
            zf.writestr(
                f"{stem}_table_{t.table_index:02d}_page_{t.page_number:03d}.csv",
                t.csv.encode("utf-8-sig"),
            )
    return buf.getvalue(), len(tables)


# ============================================================================
# 2. PDF COMPARE (VISUAL + TEXT DIFF ENGINE)
# ============================================================================

def compare_pdfs(
    base_bytes: bytes,
    revised_bytes: bytes,
    dpi: int = 120,
) -> tuple[bytes, list[PdfDiffPageSummary], float]:
    """Generates an annotated Visual Diff PDF and per-page text/pixel diff telemetry."""
    clean_a, _ = decode_pdf_bytes(base_bytes)
    clean_b, _ = decode_pdf_bytes(revised_bytes)
    doc_a = fitz.open("pdf", clean_a)
    doc_b = fitz.open("pdf", clean_b)
    diff_doc = fitz.open()

    try:
        max_pages = max(doc_a.page_count, doc_b.page_count)
        summaries: list[PdfDiffPageSummary] = []
        similarity_scores: list[float] = []
        clamped_dpi = max(72, min(180, dpi))

        for idx in range(max_pages):
            has_a = idx < doc_a.page_count
            has_b = idx < doc_b.page_count

            lines_a = (
                [ln.strip() for ln in doc_a[idx].get_text("text").splitlines() if ln.strip()]
                if has_a
                else []
            )
            lines_b = (
                [ln.strip() for ln in doc_b[idx].get_text("text").splitlines() if ln.strip()]
                if has_b
                else []
            )

            matcher = difflib.SequenceMatcher(None, lines_a, lines_b)
            ratio = matcher.ratio()
            similarity_scores.append(ratio)

            added: list[str] = []
            removed: list[str] = []
            for tag, i1, i2, j1, j2 in matcher.get_opcodes():
                if tag in ("replace", "delete"):
                    removed.extend(lines_a[i1:i2][:12])
                if tag in ("replace", "insert"):
                    added.extend(lines_b[j1:j2][:12])

            # Render visual comparison sheet
            if has_a and has_b:
                pix_a = doc_a[idx].get_pixmap(dpi=clamped_dpi, alpha=False)
                pix_b = doc_b[idx].get_pixmap(dpi=clamped_dpi, alpha=False)
                im_a = Image.open(io.BytesIO(pix_a.tobytes("png"))).convert("RGB")
                im_b = Image.open(io.BytesIO(pix_b.tobytes("png"))).convert("RGB")

                w = max(im_a.width, im_b.width)
                h = max(im_a.height, im_b.height)
                if im_a.size != (w, h):
                    ca = Image.new("RGB", (w, h), (255, 255, 255))
                    ca.paste(im_a, (0, 0))
                    im_a = ca
                if im_b.size != (w, h):
                    cb = Image.new("RGB", (w, h), (255, 255, 255))
                    cb.paste(im_b, (0, 0))
                    im_b = cb

                diff_im = ImageChops.difference(im_a, im_b).convert("L")
                # Threshold minor antialiasing noise (< 22)
                mask = diff_im.point(lambda px: 255 if px > 22 else 0)
                hist = mask.histogram()
                changed_px = hist[255] if len(hist) > 255 else 0
                total_px = max(1, w * h)
                pixel_diff_pct = round((changed_px / total_px) * 100.0, 2)

                # Create clean visual composite: softened revised page + high-contrast dark callout tint on changed pixels
                base_vis = ImageEnhance.Contrast(im_b).enhance(0.92).convert("RGBA")
                highlight_overlay = Image.new("RGBA", (w, h), (15, 15, 15, 90))
                composite = Image.composite(highlight_overlay, base_vis, mask).convert("RGB")

                out_buf = io.BytesIO()
                composite.save(out_buf, format="JPEG", quality=88)

                ref_rect = doc_b[idx].rect
                out_page = diff_doc.new_page(width=ref_rect.width, height=ref_rect.height)
                out_page.insert_image(out_page.rect, stream=out_buf.getvalue())

                bbox = mask.getbbox()
                if bbox:
                    bx0 = (bbox[0] / w) * ref_rect.width
                    by0 = (bbox[1] / h) * ref_rect.height
                    bx1 = (bbox[2] / w) * ref_rect.width
                    by1 = (bbox[3] / h) * ref_rect.height
                    out_page.draw_rect(
                        fitz.Rect(max(2, bx0 - 4), max(2, by0 - 4), min(ref_rect.width - 2, bx1 + 4), min(ref_rect.height - 2, by1 + 4)),
                        color=(0.08, 0.08, 0.08),
                        width=1.5,
                        dashes="[4 3] 0",
                    )

                is_changed = pixel_diff_pct > 0.05 or bool(added or removed)
            elif has_b:
                out_page = diff_doc.new_page(width=doc_b[idx].rect.width, height=doc_b[idx].rect.height)
                out_page.show_pdf_page(out_page.rect, doc_b, idx)
                out_page.draw_rect(out_page.rect, color=(0.1, 0.1, 0.1), width=4)
                pixel_diff_pct = 100.0
                is_changed = True
            else:
                out_page = diff_doc.new_page(width=doc_a[idx].rect.width, height=doc_a[idx].rect.height)
                out_page.show_pdf_page(out_page.rect, doc_a, idx)
                out_page.draw_line(
                    fitz.Point(0, 0),
                    fitz.Point(out_page.rect.width, out_page.rect.height),
                    color=(0.15, 0.15, 0.15),
                    width=3,
                )
                pixel_diff_pct = 100.0
                is_changed = True

            # Stamp clean monochrome header banner on diff page
            status_tag = f"P.{idx + 1} // CHANGED ({pixel_diff_pct}%)" if is_changed else f"P.{idx + 1} // IDENTICAL"
            out_page.draw_rect(fitz.Rect(8, 6, 225, 22), color=None, fill=(0.06, 0.06, 0.06), fill_opacity=0.86)
            out_page.insert_text(fitz.Point(14, 17), status_tag, fontname="cour", fontsize=8, color=(1, 1, 1))

            summaries.append(
                PdfDiffPageSummary(
                    page_number=idx + 1,
                    changed=is_changed,
                    pixel_diff_pct=pixel_diff_pct,
                    added_lines=added[:8],
                    removed_lines=removed[:8],
                )
            )

        avg_sim = round((sum(similarity_scores) / max(len(similarity_scores), 1)) * 100.0, 1)
        return diff_doc.tobytes(garbage=3, deflate=True), summaries, avg_sim
    finally:
        diff_doc.close()
        doc_b.close()
        doc_a.close()


# ============================================================================
# 3. N-UP SHEET IMPOSITION (2-UP, 4-UP, 6-UP VECTOR HANDOUTS)
# ============================================================================

def impose_nup_pdf(pdf_bytes: bytes, req: NUpRequest) -> bytes:
    src = fitz.open("pdf", pdf_bytes)
    out = fitz.open()
    try:
        base_w, base_h = PAPER_DIMENSIONS_PT.get(req.paper_size, PAPER_DIMENSIONS_PT["a4"])
        if req.orientation == "landscape":
            sheet_w, sheet_h = max(base_w, base_h), min(base_w, base_h)
        else:
            sheet_w, sheet_h = min(base_w, base_h), max(base_w, base_h)

        if req.pages_per_sheet == 2:
            cols, rows = (2, 1) if sheet_w >= sheet_h else (1, 2)
        elif req.pages_per_sheet == 4:
            cols, rows = 2, 2
        else:
            cols, rows = (3, 2) if sheet_w >= sheet_h else (2, 3)

        margin = req.margin_pt
        gap = max(8.0, margin * 0.6)
        usable_w = max(72.0, sheet_w - margin * 2 - gap * (cols - 1))
        usable_h = max(72.0, sheet_h - margin * 2 - gap * (rows - 1))
        cell_w = usable_w / cols
        cell_h = usable_h / rows

        total = src.page_count
        per_sheet = cols * rows
        for start in range(0, total, per_sheet):
            sheet = out.new_page(width=sheet_w, height=sheet_h)
            for slot in range(per_sheet):
                p_idx = start + slot
                if p_idx >= total:
                    break
                r_idx = slot // cols
                c_idx = slot % cols
                x0 = margin + c_idx * (cell_w + gap)
                y0 = margin + r_idx * (cell_h + gap)
                cell_rect = fitz.Rect(x0, y0, x0 + cell_w, y0 + cell_h)
                sheet.show_pdf_page(cell_rect, src, p_idx, keep_proportion=True)
                if req.draw_border:
                    sheet.draw_rect(cell_rect, color=(0.78, 0.78, 0.78), width=0.6)

        return out.tobytes(garbage=3, deflate=True)
    finally:
        out.close()
        src.close()


# ============================================================================
# 4. PAGE SIZE NORMALIZER (STANDARDIZE MIXED PAGES TO A4 / LETTER)
# ============================================================================

def normalize_page_sizes(pdf_bytes: bytes, req: NormalizePageSizeRequest) -> bytes:
    src = fitz.open("pdf", pdf_bytes)
    out = fitz.open()
    try:
        base_w, base_h = PAPER_DIMENSIONS_PT.get(req.target_size, PAPER_DIMENSIONS_PT["a4"])
        for idx in range(src.page_count):
            sp = src[idx]
            sr = sp.rect
            if req.orientation == "portrait":
                pw, ph = min(base_w, base_h), max(base_w, base_h)
            elif req.orientation == "landscape":
                pw, ph = max(base_w, base_h), min(base_w, base_h)
            else:
                pw, ph = (
                    (min(base_w, base_h), max(base_w, base_h))
                    if sr.height >= sr.width
                    else (max(base_w, base_h), min(base_w, base_h))
                )
            new_p = out.new_page(width=pw, height=ph)
            m = req.margin_pt
            target_rect = fitz.Rect(m, m, max(m + 36.0, pw - m), max(m + 36.0, ph - m))
            new_p.show_pdf_page(target_rect, src, idx, keep_proportion=True)

        return out.tobytes(garbage=3, deflate=True)
    finally:
        out.close()
        src.close()


# ============================================================================
# 5. 2-PAGE BOOK & SPREAD SPLITTER (DE-SPREAD SCANS)
# ============================================================================

def despread_book_scans(pdf_bytes: bytes, req: DeSpreadRequest) -> bytes:
    src = fitz.open("pdf", pdf_bytes)
    out = fitz.open()
    try:
        targets = (
            set(i for i in req.page_indices if 0 <= i < src.page_count)
            if req.page_indices is not None
            else set(range(src.page_count))
        )
        ratio = max(0.25, min(0.75, req.split_ratio))

        for idx in range(src.page_count):
            sp = src[idx]
            sr = sp.rect
            should_split = idx in targets
            if should_split and req.only_wide_pages:
                if req.axis == "vertical" and sr.width <= sr.height * 1.15:
                    should_split = False
                elif req.axis == "horizontal" and sr.height <= sr.width * 1.15:
                    should_split = False

            if not should_split:
                out.insert_pdf(src, from_page=idx, to_page=idx)
                continue

            if req.axis == "vertical":
                mid_x = sr.x0 + sr.width * ratio
                left_clip = fitz.Rect(sr.x0, sr.y0, mid_x, sr.y1)
                right_clip = fitz.Rect(mid_x, sr.y0, sr.x1, sr.y1)
                clips = [right_clip, left_clip] if req.reading_order == "rtl" else [left_clip, right_clip]
            else:
                mid_y = sr.y0 + sr.height * ratio
                top_clip = fitz.Rect(sr.x0, sr.y0, sr.x1, mid_y)
                bot_clip = fitz.Rect(sr.x0, mid_y, sr.x1, sr.y1)
                clips = [top_clip, bot_clip]

            for clip in clips:
                half_page = out.new_page(width=clip.width, height=clip.height)
                half_page.show_pdf_page(half_page.rect, src, idx, clip=clip)

        return out.tobytes(garbage=3, deflate=True)
    finally:
        out.close()
        src.close()


# ============================================================================
# 6. VECTOR QR PREVIEW GENERATOR
# ============================================================================

def generate_qr_svg_data_url(
    payload: str,
    dark_hex: str = "#0A0A0A",
    light_hex: str = "#FFFFFF",
) -> str:
    import base64

    text = (payload or "https://example.com").strip()
    qr = segno.make(text, micro=False)
    buf = io.BytesIO()
    qr.save(buf, kind="svg", scale=6, border=2, dark=dark_hex, light=light_hex)
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/svg+xml;base64,{b64}"


# ============================================================================
# 7. INTERACTIVE BOOKMARK / TOC EDITOR & SPLIT-BY-BOOKMARKS
# ============================================================================

def update_document_toc(pdf_bytes: bytes, req: UpdateTocRequest) -> bytes:
    doc = fitz.open("pdf", pdf_bytes)
    try:
        sanitized: list[list[Union[int, str]]] = []
        prev_level = 0
        for entry in req.entries:
            title = entry.title.strip()
            if not title:
                continue
            pno = max(1, min(doc.page_count, int(entry.page_number)))
            lvl = max(1, int(entry.level))
            # PDF outline hierarchy rule: first item must be level 1, and each step can increase by at most +1
            if not sanitized:
                lvl = 1
            elif lvl > prev_level + 1:
                lvl = prev_level + 1
            prev_level = lvl
            sanitized.append([lvl, title, pno])

        doc.set_toc(sanitized)
        return doc.tobytes(garbage=2, deflate=True)
    finally:
        doc.close()


def split_pdf_by_bookmarks_zip(
    pdf_bytes: bytes,
    base_filename: str,
    max_level: int = 1,
) -> tuple[bytes, int]:
    src = fitz.open("pdf", pdf_bytes)
    try:
        toc = src.get_toc(simple=True) or []
        chapters = [item for item in toc if len(item) >= 3 and int(item[0]) <= max_level]
        if not chapters:
            raise ValueError("Document has no bookmarks at the selected level to split by.")

        buf = io.BytesIO()
        written = 0
        with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for idx, item in enumerate(chapters):
                title = str(item[1]).strip() or f"Section_{idx + 1}"
                start_p = max(0, min(src.page_count - 1, int(item[2]) - 1))
                if idx + 1 < len(chapters):
                    next_start = max(start_p, min(src.page_count, int(chapters[idx + 1][2]) - 1))
                    end_p = max(start_p, next_start - 1)
                else:
                    end_p = src.page_count - 1

                safe_title = re.sub(r"[^A-Za-z0-9_-]+", "_", title).strip("_")[:48] or f"Chapter_{idx + 1}"
                part = fitz.open()
                try:
                    part.insert_pdf(src, from_page=start_p, to_page=end_p)
                    written += 1
                    zf.writestr(
                        f"{written:02d}_{safe_title}_p{start_p + 1}-{end_p + 1}.pdf",
                        part.tobytes(garbage=3, deflate=True),
                    )
                finally:
                    part.close()

        return buf.getvalue(), written
    finally:
        src.close()


# ============================================================================
# 8. MULTI-ZONE HEADER, FOOTER & BATES NUMBERING SUITE
# ============================================================================

def _expand_zone_tokens(
    template: str,
    page_num: int,
    total_pages: int,
    filename: str,
    date_str: str,
    bates_str: str,
) -> str:
    if not template:
        return ""
    out = template
    replacements = {
        "{page}": str(page_num),
        "{n}": str(page_num),
        "{total}": str(total_pages),
        "{filename}": filename,
        "{date}": date_str,
        "{bates}": bates_str,
    }
    for k, v in replacements.items():
        out = out.replace(k, v)
    return out


def apply_multi_zone_header_footer(
    pdf_bytes: bytes,
    filename: str,
    req: HeaderFooterZoneRequest,
) -> bytes:
    doc = fitz.open("pdf", pdf_bytes)
    try:
        total = doc.page_count
        rgb = hex_to_rgb(req.color_hex, (0.2, 0.2, 0.2))
        fs = max(6.0, req.font_size)
        margin = max(10.0, req.margin_pt)
        today_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        clean_fname = re.sub(r"\.pdf$", "", filename or "document", flags=re.IGNORECASE)

        bates_counter = req.bates_start
        for idx in range(total):
            if req.skip_first_page and idx == 0:
                continue
            page = doc[idx]
            pr = page.rect
            p_num = idx + 1
            bates_code = f"{req.bates_prefix}{str(bates_counter).zfill(req.bates_digits)}"
            bates_counter += 1

            zones = [
                (req.header_left, "top", "left"),
                (req.header_center, "top", "center"),
                (req.header_right, "top", "right"),
                (req.footer_left, "bottom", "left"),
                (req.footer_center, "bottom", "center"),
                (req.footer_right, "bottom", "right"),
            ]
            for raw_tpl, v_pos, h_pos in zones:
                if not raw_tpl or not raw_tpl.strip():
                    continue
                rendered = _expand_zone_tokens(
                    raw_tpl.strip(), p_num, total, clean_fname, today_str, bates_code
                )
                tw = fitz.get_text_length(rendered, fontname="cour", fontsize=fs)
                y = (pr.y0 + margin + fs * 0.85) if v_pos == "top" else (pr.y1 - margin)
                if h_pos == "left":
                    x = pr.x0 + margin
                elif h_pos == "center":
                    x = pr.x0 + (pr.width - tw) / 2.0
                else:
                    x = pr.x1 - margin - tw

                page.insert_text(
                    fitz.Point(x, y),
                    rendered,
                    fontname="cour",
                    fontsize=fs,
                    color=rgb,
                    overlay=True,
                )

        return doc.tobytes(garbage=2, deflate=True)
    finally:
        doc.close()


# ============================================================================
# 9. ACROFORM DATA BRIDGE (JSON/CSV EXPORT, BULK IMPORT & 1-CLICK RESET)
# ============================================================================

def export_form_data_payload(pdf_bytes: bytes) -> dict[str, Union[str, dict, list]]:
    doc = fitz.open("pdf", pdf_bytes)
    try:
        flat_map: dict[str, Union[str, bool]] = {}
        rows: list[dict[str, Union[str, int, bool]]] = []
        for p_idx in range(doc.page_count):
            for w in doc[p_idx].widgets() or []:
                kind = _map_widget_type(w)
                name = w.field_name or f"field_{w.xref}"
                val = _normalize_widget_value(w, kind)
                flat_map[name] = val
                rows.append(
                    {
                        "name": name,
                        "page": p_idx + 1,
                        "type": kind,
                        "value": val,
                    }
                )

        csv_buf = io.StringIO()
        writer = csv.writer(csv_buf, lineterminator="\n")
        writer.writerow(["field_name", "page", "field_type", "value"])
        for r in rows:
            writer.writerow([r["name"], r["page"], r["type"], r["value"]])

        return {
            "values": flat_map,
            "fields": rows,
            "csv": csv_buf.getvalue(),
            "json": json.dumps(flat_map, indent=2),
        }
    finally:
        doc.close()


def import_form_data_payload(pdf_bytes: bytes, req: ImportFormDataRequest) -> bytes:
    updates = [
        FieldValueUpdate(name=k, value=v)
        for k, v in req.values.items()
    ]
    return update_form_fields(
        pdf_bytes,
        UpdateFormFieldsRequest(updates=updates, flatten=req.flatten),
    )


def reset_all_form_fields(pdf_bytes: bytes) -> bytes:
    doc = fitz.open("pdf", pdf_bytes)
    try:
        for page in doc:
            for w in page.widgets() or []:
                kind = _map_widget_type(w)
                if kind == "checkbox":
                    w.field_value = False
                elif kind in ("combobox", "listbox") and w.choice_values:
                    first = w.choice_values[0]
                    w.field_value = str(first[0] if isinstance(first, (list, tuple)) and first else first)
                else:
                    w.reset()
                    doc.xref_set_key(w.xref, "V", "()")
                    w.field_value = ""
                w.update()
        return doc.tobytes(garbage=2, deflate=True)
    finally:
        doc.close()


# ============================================================================
# 10. READER THEME CONVERTER (DARK / SEPIA / PRINT-SAVER) & UNLOCK/REPAIR
# ============================================================================

def convert_reader_theme(pdf_bytes: bytes, req: ReaderThemeRequest) -> bytes:
    src = fitz.open("pdf", pdf_bytes)
    out = fitz.open()
    try:
        clamped_dpi = max(96, min(240, req.dpi))
        for idx in range(src.page_count):
            page = src[idx]
            pix = page.get_pixmap(dpi=clamped_dpi, alpha=False)
            im = Image.open(io.BytesIO(pix.tobytes("png"))).convert("RGB")

            if req.theme == "dark":
                # Smooth dark-room inversion (#121212 background, soft #EFEFEF ink)
                inv = ImageOps.invert(im)
                gray = ImageOps.grayscale(inv)
                tinted = ImageOps.colorize(gray, black="#101010", white="#F0F0F0")
                processed = ImageEnhance.Contrast(tinted).enhance(1.08)
            elif req.theme == "sepia":
                gray = ImageOps.grayscale(im)
                processed = ImageOps.colorize(gray, black="#261E18", white="#F5ECD9")
            else:
                # Toner-saving crisp grayscale
                gray = ImageOps.grayscale(im)
                processed = ImageOps.autocontrast(gray, cutoff=1)

            buf = io.BytesIO()
            processed.save(buf, format="JPEG", quality=86, optimize=True)
            new_p = out.new_page(width=page.rect.width, height=page.rect.height)
            new_p.insert_image(new_p.rect, stream=buf.getvalue())

        return out.tobytes(garbage=3, deflate=True)
    finally:
        out.close()
        src.close()


def unlock_and_repair_pdf(raw_bytes: bytes, password: str = "") -> bytes:
    clean_bytes, _ = decode_pdf_bytes(raw_bytes, password=password)
    doc = fitz.open("pdf", clean_bytes)
    try:
        return doc.tobytes(
            encryption=fitz.PDF_ENCRYPT_NONE,
            garbage=4,
            deflate=True,
            clean=True,
        )
    finally:
        doc.close()
