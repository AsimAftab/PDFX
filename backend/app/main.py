from __future__ import annotations

import json
import mimetypes
import re
from pathlib import Path
from typing import Optional

# Ensure Windows and minimal Linux containers always serve ES module workers with a valid JS MIME type
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("image/svg+xml", ".svg")

import pymupdf as fitz
from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response

from app.models import (
    ApplyCanvasOverlaysRequest,
    ApplyRedactionsRequest,
    CompressRequest,
    CreateFormFieldRequest,
    CropPagesRequest,
    DeleteFormFieldRequest,
    DeletePagesRequest,
    DocumentManifest,
    EditTextSpanRequest,
    EncryptExportRequest,
    EnhanceScansRequest,
    FindReplaceTextRequest,
    FlattenRequest,
    InsertBlankPageRequest,
    PageNumbersRequest,
    ReorderPagesRequest,
    RotatePagesRequest,
    SanitizeRequest,
    SplitRequest,
    TextSpanInfo,
    UpdateFormFieldsRequest,
    UpdateMetadataRequest,
    WatermarkRequest,
)
from app.services import pdf_engine
from app.services.sample_generator import generate_showcase_pdf
from app.services.session_store import SessionStore


app = FastAPI(
    title="PDFX Studio Engine API",
    description="High-precision PDF manipulation, AcroForm studio, content-stream redaction, and prepress finishing API.",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=[
        "Content-Disposition",
        "X-PDFX-Extracted-Count",
        "X-PDFX-Page-Count",
        "X-PDFX-Table-Count",
        "X-PDFX-Chapter-Count",
    ],
)

store = SessionStore()


def _get_session_or_404(doc_id: str):
    try:
        return store.get_session(doc_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


def _safe_filename(name: str, ext: str = ".pdf") -> str:
    stem = re.sub(r"\.[A-Za-z0-9]+$", "", (name or "document").strip())
    stem = re.sub(r"[^A-Za-z0-9._ -]+", "_", stem).strip() or "document"
    return f"{stem}{ext}"


@app.get("/api/health")
def health_check():
    return {
        "status": "ok",
        "service": "PDFX Precision Engine",
        "pymupdf_version": getattr(fitz, "__version__", "unknown"),
    }


# ============================================================================
# DOCUMENT WORKSPACE & HISTORY ENDPOINTS
# ============================================================================

@app.post("/api/documents/upload", response_model=DocumentManifest)
async def upload_document(
    file: UploadFile = File(...),
    password: str = Form(""),
):
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    try:
        clean_bytes, was_encrypted = pdf_engine.decode_pdf_bytes(raw_bytes, password=password)
    except PermissionError as exc:
        raise HTTPException(
            status_code=401,
            detail={"code": "PASSWORD_REQUIRED", "message": str(exc)},
        ) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid or corrupted PDF file: {exc}") from exc

    label = "Unlocked & opened document" if was_encrypted else "Opened document"
    session = store.create_session(
        pdf_bytes=clean_bytes,
        filename=file.filename or "document.pdf",
        initial_label=label,
        was_encrypted=was_encrypted,
    )
    return pdf_engine.build_manifest(session)


@app.post("/api/documents/sample", response_model=DocumentManifest)
def create_sample_document():
    sample_bytes = generate_showcase_pdf()
    session = store.create_session(
        pdf_bytes=sample_bytes,
        filename="PDFX_Engineering_Dossier_Demo.pdf",
        initial_label="Generated PDFX interactive demo",
    )
    return pdf_engine.build_manifest(session)


@app.post("/api/documents/blank", response_model=DocumentManifest)
def create_blank_document(
    width_pt: float = Query(612.0, ge=72.0, le=3000.0),
    height_pt: float = Query(792.0, ge=72.0, le=3000.0),
    filename: str = Query("Untitled_Spec.pdf"),
):
    doc = fitz.open()
    try:
        doc.new_page(width=width_pt, height=height_pt)
        pdf_bytes = doc.tobytes(garbage=1, deflate=True)
    finally:
        doc.close()
    session = store.create_session(
        pdf_bytes=pdf_bytes,
        filename=_safe_filename(filename, ".pdf"),
        initial_label="Created blank PDF",
    )
    return pdf_engine.build_manifest(session)


@app.get("/api/documents/{doc_id}", response_model=DocumentManifest)
def get_document_manifest(doc_id: str):
    session = _get_session_or_404(doc_id)
    return pdf_engine.build_manifest(session)


@app.get("/api/documents/{doc_id}/file")
def get_document_file(
    doc_id: str,
    download: bool = Query(False),
):
    session = _get_session_or_404(doc_id)
    file_path = store.get_current_path(doc_id)
    disposition = "attachment" if download else "inline"
    fname = _safe_filename(session.filename, ".pdf")
    return FileResponse(
        path=file_path,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'{disposition}; filename="{fname}"',
            "Cache-Control": "no-store, no-cache, must-revalidate",
        },
    )


