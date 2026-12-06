from __future__ import annotations

import io
import zipfile
from pathlib import Path

import pymupdf as fitz
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services.session_store import SessionStore


@pytest.fixture(autouse=True)
def isolated_session_store(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    temp_store = SessionStore(base_dir=tmp_path / "sessions")
    monkeypatch.setattr("app.main.store", temp_store)
    yield temp_store


@pytest.fixture()
def client() -> TestClient:
    return TestClient(app)


def test_table_extractor_csv_and_zip(client: TestClient):
    sample = client.post("/api/documents/sample").json()
    doc_id = sample["doc_id"]

    # Page 1 of our showcase PDF has a bordered line-item fee table
    res = client.get(f"/api/documents/{doc_id}/tables")
    assert res.status_code == 200
    tables = res.json()
    assert len(tables) >= 1
    assert tables[0]["row_count"] >= 3
    assert tables[0]["col_count"] >= 2
    assert "," in tables[0]["csv"] or "\n" in tables[0]["csv"]
    assert "|" in tables[0]["markdown"]

    zip_res = client.get(f"/api/documents/{doc_id}/export/tables-zip")
    assert zip_res.status_code == 200
    assert int(zip_res.headers["X-PDFX-Table-Count"]) >= 1
    with zipfile.ZipFile(io.BytesIO(zip_res.content)) as zf:
        assert any(name.endswith(".csv") for name in zf.namelist())


def test_pdf_visual_and_text_compare(client: TestClient):
    s1 = client.post("/api/documents/sample").json()
    doc_a = s1["doc_id"]
    bytes_a = client.get(f"/api/documents/{doc_a}/file").content

    # Create modified version B by replacing text on page 1
    client.post(
        f"/api/documents/{doc_a}/text/find-replace",
        json={"find_text": "$5,350.00", "replace_text": "$8,900.00"},
    )
    bytes_b = client.get(f"/api/documents/{doc_a}/file").content

    cmp_res = client.post(
        "/api/batch/compare",
        files={
            "file_a": ("v1.pdf", bytes_a, "application/pdf"),
            "file_b": ("v2.pdf", bytes_b, "application/pdf"),
        },
        data={"dpi": "100"},
    )
    assert cmp_res.status_code == 200
    body = cmp_res.json()
    assert body["total_pages_compared"] == 3
    assert body["changed_pages_count"] >= 1
    assert body["pages"][0]["changed"] is True
    assert body["diff_manifest"]["page_count"] == 3


def test_nup_normalize_size_and_despread(client: TestClient):
    # Create a mixed-size PDF: page 1 wide 2-page spread (1200x800), page 2 small note (300x400)
    raw_doc = fitz.open()
    p_wide = raw_doc.new_page(width=1200, height=800)
    p_wide.insert_text(fitz.Point(100, 200), "Left Page Content", fontsize=18)
    p_wide.insert_text(fitz.Point(750, 200), "Right Page Content", fontsize=18)
    p_small = raw_doc.new_page(width=300, height=400)
    p_small.insert_text(fitz.Point(40, 80), "Small Receipt", fontsize=14)
    pdf_bytes = raw_doc.tobytes()
    raw_doc.close()

    up = client.post(
        "/api/documents/upload",
        files={"file": ("spreads.pdf", pdf_bytes, "application/pdf")},
    ).json()
    doc_id = up["doc_id"]

    # 1. De-spread only wide pages -> page 1 splits into 2 (600x800 each), page 2 stays intact -> 3 pages
    desp = client.post(
        f"/api/documents/{doc_id}/pages/despread",
        json={"axis": "vertical", "reading_order": "ltr", "only_wide_pages": True},
    )
    assert desp.status_code == 200
    assert desp.json()["page_count"] == 3

    # 2. Normalize all 3 pages to uniform A4 portrait (595.28 x 841.89)
    norm = client.post(
        f"/api/documents/{doc_id}/pages/normalize-size",
        json={"target_size": "a4", "orientation": "portrait", "margin_pt": 12},
    )
    assert norm.status_code == 200
    for pg in norm.json()["pages"]:
        assert pg["width_pt"] == pytest.approx(595.28, abs=1.0)
        assert pg["height_pt"] == pytest.approx(841.89, abs=1.0)

    # 3. 2-Up imposition -> 3 pages arranged 2-per-sheet -> 2 handout sheets
    nup = client.post(
        f"/api/documents/{doc_id}/pages/nup",
        json={"pages_per_sheet": 2, "paper_size": "a4", "orientation": "landscape"},
    )
    assert nup.status_code == 200
    assert nup.json()["page_count"] == 2


def test_freehand_ink_qr_and_clickable_links(client: TestClient):
    s = client.post("/api/documents/sample").json()
    doc_id = s["doc_id"]

    qr_prev = client.get("/api/utils/qr-preview", params={"text": "https://github.com/AsimAftab/PDFX"})
    assert qr_prev.status_code == 200
    assert qr_prev.json()["data_url"].startswith("data:image/svg+xml;base64,")

    ov = client.post(
        f"/api/documents/{doc_id}/canvas/apply",
        json={
            "items": [
                {
                    "kind": "ink",
                    "page_index": 0,
                    "nx": 0.1,
                    "ny": 0.1,
                    "nw": 0.2,
                    "nh": 0.1,
                    "points": [[0.10, 0.12], [0.15, 0.16], [0.22, 0.14], [0.28, 0.19]],
                    "color_hex": "#111111",
                    "stroke_width": 2.5,
                },
                {
                    "kind": "qr",
                    "page_index": 2,
                    "nx": 0.72,
                    "ny": 0.75,
                    "nw": 0.16,
                    "nh": 0.12,
                    "url": "https://github.com/AsimAftab/PDFX",
                    "color_hex": "#0A0A0A",
                },
                {
                    "kind": "link",
                    "page_index": 2,
                    "nx": 0.10,
                    "ny": 0.82,
                    "nw": 0.35,
                    "nh": 0.04,
                    "text": "Verify Repository Online",
                    "url": "https://github.com/AsimAftab/PDFX",
                    "color_hex": "#111111",
                },
            ]
        },
    )
    assert ov.status_code == 200

    out_pdf = fitz.open("pdf", client.get(f"/api/documents/{doc_id}/file").content)
    links_p3 = out_pdf[2].get_links()
    uris = [lnk.get("uri") for lnk in links_p3]
    assert "https://github.com/AsimAftab/PDFX" in uris
    assert len(links_p3) >= 2
    out_pdf.close()


def test_toc_editor_split_by_bookmarks_and_multi_zone_bates(client: TestClient):
    s = client.post("/api/documents/sample").json()
    doc_id = s["doc_id"]

    # Update TOC with 3 custom chapters
    toc_res = client.post(
        f"/api/documents/{doc_id}/toc",
        json={
            "entries": [
                {"level": 1, "title": "Part One Overview", "page_number": 1},
                {"level": 1, "title": "Part Two Specs", "page_number": 2},
                {"level": 1, "title": "Part Three Signoff", "page_number": 3},
            ]
        },
    )
    assert toc_res.status_code == 200
    assert len(toc_res.json()["toc"]) == 3

    # Split by level-1 bookmarks -> 3 chapter PDFs in ZIP
    sp_zip = client.get(f"/api/documents/{doc_id}/split-bookmarks-zip", params={"max_level": 1})
    assert sp_zip.status_code == 200
    assert sp_zip.headers["X-PDFX-Chapter-Count"] == "3"
    with zipfile.ZipFile(io.BytesIO(sp_zip.content)) as zf:
        assert len(zf.namelist()) == 3

    # Apply 6-zone header/footer with Bates stamps
    hf = client.post(
        f"/api/documents/{doc_id}/headers-footers",
        json={
            "header_left": "{filename}",
            "header_right": "{bates}",
            "footer_center": "Page {page} of {total}",
            "bates_prefix": "PX-",
            "bates_start": 101,
            "bates_digits": 4,
        },
    )
    assert hf.status_code == 200
    stamped_pdf = fitz.open("pdf", client.get(f"/api/documents/{doc_id}/file").content)
    assert "PX-0101" in stamped_pdf[0].get_text("text")
    assert "PX-0103" in stamped_pdf[2].get_text("text")
    stamped_pdf.close()


def test_form_data_bridge_unlock_and_reader_themes(client: TestClient):
    s = client.post("/api/documents/sample").json()
    doc_id = s["doc_id"]

    # 1. Export form data JSON + CSV
    exp = client.get(f"/api/documents/{doc_id}/forms/export-data")
    assert exp.status_code == 200
    data = exp.json()
    assert data["values"]["client_organization"] == "Meridian Orbital Systems"
    assert "client_organization" in data["csv"]

    # 2. Bulk import form values from JSON
    imp = client.post(
        f"/api/documents/{doc_id}/forms/import-data",
        json={
            "values": {
                "client_organization": "Hyperion Robotics",
                "project_code": "HYP-777",
                "expedited_turnaround": True,
            },
            "flatten": False,
        },
    )
    assert imp.status_code == 200
    fmap = {f["name"]: f["value"] for f in imp.json()["fields"]}
    assert fmap["client_organization"] == "Hyperion Robotics"
    assert fmap["project_code"] == "HYP-777"
    assert fmap["expedited_turnaround"] is True

    # 3. Reset all form fields
    rst = client.post(f"/api/documents/{doc_id}/forms/reset")
    assert rst.status_code == 200
    fmap_reset = {f["name"]: f["value"] for f in rst.json()["fields"]}
    assert fmap_reset["client_organization"] == ""
    assert fmap_reset["expedited_turnaround"] is False

    # 4. Encrypt, then permanently unlock via /api/batch/unlock
    locked_bytes = client.post(
        f"/api/documents/{doc_id}/export-encrypted",
        json={"user_password": "unlock-me"},
    ).content
    unlocked = client.post(
        "/api/batch/unlock",
        files={"file": ("protected.pdf", locked_bytes, "application/pdf")},
        data={"password": "unlock-me"},
    )
    assert unlocked.status_code == 200
    unlocked_id = unlocked.json()["doc_id"]
    clean_doc = fitz.open("pdf", client.get(f"/api/documents/{unlocked_id}/file").content)
    assert not clean_doc.is_encrypted
    clean_doc.close()

    # 5. Convert to Dark Mode reader edition
    dark = client.post(
        f"/api/documents/{doc_id}/reader-theme",
        json={"theme": "dark", "dpi": 96},
    )
    assert dark.status_code == 200
    assert dark.json()["page_count"] == 3
