from __future__ import annotations

import re
from fastapi import APIRouter, File, Form, HTTPException, Query, Response, UploadFile

from app.models import (
    DeSpreadRequest,
    DocumentManifest,
    ExtractedTableItem,
    HeaderFooterZoneRequest,
    ImportFormDataRequest,
    NormalizePageSizeRequest,
    NUpRequest,
    PdfCompareResponse,
    ReaderThemeRequest,
    UpdateTocRequest,
)
from app.services import pdf_engine, pdf_power_tools


router = APIRouter()


def _store():
    import app.main as main_mod

    return main_mod.store


def _get_session_or_404(doc_id: str):
    try:
        return _store().get_session(doc_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


def _safe_filename(name: str, ext: str = ".pdf") -> str:
    stem = re.sub(r"\.[A-Za-z0-9]+$", "", (name or "document").strip())
    stem = re.sub(r"[^A-Za-z0-9._ -]+", "_", stem).strip() or "document"
    return f"{stem}{ext}"


# ============================================================================
# 1. SMART TABLE EXTRACTOR (PDF -> CSV / MARKDOWN / ZIP)
# ============================================================================

@router.get("/api/documents/{doc_id}/tables", response_model=list[ExtractedTableItem])
def api_extract_tables(doc_id: str, ranges: str = Query("")):
    _get_session_or_404(doc_id)
    try:
        current = _store().get_current_bytes(doc_id)
        return pdf_power_tools.extract_tables_from_pdf(current, ranges=ranges)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/api/documents/{doc_id}/export/tables-zip")
def api_export_tables_zip(doc_id: str, ranges: str = Query("")):
    session = _get_session_or_404(doc_id)
    try:
        current = _store().get_current_bytes(doc_id)
        zip_bytes, count = pdf_power_tools.export_tables_csv_zip(
            current, session.filename, ranges=ranges
        )
        if count == 0:
            raise HTTPException(status_code=404, detail="No structured tables detected on the selected pages.")
        zip_name = _safe_filename(session.filename, "_tables_csv.zip")
        return Response(
            content=zip_bytes,
            media_type="application/zip",
            headers={
                "Content-Disposition": f'attachment; filename="{zip_name}"',
                "X-PDFX-Table-Count": str(count),
            },
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


# ============================================================================
# 2. PDF COMPARE (VISUAL & TEXT DIFF ENGINE)
# ============================================================================

@router.post("/api/batch/compare", response_model=PdfCompareResponse)
async def api_batch_compare_pdfs(
    file_a: UploadFile = File(...),
    file_b: UploadFile = File(...),
    dpi: int = Form(120),
):
    bytes_a = await file_a.read()
    bytes_b = await file_b.read()
    if not bytes_a or not bytes_b:
        raise HTTPException(status_code=400, detail="Upload both Base and Revised PDF files.")
    try:
        diff_pdf, summaries, sim_pct = pdf_power_tools.compare_pdfs(bytes_a, bytes_b, dpi=dpi)
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail={"code": "PASSWORD_REQUIRED", "message": str(exc)}) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"PDF comparison failed: {exc}") from exc

    stem_b = re.sub(r"\.pdf$", "", (file_b.filename or "revised"), flags=re.IGNORECASE)
    diff_session = _store().create_session(
        pdf_bytes=diff_pdf,
        filename=_safe_filename(f"{stem_b}_visual_diff", ".pdf"),
        initial_label=f"Visual Diff ({file_a.filename} vs {file_b.filename})",
    )
    changed_count = sum(1 for p in summaries if p.changed)
    return PdfCompareResponse(
        diff_doc_id=diff_session.doc_id,
        diff_manifest=pdf_engine.build_manifest(diff_session),
        total_pages_compared=len(summaries),
        changed_pages_count=changed_count,
        similarity_pct=sim_pct,
        pages=summaries,
    )