@app.post("/api/documents/{doc_id}/rename", response_model=DocumentManifest)
def rename_document(doc_id: str, filename: str = Query(..., min_length=1)):
    _get_session_or_404(doc_id)
    session = store.rename_session(doc_id, filename)
    return pdf_engine.build_manifest(session)


@app.post("/api/documents/{doc_id}/undo", response_model=DocumentManifest)
def undo_document(doc_id: str):
    _get_session_or_404(doc_id)
    session = store.undo(doc_id)
    return pdf_engine.build_manifest(session)


@app.post("/api/documents/{doc_id}/redo", response_model=DocumentManifest)
def redo_document(doc_id: str):
    _get_session_or_404(doc_id)
    session = store.redo(doc_id)
    return pdf_engine.build_manifest(session)


@app.post("/api/documents/{doc_id}/revisions/{revision}/restore", response_model=DocumentManifest)
def restore_revision(doc_id: str, revision: int):
    _get_session_or_404(doc_id)
    try:
        session = store.jump_to_revision(doc_id, revision)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return pdf_engine.build_manifest(session)


@app.delete("/api/documents/{doc_id}")
def delete_document_session(doc_id: str):
    store.delete_session(doc_id)
    return {"deleted": True, "doc_id": doc_id}


# ============================================================================
# PAGE ORGANIZATION, MERGE, SPLIT & CROP ENDPOINTS
# ============================================================================

@app.post("/api/documents/{doc_id}/pages/reorder", response_model=DocumentManifest)
def api_reorder_pages(doc_id: str, req: ReorderPagesRequest):
    _get_session_or_404(doc_id)
    try:
        current = store.get_current_bytes(doc_id)
        updated = pdf_engine.reorder_pages(current, req.page_order)
        session = store.commit_revision(doc_id, updated, f"Reordered pages ({len(req.page_order)} total)")
        return pdf_engine.build_manifest(session)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/documents/{doc_id}/pages/rotate", response_model=DocumentManifest)
def api_rotate_pages(doc_id: str, req: RotatePagesRequest):
    _get_session_or_404(doc_id)
    try:
        current = store.get_current_bytes(doc_id)
        updated = pdf_engine.rotate_pages(current, req.page_indices, req.angle)
        session = store.commit_revision(
            doc_id,
            updated,
            f"Rotated {len(req.page_indices)} page(s) by {req.angle}°",
        )
        return pdf_engine.build_manifest(session)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/documents/{doc_id}/pages/delete", response_model=DocumentManifest)
def api_delete_pages(doc_id: str, req: DeletePagesRequest):
    _get_session_or_404(doc_id)
    try:
        current = store.get_current_bytes(doc_id)
        updated = pdf_engine.delete_pages(current, req.page_indices)
        session = store.commit_revision(
            doc_id,
            updated,
            f"Deleted {len(req.page_indices)} page(s)",
        )
        return pdf_engine.build_manifest(session)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/documents/{doc_id}/pages/insert-blank", response_model=DocumentManifest)
def api_insert_blank_page(doc_id: str, req: InsertBlankPageRequest):
    _get_session_or_404(doc_id)
    current = store.get_current_bytes(doc_id)
    updated = pdf_engine.insert_blank_page(current, req.at_index, req.width_pt, req.height_pt)
    session = store.commit_revision(doc_id, updated, "Inserted blank page")
    return pdf_engine.build_manifest(session)


