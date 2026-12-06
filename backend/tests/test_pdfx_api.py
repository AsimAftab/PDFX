from __future__ import annotations

import base64
import io
import zipfile
from pathlib import Path

import pymupdf as fitz
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.main import app, store
from app.services.session_store import SessionStore


@pytest.fixture(autouse=True)
def isolated_session_store(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    temp_store = SessionStore(base_dir=tmp_path / "sessions")
    monkeypatch.setattr("app.main.store", temp_store)
    yield temp_store


@pytest.fixture()
def client() -> TestClient:
    return TestClient(app)


def _tiny_png_bytes(color=(255, 79, 31)) -> bytes:
    img = Image.new("RGB", (64, 32), color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_sample_creation_and_undo_redo(client: TestClient):
    res = client.post("/api/documents/sample")
    assert res.status_code == 200
    manifest = res.json()
    doc_id = manifest["doc_id"]
    assert manifest["page_count"] == 3
    assert len(manifest["fields"]) >= 6
    assert manifest["embedded_image_count"] >= 1
    assert manifest["can_undo"] is False

    # Insert blank page -> rev 1
    r2 = client.post(
        f"/api/documents/{doc_id}/pages/insert-blank",
        json={"at_index": 1, "width_pt": 612, "height_pt": 792},
    )
    assert r2.status_code == 200
    m2 = r2.json()
    assert m2["page_count"] == 4
    assert m2["revision"] == 1
    assert m2["can_undo"] is True

    # Undo -> back to 3 pages
    r_undo = client.post(f"/api/documents/{doc_id}/undo")
    assert r_undo.status_code == 200
    assert r_undo.json()["page_count"] == 3
    assert r_undo.json()["can_redo"] is True

    # Redo -> back to 4 pages
    r_redo = client.post(f"/api/documents/{doc_id}/redo")
    assert r_redo.status_code == 200
    assert r_redo.json()["page_count"] == 4


def test_page_organize_rotate_crop_split_and_batch_merge(client: TestClient):
    s1 = client.post("/api/documents/sample").json()
    doc_id = s1["doc_id"]

    # Rotate page 0 by 90 deg
    rot = client.post(
        f"/api/documents/{doc_id}/pages/rotate",
        json={"page_indices": [0], "angle": 90},
    )
    assert rot.status_code == 200
    assert rot.json()["pages"][0]["rotation"] == 90

    # Reorder [2, 0, 1]
    reo = client.post(
        f"/api/documents/{doc_id}/pages/reorder",
        json={"page_order": [2, 0, 1]},
    )
    assert reo.status_code == 200
    assert reo.json()["pages"][1]["rotation"] == 90

    # Crop page 0 by 20pt all around
    orig_w = reo.json()["pages"][0]["width_pt"]
    crop = client.post(
        f"/api/documents/{doc_id}/pages/crop",
        json={"page_indices": [0], "left_pt": 20, "top_pt": 20, "right_pt": 20, "bottom_pt": 20},
    )
    assert crop.status_code == 200
    assert crop.json()["pages"][0]["width_pt"] == pytest.approx(orig_w - 40, abs=0.5)

    # Split into zip
    sp = client.post(
        f"/api/documents/{doc_id}/split-zip",
        json={"mode": "ranges", "ranges": "1; 2-3"},
    )
    assert sp.status_code == 200
    with zipfile.ZipFile(io.BytesIO(sp.content)) as zf:
        assert len(zf.namelist()) == 2

    # Batch merge two PDFs with page range filter
    pdf_bytes = client.get(f"/api/documents/{doc_id}/file").content
    merged = client.post(
        "/api/batch/merge",
        files=[
            ("files", ("partA.pdf", pdf_bytes, "application/pdf")),
            ("files", ("partB.pdf", pdf_bytes, "application/pdf")),
        ],
        data={"ranges_json": '["1-2", "3"]', "filename": "combined_out.pdf"},
    )
    assert merged.status_code == 200
    assert merged.json()["page_count"] == 3
    assert merged.json()["filename"] == "combined_out.pdf"


def test_acroform_update_create_delete_and_flatten(client: TestClient):
    s = client.post("/api/documents/sample").json()
    doc_id = s["doc_id"]

    # Update existing text, checkbox, and combobox fields
    upd = client.post(
        f"/api/documents/{doc_id}/forms/update",
        json={
            "updates": [
                {"name": "client_organization", "value": "Apex Quantum Labs"},
                {"name": "mutual_nda_verified", "value": False},
                {"name": "expedited_turnaround", "value": True},
                {"name": "service_tier", "value": "Mission Critical SLA"},
            ],
            "flatten": False,
        },
    )
    assert upd.status_code == 200
    fields = {f["name"]: f for f in upd.json()["fields"]}
    assert fields["client_organization"]["value"] == "Apex Quantum Labs"
    assert fields["mutual_nda_verified"]["value"] is False
    assert fields["expedited_turnaround"]["value"] is True
    assert fields["service_tier"]["value"] == "Mission Critical SLA"

    # Create a new custom AcroForm text field on page 2 (index 1)
    created = client.post(
        f"/api/documents/{doc_id}/forms/create",
        json={
            "page_index": 1,
            "name": "reviewer_initials",
            "label": "Reviewer Initials",
            "field_type": "text",
            "nx": 0.1,
            "ny": 0.8,
            "nw": 0.25,
            "nh": 0.04,
            "default_value": "AV-42",
            "required": True,
        },
    )
    assert created.status_code == 200
    new_fields = {f["name"]: f for f in created.json()["fields"]}
    assert "reviewer_initials" in new_fields
    assert new_fields["reviewer_initials"]["value"] == "AV-42"
    assert new_fields["reviewer_initials"]["required"] is True

    # Delete that field
    deleted = client.post(
        f"/api/documents/{doc_id}/forms/delete",
        json={"page_index": 1, "name": "reviewer_initials"},
    )
    assert deleted.status_code == 200
    assert "reviewer_initials" not in {f["name"] for f in deleted.json()["fields"]}

    # Flatten all remaining fields
    flat = client.post(
        f"/api/documents/{doc_id}/flatten",
        json={"widgets": True, "annotations": False},
    )
    assert flat.status_code == 200
    assert len(flat.json()["fields"]) == 0


def test_text_span_in_place_edit_and_true_stream_redaction(client: TestClient):
    s = client.post("/api/documents/sample").json()
    doc_id = s["doc_id"]

    spans_res = client.get(f"/api/documents/{doc_id}/pages/0/text-spans")
    assert spans_res.status_code == 200
    spans = spans_res.json()
    target = next(sp for sp in spans if "$5,350.00" in sp["text"])

    # Replace "$5,350.00" with "$9,900.00" in-place
    edited = client.post(
        f"/api/documents/{doc_id}/text/edit-span",
        json={
            "page_index": 0,
            "nx": target["nx"],
            "ny": target["ny"],
            "nw": target["nw"],
            "nh": target["nh"],
            "original_text": target["text"],
            "new_text": "$9,900.00",
            "font_name": "helv",
            "font_size": target["size"],
            "bold": True,
            "color_hex": "#D9380F",
        },
    )
    assert edited.status_code == 200
    pdf_after_edit = fitz.open("pdf", client.get(f"/api/documents/{doc_id}/file").content)
    p0_text = pdf_after_edit[0].get_text("text")
    assert "$9,900.00" in p0_text
    assert "$5,350.00" not in p0_text
    pdf_after_edit.close()

    # True stream redaction using regex presets (email + ssn)
    red_res = client.post(
        f"/api/documents/{doc_id}/redact",
        json={
            "boxes": [],
            "search_terms": ["Elena Vance"],
            "regex_presets": ["email", "ssn"],
            "fill_hex": "#000000",
            "overlay_text": "[REDACTED]",
        },
    )
    assert red_res.status_code == 200
    assert red_res.json()["redacted_count"] >= 3

    # Verify the confidential strings are truly scrubbed from the PDF content stream!
    scrubbed_pdf = fitz.open("pdf", client.get(f"/api/documents/{doc_id}/file").content)
    full_text = "\n".join(p.get_text("text") for p in scrubbed_pdf)
    assert "elena.vance@meridian-orbital.io" not in full_text
    assert "419-00-8832" not in full_text
    assert "Elena Vance" not in full_text
    scrubbed_pdf.close()


def test_canvas_overlays_encryption_unlock_finishing_and_exports(client: TestClient):
    s = client.post("/api/documents/sample").json()
    doc_id = s["doc_id"]

    sig_b64 = "data:image/png;base64," + base64.b64encode(_tiny_png_bytes()).decode("ascii")
    ov_res = client.post(
        f"/api/documents/{doc_id}/canvas/apply",
        json={
            "items": [
                {
                    "kind": "stamp",
                    "page_index": 2,
                    "nx": 0.58,
                    "ny": 0.30,
                    "nw": 0.30,
                    "nh": 0.08,
                    "text": "APPROVED",
                    "sublabel": "QA-VERIFIED",
                    "color_hex": "#10B981",
                },
                {
                    "kind": "signature",
                    "page_index": 2,
                    "nx": 0.10,
                    "ny": 0.30,
                    "nw": 0.32,
                    "nh": 0.09,
                    "data_url": sig_b64,
                },
                {
                    "kind": "highlight",
                    "page_index": 1,
                    "nx": 0.08,
                    "ny": 0.14,
                    "nw": 0.50,
                    "nh": 0.03,
                    "color_hex": "#FACC15",
                },
            ]
        },
    )
    assert ov_res.status_code == 200

    # Watermark + Page numbers + Compression
    wm = client.post(
        f"/api/documents/{doc_id}/watermark",
        json={"text": "CONFIDENTIAL", "mode": "center", "opacity": 0.18, "rotation": -35},
    )
    assert wm.status_code == 200

    pn = client.post(
        f"/api/documents/{doc_id}/page-numbers",
        json={"position": "bottom-right", "format_template": "Page {n} / {total}"},
    )
    assert pn.status_code == 200

    comp = client.post(
        f"/api/documents/{doc_id}/compress",
        json={"deflate": True, "garbage_level": 4, "downsample_images": True, "max_image_dpi": 120},
    )
    assert comp.status_code == 200
    assert comp.json()["after_bytes"] > 0

    # Markdown & text export
    txt_exp = client.get(f"/api/documents/{doc_id}/export/text")
    assert txt_exp.status_code == 200
    assert txt_exp.json()["word_count"] > 50

    # Embedded image extraction zip
    emb_zip = client.get(f"/api/documents/{doc_id}/export/embedded-images-zip")
    assert emb_zip.status_code == 200
    assert int(emb_zip.headers["X-PDFX-Extracted-Count"]) >= 1

    # AES-256 Encryption export + Re-upload unlock verification
    enc_res = client.post(
        f"/api/documents/{doc_id}/export-encrypted",
        json={"user_password": "secret-user-pw", "owner_password": "secret-owner-pw"},
    )
    assert enc_res.status_code == 200
    encrypted_pdf = enc_res.content

    # Uploading without password must return 401 PASSWORD_REQUIRED
    denied = client.post(
        "/api/documents/upload",
        files={"file": ("locked.pdf", encrypted_pdf, "application/pdf")},
    )
    assert denied.status_code == 401

    # Uploading with valid password unlocks cleanly!
    unlocked = client.post(
        "/api/documents/upload",
        files={"file": ("locked.pdf", encrypted_pdf, "application/pdf")},
        data={"password": "secret-user-pw"},
    )
    assert unlocked.status_code == 200
    assert unlocked.json()["was_encrypted"] is True
    assert unlocked.json()["page_count"] == 3


def test_images_to_pdf_batch(client: TestClient):
    # Create one portrait image (120x220) and one sideways landscape image (260x130)
    im_portrait = Image.new("RGB", (120, 220), (210, 210, 210))
    buf1 = io.BytesIO()
    im_portrait.save(buf1, format="PNG")

    im_sideways = Image.new("RGB", (260, 130), (180, 180, 180))
    buf2 = io.BytesIO()
    im_sideways.save(buf2, format="PNG")

    res = client.post(
        "/api/batch/images-to-pdf",
        files=[
            ("files", ("scan1.png", buf1.getvalue(), "image/png")),
            ("files", ("scan2_rotated.png", buf2.getvalue(), "image/png")),
        ],
        data={
            "page_size": "a4",
            "margin_pt": "20",
            "orientation": "uniform_portrait",
            "enhance_mode": "magic_scan",
            "rotations_json": "[0, 0]",
            "filename": "straightened_scans.pdf",
        },
    )
    assert res.status_code == 200
    manifest = res.json()
    assert manifest["page_count"] == 2
    assert manifest["filename"] == "straightened_scans.pdf"
    # Both pages must now be straight portrait A4 (width < height)
    for p in manifest["pages"]:
        assert p["width_pt"] < p["height_pt"]


def test_batch_compress_pdf_to_images_and_scan_enhancer(client: TestClient):
    sample = client.post("/api/documents/sample").json()
    doc_id = sample["doc_id"]
    pdf_bytes = client.get(f"/api/documents/{doc_id}/file").content

    # 1. Batch compress endpoint
    comp = client.post(
        "/api/batch/compress",
        files={"file": ("dossier.pdf", pdf_bytes, "application/pdf")},
        data={"preset": "grayscale"},
    )
    assert comp.status_code == 200
    comp_body = comp.json()
    assert comp_body["after_bytes"] > 0
    assert comp_body["manifest"]["page_count"] == 3

    # 2. Batch PDF to Images (single page returns PNG directly)
    one_img = client.post(
        "/api/batch/pdf-to-images",
        files={"file": ("dossier.pdf", pdf_bytes, "application/pdf")},
        data={"fmt": "png", "dpi": "120", "ranges": "2"},
    )
    assert one_img.status_code == 200
    assert one_img.headers["content-type"] == "image/png"
    assert one_img.headers["X-PDFX-Page-Count"] == "1"

    # 3. Batch PDF to Images (multiple pages returns ZIP)
    all_imgs = client.post(
        "/api/batch/pdf-to-images",
        files={"file": ("dossier.pdf", pdf_bytes, "application/pdf")},
        data={"fmt": "jpg", "dpi": "96", "ranges": ""},
    )
    assert all_imgs.status_code == 200
    assert all_imgs.headers["content-type"] == "application/zip"
    assert all_imgs.headers["X-PDFX-Page-Count"] == "3"
    with zipfile.ZipFile(io.BytesIO(all_imgs.content)) as zf:
        assert len(zf.namelist()) == 3

    # 4. Studio Enhance & Straighten Scans endpoint
    enh = client.post(
        f"/api/documents/{doc_id}/enhance-scans",
        json={"orientation": "uniform_portrait", "enhance_mode": "crisp_bw", "dpi": 120},
    )
    assert enh.status_code == 200
    assert enh.json()["page_count"] == 3