@router.post("/api/documents/{doc_id}/compare", response_model=PdfCompareResponse)
async def api_compare_current_document(
    doc_id: str,
    file_b: UploadFile = File(...),
    dpi: int = Form(120),
):
    session_a = _get_session_or_404(doc_id)
    bytes_a = _store().get_current_bytes(doc_id)
    bytes_b = await file_b.read()
    if not bytes_b:
        raise HTTPException(status_code=400, detail="Uploaded comparison PDF is empty.")
    try:
        diff_pdf, summaries, sim_pct = pdf_power_tools.compare_pdfs(bytes_a, bytes_b, dpi=dpi)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"PDF comparison failed: {exc}") from exc

    stem = re.sub(r"\.pdf$", "", session_a.filename, flags=re.IGNORECASE)
    diff_session = _store().create_session(
        pdf_bytes=diff_pdf,
        filename=_safe_filename(f"{stem}_visual_diff", ".pdf"),
        initial_label=f"Visual Diff vs {file_b.filename or 'revised.pdf'}",
    )
    changed_count = sum(1 for p in summaries if p.changed)
    return PdfCompareResponse(
        diff_doc_id=diff_session.doc_id,
        diff_manifest=pdf_engine.build_manifest(diff_session),
        total_pages_compared=len(summaries),
        changed_pages_count=changed_count,
        similarity_pct=sim_pct,
        pages=summaries,
    )


# ============================================================================
# 3, 4, 5. N-UP IMPOSITION, PAGE SIZE NORMALIZER & 2-PAGE DE-SPREAD
# ============================================================================

@router.post("/api/documents/{doc_id}/pages/nup", response_model=DocumentManifest)
def api_impose_nup(doc_id: str, req: NUpRequest):
    _get_session_or_404(doc_id)
    current = _store().get_current_bytes(doc_id)
    updated = pdf_power_tools.impose_nup_pdf(current, req)
    session = _store().commit_revision(
        doc_id,
        updated,
        f"N-Up layout ({req.pages_per_sheet}-per-sheet {req.paper_size.upper()})",
    )
    return pdf_engine.build_manifest(session)


@router.post("/api/documents/{doc_id}/pages/normalize-size", response_model=DocumentManifest)
def api_normalize_page_sizes(doc_id: str, req: NormalizePageSizeRequest):
    _get_session_or_404(doc_id)
    current = _store().get_current_bytes(doc_id)
    updated = pdf_power_tools.normalize_page_sizes(current, req)
    session = _store().commit_revision(
        doc_id,
        updated,
        f"Standardized page sizes to {req.target_size.upper()}",
    )
    return pdf_engine.build_manifest(session)


@router.post("/api/documents/{doc_id}/pages/despread", response_model=DocumentManifest)
def api_despread_pages(doc_id: str, req: DeSpreadRequest):
    _get_session_or_404(doc_id)
    current = _store().get_current_bytes(doc_id)
    updated = pdf_power_tools.despread_book_scans(current, req)
    session = _store().commit_revision(
        doc_id,
        updated,
        f"Split 2-page spreads ({req.axis}, {req.reading_order.upper()})",
    )
    return pdf_engine.build_manifest(session)


# ============================================================================
# 6. QR CODE VECTOR PREVIEW HELPER
# ============================================================================

@router.get("/api/utils/qr-preview")
def api_qr_preview(
    text: str = Query(..., min_length=1),
    dark: str = Query("#0A0A0A"),
):
    data_url = pdf_power_tools.generate_qr_svg_data_url(text, dark_hex=dark)
    return {"data_url": data_url}


# ============================================================================
# 7. INTERACTIVE BOOKMARK / TOC EDITOR & SPLIT-BY-BOOKMARKS
# ============================================================================

@router.post("/api/documents/{doc_id}/toc", response_model=DocumentManifest)
def api_update_toc(doc_id: str, req: UpdateTocRequest):
    _get_session_or_404(doc_id)
    current = _store().get_current_bytes(doc_id)
    updated = pdf_power_tools.update_document_toc(current, req)
    session = _store().commit_revision(
        doc_id,
        updated,
        f"Updated TOC bookmarks ({len(req.entries)} entries)",
    )
    return pdf_engine.build_manifest(session)