@app.post("/api/documents/{doc_id}/pages/crop", response_model=DocumentManifest)
def api_crop_pages(doc_id: str, req: CropPagesRequest):
    _get_session_or_404(doc_id)
    try:
        current = store.get_current_bytes(doc_id)
        updated = pdf_engine.crop_pages(current, req)
        session = store.commit_revision(
            doc_id,
            updated,
            f"Cropped {len(req.page_indices)} page(s)",
        )
        return pdf_engine.build_manifest(session)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/documents/{doc_id}/pages/insert-pdf", response_model=DocumentManifest)
async def api_insert_pdf_into_doc(
    doc_id: str,
    file: UploadFile = File(...),
    at_index: int = Form(-1),
):
    _get_session_or_404(doc_id)
    add_bytes = await file.read()
    if not add_bytes:
        raise HTTPException(status_code=400, detail="Uploaded PDF is empty.")
    try:
        current = store.get_current_bytes(doc_id)
        updated = pdf_engine.append_or_insert_pdf(current, add_bytes, at_index=at_index)
        session = store.commit_revision(
            doc_id,
            updated,
            f"Merged '{file.filename or 'PDF'}'",
        )
        return pdf_engine.build_manifest(session)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Failed to merge PDF: {exc}") from exc


@app.post("/api/documents/{doc_id}/extract-pages", response_model=DocumentManifest)
def api_extract_pages_to_session(
    doc_id: str,
    ranges: str = Query(..., min_length=1),
):
    session = _get_session_or_404(doc_id)
    try:
        current = store.get_current_bytes(doc_id)
        extracted_bytes = pdf_engine.extract_pages_pdf(current, ranges)
        stem = re.sub(r"\.pdf$", "", session.filename, flags=re.IGNORECASE)
        new_session = store.create_session(
            pdf_bytes=extracted_bytes,
            filename=f"{stem}_extracted.pdf",
            initial_label=f"Extracted pages ({ranges})",
        )
        return pdf_engine.build_manifest(new_session)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/documents/{doc_id}/split-zip")
def api_split_pdf_zip(doc_id: str, req: SplitRequest):
    session = _get_session_or_404(doc_id)
    try:
        current = store.get_current_bytes(doc_id)
        zip_bytes = pdf_engine.split_pdf_to_zip(current, session.filename, req)
        zip_name = _safe_filename(session.filename, "_split.zip")
        return Response(
            content=zip_bytes,
            media_type="application/zip",
            headers={"Content-Disposition": f'attachment; filename="{zip_name}"'},
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/batch/merge", response_model=DocumentManifest)
async def api_batch_merge(
    files: list[UploadFile] = File(...),
    ranges_json: str = Form("[]"),
    filename: str = Form("PDFX_Merged.pdf"),
):
    if not files:
        raise HTTPException(status_code=400, detail="Provide at least one PDF file to merge.")
    try:
        ranges: list[str] = json.loads(ranges_json) if ranges_json else []
    except Exception:
        ranges = []

    file_tuples: list[tuple[str, bytes]] = []
    for f in files:
        data = await f.read()
        if data:
            file_tuples.append((f.filename or "part.pdf", data))

    try:
        merged_bytes = pdf_engine.merge_pdfs(file_tuples, ranges=ranges)
        session = store.create_session(
            pdf_bytes=merged_bytes,
            filename=_safe_filename(filename, ".pdf"),
            initial_label=f"Merged {len(file_tuples)} PDF files",
        )
        return pdf_engine.build_manifest(session)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/batch/images-to-pdf", response_model=DocumentManifest)
async def api_images_to_pdf(
    files: list[UploadFile] = File(...),
    page_size: str = Form("a4"),
    margin_pt: float = Form(24.0),
    orientation: str = Form("uniform_portrait"),
    enhance_mode: str = Form("none"),
    rotations_json: str = Form("[]"),
    filename: str = Form("PDFX_Images_Bundle.pdf"),
):
    if not files:
        raise HTTPException(status_code=400, detail="Provide at least one image file.")
    try:
        rotations = [int(x) for x in json.loads(rotations_json)] if rotations_json else []
    except Exception:
        rotations = []

    image_tuples: list[tuple[str, bytes]] = []
    for f in files:
        data = await f.read()
        if data:
            image_tuples.append((f.filename or "image.png", data))
    try:
        pdf_bytes = pdf_engine.images_to_pdf(
            image_tuples,
            page_size=page_size,
            margin_pt=margin_pt,
            orientation=orientation,
            enhance_mode=enhance_mode,
            rotations=rotations,
        )
        session = store.create_session(
            pdf_bytes=pdf_bytes,
            filename=_safe_filename(filename, ".pdf"),
            initial_label=f"Converted {len(image_tuples)} image(s) to PDF",
        )
        return pdf_engine.build_manifest(session)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Image conversion failed: {exc}") from exc


@app.post("/api/batch/compress")
async def api_batch_compress_pdf(
    file: UploadFile = File(...),
    preset: str = Form("balanced"),
    password: str = Form(""),
):
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded PDF file is empty.")
    try:
        clean_bytes, was_encrypted = pdf_engine.decode_pdf_bytes(raw_bytes, password=password)
    except PermissionError as exc:
        raise HTTPException(
            status_code=401,
            detail={"code": "PASSWORD_REQUIRED", "message": str(exc)},
        ) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid PDF file: {exc}") from exc

    preset_key = preset.lower().strip()
    if preset_key == "lossless":
        req = CompressRequest(
            deflate=True,
            garbage_level=4,
            clean_streams=True,
            subset_fonts=True,
            downsample_images=False,
            grayscale=False,
        )
    elif preset_key == "extreme":
        req = CompressRequest(
            deflate=True,
            garbage_level=4,
            clean_streams=True,
            subset_fonts=True,
            downsample_images=True,
            grayscale=False,
            max_image_dpi=96,
            jpeg_quality=55,
        )
    elif preset_key == "grayscale":
        req = CompressRequest(
            deflate=True,
            garbage_level=4,
            clean_streams=True,
            subset_fonts=True,
            downsample_images=True,
            grayscale=True,
            max_image_dpi=130,
            jpeg_quality=65,
        )
    else:
        req = CompressRequest(
            deflate=True,
            garbage_level=4,
            clean_streams=True,
            subset_fonts=True,
            downsample_images=True,
            grayscale=False,
            max_image_dpi=140,
            jpeg_quality=72,
        )

    before_len = len(raw_bytes)
    after_bytes = pdf_engine.compress_pdf(clean_bytes, req)
    stem = re.sub(r"\.pdf$", "", (file.filename or "document"), flags=re.IGNORECASE)
    session = store.create_session(
        pdf_bytes=after_bytes,
        filename=_safe_filename(f"{stem}_compressed", ".pdf"),
        initial_label=f"Compressed PDF ({preset_key})",
        was_encrypted=was_encrypted,
    )
    # Record original_size_bytes from raw input so Studio telemetry shows total savings
    session.original_size_bytes = before_len
    return {
        "manifest": pdf_engine.build_manifest(session),
        "before_bytes": before_len,
        "after_bytes": len(after_bytes),
        "saved_bytes": before_len - len(after_bytes),
    }


@app.post("/api/batch/pdf-to-images")
async def api_batch_pdf_to_images(
    file: UploadFile = File(...),
    fmt: str = Form("png"),
    dpi: int = Form(150),
    ranges: str = Form(""),
    password: str = Form(""),
):
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded PDF file is empty.")
    try:
        clean_bytes, _ = pdf_engine.decode_pdf_bytes(raw_bytes, password=password)
    except PermissionError as exc:
        raise HTTPException(
            status_code=401,
            detail={"code": "PASSWORD_REQUIRED", "message": str(exc)},
        ) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid PDF file: {exc}") from exc

    ext = "jpg" if fmt.lower() in ("jpg", "jpeg") else "png"
    clamped_dpi = max(72, min(300, dpi))
    doc = fitz.open("pdf", clean_bytes)
    try:
        total_pages = doc.page_count
        indices = (
            pdf_engine.parse_page_ranges(ranges, total_pages)
            if ranges.strip()
            else list(range(total_pages))
        )
    except ValueError as exc:
        doc.close()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    finally:
        if not doc.is_closed:
            doc.close()

    base_name = file.filename or "document.pdf"
    if len(indices) == 1:
        img_bytes, media = pdf_engine.render_single_page_image(
            clean_bytes, indices[0], fmt=ext, dpi=clamped_dpi
        )
        out_name = _safe_filename(base_name, f"_page_{indices[0] + 1:03d}.{ext}")
        return Response(
            content=img_bytes,
            media_type=media,
            headers={
                "Content-Disposition": f'attachment; filename="{out_name}"',
                "X-PDFX-Page-Count": "1",
            },
        )

    zip_bytes = pdf_engine.export_pages_to_images_zip(
        clean_bytes, base_name, fmt=ext, dpi=clamped_dpi, ranges=ranges
    )
    zip_name = _safe_filename(base_name, f"_{ext}_{clamped_dpi}dpi.zip")
    return Response(
        content=zip_bytes,
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{zip_name}"',
            "X-PDFX-Page-Count": str(len(indices)),
        },
    )