@router.get("/api/documents/{doc_id}/split-bookmarks-zip")
def api_split_by_bookmarks_zip(
    doc_id: str,
    max_level: int = Query(1, ge=1, le=3),
):
    session = _get_session_or_404(doc_id)
    try:
        current = _store().get_current_bytes(doc_id)
        zip_bytes, count = pdf_power_tools.split_pdf_by_bookmarks_zip(
            current, session.filename, max_level=max_level
        )
        zip_name = _safe_filename(session.filename, "_chapters.zip")
        return Response(
            content=zip_bytes,
            media_type="application/zip",
            headers={
                "Content-Disposition": f'attachment; filename="{zip_name}"',
                "X-PDFX-Chapter-Count": str(count),
            },
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


# ============================================================================
# 8. MULTI-ZONE HEADER, FOOTER & BATES SUITE
# ============================================================================

@router.post("/api/documents/{doc_id}/headers-footers", response_model=DocumentManifest)
def api_apply_headers_footers(doc_id: str, req: HeaderFooterZoneRequest):
    session = _get_session_or_404(doc_id)
    current = _store().get_current_bytes(doc_id)
    updated = pdf_power_tools.apply_multi_zone_header_footer(current, session.filename, req)
    session = _store().commit_revision(doc_id, updated, "Applied multi-zone headers & footers")
    return pdf_engine.build_manifest(session)


# ============================================================================
# 9. ACROFORM JSON/CSV DATA BRIDGE & RESET
# ============================================================================

@router.get("/api/documents/{doc_id}/forms/export-data")
def api_export_form_data(doc_id: str):
    _get_session_or_404(doc_id)
    current = _store().get_current_bytes(doc_id)
    return pdf_power_tools.export_form_data_payload(current)


@router.post("/api/documents/{doc_id}/forms/import-data", response_model=DocumentManifest)
def api_import_form_data(doc_id: str, req: ImportFormDataRequest):
    _get_session_or_404(doc_id)
    current = _store().get_current_bytes(doc_id)
    updated = pdf_power_tools.import_form_data_payload(current, req)
    session = _store().commit_revision(
        doc_id,
        updated,
        f"Imported {len(req.values)} form field value(s)",
    )
    return pdf_engine.build_manifest(session)


@router.post("/api/documents/{doc_id}/forms/reset", response_model=DocumentManifest)
def api_reset_form_fields(doc_id: str):
    _get_session_or_404(doc_id)
    current = _store().get_current_bytes(doc_id)
    updated = pdf_power_tools.reset_all_form_fields(current)
    session = _store().commit_revision(doc_id, updated, "Reset all form fields")
    return pdf_engine.build_manifest(session)


# ============================================================================
# 10. READER THEME CONVERTER & PERMANENT PASSWORD UNLOCK
# ============================================================================

@router.post("/api/documents/{doc_id}/reader-theme", response_model=DocumentManifest)
def api_apply_reader_theme(doc_id: str, req: ReaderThemeRequest):
    _get_session_or_404(doc_id)
    current = _store().get_current_bytes(doc_id)
    updated = pdf_power_tools.convert_reader_theme(current, req)
    session = _store().commit_revision(
        doc_id,
        updated,
        f"Converted to {req.theme} reader edition",
    )
    return pdf_engine.build_manifest(session)


@router.post("/api/batch/unlock", response_model=DocumentManifest)
async def api_batch_unlock_pdf(
    file: UploadFile = File(...),
    password: str = Form(""),
):
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded PDF file is empty.")
    try:
        unlocked_bytes = pdf_power_tools.unlock_and_repair_pdf(raw_bytes, password=password)
    except PermissionError as exc:
        raise HTTPException(
            status_code=401,
            detail={"code": "PASSWORD_REQUIRED", "message": str(exc)},
        ) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Failed to unlock or repair PDF: {exc}") from exc

    stem = re.sub(r"\.pdf$", "", (file.filename or "document"), flags=re.IGNORECASE)
    session = _store().create_session(
        pdf_bytes=unlocked_bytes,
        filename=_safe_filename(f"{stem}_unlocked", ".pdf"),
        initial_label="Unlocked & repaired PDF (password removed)",
        was_encrypted=False,
    )
    return pdf_engine.build_manifest(session)