# ============================================================================
# ACROFORM STUDIO ENDPOINTS
# ============================================================================

@app.post("/api/documents/{doc_id}/forms/update", response_model=DocumentManifest)
def api_update_forms(doc_id: str, req: UpdateFormFieldsRequest):
    _get_session_or_404(doc_id)
    current = store.get_current_bytes(doc_id)
    updated = pdf_engine.update_form_fields(current, req)
    label = (
        f"Updated {len(req.updates)} form field(s) & flattened"
        if req.flatten
        else f"Updated {len(req.updates)} form field(s)"
    )
    session = store.commit_revision(doc_id, updated, label)
    return pdf_engine.build_manifest(session)


@app.post("/api/documents/{doc_id}/forms/create", response_model=DocumentManifest)
def api_create_form_field(doc_id: str, req: CreateFormFieldRequest):
    _get_session_or_404(doc_id)
    try:
        current = store.get_current_bytes(doc_id)
        updated = pdf_engine.create_form_field(current, req)
        session = store.commit_revision(
            doc_id,
            updated,
            f"Added {req.field_type} field '{req.name}'",
        )
        return pdf_engine.build_manifest(session)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/documents/{doc_id}/forms/delete", response_model=DocumentManifest)
def api_delete_form_field(doc_id: str, req: DeleteFormFieldRequest):
    _get_session_or_404(doc_id)
    try:
        current = store.get_current_bytes(doc_id)
        updated = pdf_engine.delete_form_field(current, req)
        session = store.commit_revision(
            doc_id,
            updated,
            f"Deleted form field '{req.name or req.xref}'",
        )
        return pdf_engine.build_manifest(session)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/documents/{doc_id}/flatten", response_model=DocumentManifest)
def api_flatten_document(doc_id: str, req: FlattenRequest):
    _get_session_or_404(doc_id)
    current = store.get_current_bytes(doc_id)
    updated = pdf_engine.flatten_document(current, req)
    session = store.commit_revision(doc_id, updated, "Flattened interactive layers")
    return pdf_engine.build_manifest(session)


# ============================================================================
# TEXT INSPECTION, IN-PLACE EDITING & FIND/REPLACE ENDPOINTS
# ============================================================================

@app.get("/api/documents/{doc_id}/pages/{page_index}/text-spans", response_model=list[TextSpanInfo])
def api_get_page_text_spans(doc_id: str, page_index: int):
    _get_session_or_404(doc_id)
    try:
        current = store.get_current_bytes(doc_id)
        return pdf_engine.extract_page_text_spans(current, page_index)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/documents/{doc_id}/text/edit-span", response_model=DocumentManifest)
def api_edit_text_span(doc_id: str, req: EditTextSpanRequest):
    _get_session_or_404(doc_id)
    try:
        current = store.get_current_bytes(doc_id)
        updated = pdf_engine.edit_text_span_in_place(current, req)
        label = "Edited page text span" if req.new_text else "Removed page text span"
        session = store.commit_revision(doc_id, updated, label)
        return pdf_engine.build_manifest(session)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/documents/{doc_id}/text/find-replace")
def api_find_replace_text(doc_id: str, req: FindReplaceTextRequest):
    session = _get_session_or_404(doc_id)
    current = store.get_current_bytes(doc_id)
    updated, count = pdf_engine.find_and_replace_text(current, req)
    if count > 0:
        session = store.commit_revision(
            doc_id,
            updated,
            f"Replaced '{req.find_text}' ({count} occurrence(s))",
        )
    return {
        "manifest": pdf_engine.build_manifest(session),
        "replaced_count": count,
    }


# ============================================================================
# CANVAS OVERLAYS: TEXT, MARKUP, SHAPES, STAMPS & SIGNATURES
# ============================================================================

@app.post("/api/documents/{doc_id}/canvas/apply", response_model=DocumentManifest)
def api_apply_canvas_overlays(doc_id: str, req: ApplyCanvasOverlaysRequest):
    _get_session_or_404(doc_id)
    current = store.get_current_bytes(doc_id)
    updated = pdf_engine.apply_canvas_overlays(current, req)
    kinds = sorted({it.kind for it in req.items})
    session = store.commit_revision(
        doc_id,
        updated,
        f"Applied {len(req.items)} canvas element(s) ({', '.join(kinds)})",
    )
    return pdf_engine.build_manifest(session)


# ============================================================================
# REDACTION, METADATA, SANITIZATION & ENCRYPTION ENDPOINTS
# ============================================================================

@app.post("/api/documents/{doc_id}/redact")
def api_redact_document(doc_id: str, req: ApplyRedactionsRequest):
    session = _get_session_or_404(doc_id)
    current = store.get_current_bytes(doc_id)
    updated, count = pdf_engine.apply_redactions(current, req)
    if count > 0:
        session = store.commit_revision(
            doc_id,
            updated,
            f"Scrubbed {count} redacted region(s)",
        )
    return {
        "manifest": pdf_engine.build_manifest(session),
        "redacted_count": count,
    }


@app.post("/api/documents/{doc_id}/metadata", response_model=DocumentManifest)
def api_update_metadata(doc_id: str, req: UpdateMetadataRequest):
    _get_session_or_404(doc_id)
    current = store.get_current_bytes(doc_id)
    updated = pdf_engine.update_metadata(current, req)
    session = store.commit_revision(doc_id, updated, "Updated document metadata")
    return pdf_engine.build_manifest(session)


@app.post("/api/documents/{doc_id}/sanitize", response_model=DocumentManifest)
def api_sanitize_document(doc_id: str, req: SanitizeRequest):
    _get_session_or_404(doc_id)
    current = store.get_current_bytes(doc_id)
    updated = pdf_engine.sanitize_document(current, req)
    session = store.commit_revision(doc_id, updated, "Sanitized hidden data & metadata")
    return pdf_engine.build_manifest(session)


@app.post("/api/documents/{doc_id}/export-encrypted")
def api_export_encrypted_pdf(doc_id: str, req: EncryptExportRequest):
    session = _get_session_or_404(doc_id)
    try:
        current = store.get_current_bytes(doc_id)
        encrypted_bytes = pdf_engine.encrypt_pdf_for_export(current, req)
        fname = _safe_filename(session.filename, "_encrypted.pdf")
        return Response(
            content=encrypted_bytes,
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


# ============================================================================
# FINISHING: WATERMARKS, PAGE NUMBERS, COMPRESSION & EXPORTS
# ============================================================================

@app.post("/api/documents/{doc_id}/watermark", response_model=DocumentManifest)
def api_apply_watermark(doc_id: str, req: WatermarkRequest):
    _get_session_or_404(doc_id)
    current = store.get_current_bytes(doc_id)
    updated = pdf_engine.apply_watermark(current, req)
    session = store.commit_revision(doc_id, updated, f"Added watermark '{req.text}'")
    return pdf_engine.build_manifest(session)


@app.post("/api/documents/{doc_id}/page-numbers", response_model=DocumentManifest)
def api_apply_page_numbers(doc_id: str, req: PageNumbersRequest):
    _get_session_or_404(doc_id)
    current = store.get_current_bytes(doc_id)
    updated = pdf_engine.apply_page_numbers(current, req)
    session = store.commit_revision(doc_id, updated, f"Added page numbers ({req.position})")
    return pdf_engine.build_manifest(session)


@app.post("/api/documents/{doc_id}/compress")
def api_compress_document(doc_id: str, req: CompressRequest):
    _get_session_or_404(doc_id)
    before_bytes = store.get_current_bytes(doc_id)
    after_bytes = pdf_engine.compress_pdf(before_bytes, req)
    session = store.commit_revision(doc_id, after_bytes, "Compressed & optimized streams")
    return {
        "manifest": pdf_engine.build_manifest(session),
        "before_bytes": len(before_bytes),
        "after_bytes": len(after_bytes),
        "saved_bytes": len(before_bytes) - len(after_bytes),
    }


@app.post("/api/documents/{doc_id}/enhance-scans", response_model=DocumentManifest)
def api_enhance_document_scans(doc_id: str, req: EnhanceScansRequest):
    _get_session_or_404(doc_id)
    current = store.get_current_bytes(doc_id)
    updated = pdf_engine.enhance_pdf_scans(current, req)
    session = store.commit_revision(
        doc_id,
        updated,
        f"Straightened & enhanced pages ({req.enhance_mode})",
    )
    return pdf_engine.build_manifest(session)


@app.get("/api/documents/{doc_id}/pages/{page_index}/image")
def api_export_single_page_image(
    doc_id: str,
    page_index: int,
    fmt: str = Query("png"),
    dpi: int = Query(150, ge=72, le=300),
):
    session = _get_session_or_404(doc_id)
    try:
        current = store.get_current_bytes(doc_id)
        ext = "jpg" if fmt.lower() in ("jpg", "jpeg") else "png"
        img_bytes, media = pdf_engine.render_single_page_image(
            current, page_index, fmt=ext, dpi=dpi
        )
        out_name = _safe_filename(session.filename, f"_page_{page_index + 1:03d}.{ext}")
        return Response(
            content=img_bytes,
            media_type=media,
            headers={"Content-Disposition": f'attachment; filename="{out_name}"'},
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/documents/{doc_id}/export/images-zip")
def api_export_pages_images(
    doc_id: str,
    fmt: str = Query("png"),
    dpi: int = Query(150, ge=72, le=300),
    ranges: str = Query(""),
):
    session = _get_session_or_404(doc_id)
    try:
        current = store.get_current_bytes(doc_id)
        zip_bytes = pdf_engine.export_pages_to_images_zip(
            current, session.filename, fmt=fmt, dpi=dpi, ranges=ranges
        )
        zip_name = _safe_filename(session.filename, f"_{fmt.lower()}_{dpi}dpi.zip")
        return Response(
            content=zip_bytes,
            media_type="application/zip",
            headers={"Content-Disposition": f'attachment; filename="{zip_name}"'},
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/documents/{doc_id}/export/embedded-images-zip")
def api_extract_embedded_images(doc_id: str):
    session = _get_session_or_404(doc_id)
    current = store.get_current_bytes(doc_id)
    zip_bytes, count = pdf_engine.extract_embedded_images_zip(current, session.filename)
    if count == 0:
        raise HTTPException(status_code=404, detail="No embedded raster images found in this document.")
    zip_name = _safe_filename(session.filename, "_embedded_images.zip")
    return Response(
        content=zip_bytes,
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{zip_name}"',
            "X-PDFX-Extracted-Count": str(count),
        },
    )


@app.get("/api/documents/{doc_id}/export/text")
def api_export_text_and_markdown(doc_id: str):
    _get_session_or_404(doc_id)
    current = store.get_current_bytes(doc_id)
    return pdf_engine.extract_markdown_and_text(current)


from app.power_routes import router as power_router  # noqa: E402

app.include_router(power_router)


# Serve built frontend automatically in production if frontend/dist is present
_frontend_dist = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if _frontend_dist.exists():
    from fastapi.staticfiles import StaticFiles

    app.mount("/", StaticFiles(directory=str(_frontend_dist), html=True), name="frontend")
