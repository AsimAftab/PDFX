from __future__ import annotations

import io
import pymupdf as fitz
from PIL import Image, ImageDraw


def _build_diagnostic_diagram_png() -> bytes:
    """Creates a crisp technical raster diagram embedded on Page 2 for testing image extraction & compression."""
    w, h = 760, 240
    img = Image.new("RGB", (w, h), (12, 12, 12))
    draw = ImageDraw.Draw(img)

    # Subtle grid
    for gx in range(0, w, 38):
        draw.line([(gx, 0), (gx, h)], fill=(28, 28, 28), width=1)
    for gy in range(0, h, 38):
        draw.line([(0, gy), (w, gy)], fill=(28, 28, 28), width=1)

    # Nodes representing PDFX pipeline
    boxes = [
        (40, 65, 210, 175, (245, 245, 245), "STREAM PARSER"),
        (290, 65, 470, 175, (190, 190, 190), "VECTOR & ACROFORM"),
        (550, 65, 720, 175, (245, 245, 245), "AES-256 & DEFLATE"),
    ]
    for x0, y0, x1, y1, accent, _title in boxes:
        draw.rectangle([x0, y0, x1, y1], outline=accent, width=3, fill=(20, 20, 20))
        draw.rectangle([x0 + 8, y0 + 8, x1 - 8, y0 + 22], fill=accent)

    # Connectors
    draw.line([(210, 120), (290, 120)], fill=(150, 150, 150), width=3)
    draw.line([(470, 120), (550, 120)], fill=(150, 150, 150), width=3)

    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def generate_showcase_pdf() -> bytes:
    """Generates a 3-page PDFX Engineering & Service Dossier with AcroForms, tables, images, and PII samples."""
    doc = fitz.open()
    try:
        doc.set_metadata(
            {
                "title": "PDFX Precision Engineering Dossier & Work Order",
                "author": "PDFX Systems Lab",
                "subject": "Interactive AcroForm, Vector Redaction & Prepress Test Suite",
                "keywords": "PDFX, AcroForm, Prepress, Redaction, Engineering",
                "creator": "PDFX Sample Generator",
                "producer": "PyMuPDF Engine",
            }
        )

        # =====================================================================
        # PAGE 1: WORK ORDER + INTERACTIVE ACROFORM FIELDS + PII SAMPLES
        # =====================================================================
        p1 = doc.new_page(width=612, height=792)

        # Top technical header band
        p1.draw_rect(fitz.Rect(0, 0, 612, 86), color=None, fill=(0.05, 0.05, 0.05))
        p1.draw_rect(fitz.Rect(0, 86, 612, 89), color=None, fill=(0.25, 0.25, 0.25))
        p1.insert_text(
            fitz.Point(42, 42),
            "PDFX // PRECISION PREPRESS DOSSIER",
            fontname="hebo",
            fontsize=17,
            color=(1, 1, 1),
        )
        p1.insert_text(
            fitz.Point(42, 63),
            "DOC-REF: PX-2026-0894   |   CLASSIFICATION: CLIENT REVIEW   |   UNIT: US-LETTER (612x792 PT)",
            fontname="cour",
            fontsize=8.5,
            color=(0.72, 0.76, 0.84),
        )

        # Section 1: Editable Text Spans & PII Redaction Test Block
        p1.insert_text(
            fitz.Point(42, 122),
            "01. EXECUTIVE SUMMARY & CONTACT RECORD",
            fontname="hebo",
            fontsize=11.5,
            color=(0.08, 0.10, 0.14),
        )
        p1.draw_line(fitz.Point(42, 129), fitz.Point(570, 129), color=(0.82, 0.85, 0.90), width=1)

        p1.insert_text(
            fitz.Point(42, 150),
            "Prepared for Meridian Orbital Systems Inc. under Master Engineering MSA.",
            fontname="helv",
            fontsize=10.5,
            color=(0.15, 0.18, 0.24),
        )
        p1.insert_text(
            fitz.Point(42, 168),
            "Primary Contact: Elena Vance  |  Email: elena.vance@meridian-orbital.io",
            fontname="helv",
            fontsize=10,
            color=(0.18, 0.22, 0.29),
        )
        p1.insert_text(
            fitz.Point(42, 186),
            "Direct Phone: (415) 890-4421  |  Tax/SSN Ref: 419-00-8832  |  Date: 2026-12-06",
            fontname="helv",
            fontsize=10,
            color=(0.18, 0.22, 0.29),
        )

        # Section 2: Interactive AcroForm Block
        p1.insert_text(
            fitz.Point(42, 224),
            "02. INTERACTIVE ACROFORM CONFIGURATION",
            fontname="hebo",
            fontsize=11.5,
            color=(0.08, 0.10, 0.14),
        )
        p1.draw_line(fitz.Point(42, 231), fitz.Point(570, 231), color=(0.82, 0.85, 0.90), width=1)
        p1.draw_rect(
            fitz.Rect(42, 242, 570, 456),
            color=(0.84, 0.87, 0.92),
            fill=(0.975, 0.98, 0.99),
            width=1,
        )

        # Labels + AcroForm Widgets
        p1.insert_text(fitz.Point(58, 266), "Client Organization", fontname="hebo", fontsize=9.5, color=(0.2, 0.24, 0.32))
        w_org = fitz.Widget()
        w_org.field_name = "client_organization"
        w_org.field_label = "Client Organization"
        w_org.field_type = fitz.PDF_WIDGET_TYPE_TEXT
        w_org.rect = fitz.Rect(58, 273, 305, 297)
        w_org.field_value = "Meridian Orbital Systems"
        w_org.text_fontsize = 10.5
        w_org.fill_color = (1.0, 1.0, 1.0)
        w_org.border_color = (0.62, 0.68, 0.76)
        w_org.border_width = 1
        p1.add_widget(w_org)

        p1.insert_text(fitz.Point(325, 266), "Project Code", fontname="hebo", fontsize=9.5, color=(0.2, 0.24, 0.32))
        w_code = fitz.Widget()
        w_code.field_name = "project_code"
        w_code.field_label = "Project Code"
        w_code.field_type = fitz.PDF_WIDGET_TYPE_TEXT
        w_code.rect = fitz.Rect(325, 273, 554, 297)
        w_code.field_value = "MOS-HELIOS-09"
        w_code.text_fontsize = 10.5
        w_code.fill_color = (1.0, 1.0, 1.0)
        w_code.border_color = (0.62, 0.68, 0.76)
        w_code.border_width = 1
        p1.add_widget(w_code)

        p1.insert_text(fitz.Point(58, 320), "Service Tier", fontname="hebo", fontsize=9.5, color=(0.2, 0.24, 0.32))
        w_tier = fitz.Widget()
        w_tier.field_name = "service_tier"
        w_tier.field_label = "Service Tier"
        w_tier.field_type = fitz.PDF_WIDGET_TYPE_COMBOBOX
        w_tier.rect = fitz.Rect(58, 327, 305, 351)
        w_tier.choice_values = ["Standard Prepress", "Enterprise Priority", "Mission Critical SLA"]
        w_tier.field_flags = fitz.PDF_CH_FIELD_IS_COMBO
        w_tier.field_value = "Enterprise Priority"
        w_tier.text_fontsize = 10.5
        w_tier.fill_color = (1.0, 1.0, 1.0)
        w_tier.border_color = (0.62, 0.68, 0.76)
        w_tier.border_width = 1
        p1.add_widget(w_tier)

        # Checkboxes
        w_nda = fitz.Widget()
        w_nda.field_name = "mutual_nda_verified"
        w_nda.field_label = "Mutual NDA Verified"
        w_nda.field_type = fitz.PDF_WIDGET_TYPE_CHECKBOX
        w_nda.rect = fitz.Rect(325, 330, 342, 347)
        w_nda.field_value = True
        w_nda.border_color = (0.35, 0.42, 0.52)
        w_nda.border_width = 1
        p1.add_widget(w_nda)
        p1.insert_text(fitz.Point(350, 342), "Mutual NDA Verified", fontname="helv", fontsize=9.5, color=(0.15, 0.18, 0.24))

        w_exp = fitz.Widget()
        w_exp.field_name = "expedited_turnaround"
        w_exp.field_label = "Expedited Turnaround"
        w_exp.field_type = fitz.PDF_WIDGET_TYPE_CHECKBOX
        w_exp.rect = fitz.Rect(458, 330, 475, 347)
        w_exp.field_value = False
        w_exp.border_color = (0.35, 0.42, 0.52)
        w_exp.border_width = 1
        p1.add_widget(w_exp)
        p1.insert_text(fitz.Point(482, 342), "Rush 24h", fontname="helv", fontsize=9.5, color=(0.15, 0.18, 0.24))

        p1.insert_text(fitz.Point(58, 374), "Engineering Notes & Special Instructions", fontname="hebo", fontsize=9.5, color=(0.2, 0.24, 0.32))
        w_notes = fitz.Widget()
        w_notes.field_name = "engineering_notes"
        w_notes.field_label = "Engineering Notes"
        w_notes.field_type = fitz.PDF_WIDGET_TYPE_TEXT
        w_notes.field_flags = fitz.PDF_TX_FIELD_IS_MULTILINE
        w_notes.rect = fitz.Rect(58, 381, 554, 442)
        w_notes.field_value = "Verify vector bleed tolerances (+/- 0.25pt) and archive signed compliance packet."
        w_notes.text_fontsize = 10
        w_notes.fill_color = (1.0, 1.0, 1.0)
        w_notes.border_color = (0.62, 0.68, 0.76)
        w_notes.border_width = 1
        p1.add_widget(w_notes)

        # Section 3: Line-Item Cost Schedule
        p1.insert_text(
            fitz.Point(42, 490),
            "03. DELIVERABLES & FEE SCHEDULE",
            fontname="hebo",
            fontsize=11.5,
            color=(0.08, 0.10, 0.14),
        )
        p1.draw_rect(fitz.Rect(42, 502, 570, 526), color=(0.11, 0.13, 0.17), fill=(0.11, 0.13, 0.17), width=0.6)
        p1.insert_text(fitz.Point(54, 518), "ITEM / MODULE", fontname="hebo", fontsize=8.5, color=(1, 1, 1))
        p1.insert_text(fitz.Point(340, 518), "QTY", fontname="hebo", fontsize=8.5, color=(1, 1, 1))
        p1.insert_text(fitz.Point(410, 518), "UNIT RATE", fontname="hebo", fontsize=8.5, color=(1, 1, 1))
        p1.insert_text(fitz.Point(500, 518), "SUBTOTAL", fontname="hebo", fontsize=8.5, color=(1, 1, 1))

        rows = [
            ("Telemetry Bus Schematic Verification", "12 hrs", "$185.00", "$2,220.00"),
            ("Flight Readiness PDF/A-2b Packaging", "1 lot", "$1,450.00", "$1,450.00"),
            ("Cryptographic Redaction & Compliance Audit", "8 hrs", "$210.00", "$1,680.00"),
        ]
        ry = 526
        for idx_r, (desc, qty, rate, sub) in enumerate(rows):
            bg = (0.98, 0.985, 0.995) if idx_r % 2 == 0 else (1.0, 1.0, 1.0)
            p1.draw_rect(fitz.Rect(42, ry, 570, ry + 28), color=(0.82, 0.84, 0.88), fill=bg, width=0.6)
            p1.insert_text(fitz.Point(54, ry + 18), desc, fontname="helv", fontsize=9.5, color=(0.12, 0.15, 0.2))
            p1.insert_text(fitz.Point(340, ry + 18), qty, fontname="cour", fontsize=9.5, color=(0.2, 0.24, 0.3))
            p1.insert_text(fitz.Point(410, ry + 18), rate, fontname="cour", fontsize=9.5, color=(0.2, 0.24, 0.3))
            p1.insert_text(fitz.Point(500, ry + 18), sub, fontname="hebo", fontsize=9.5, color=(0.08, 0.1, 0.15))
            ry += 28

        # Vertical column grid rules for precision table structure
        for col_x in (328, 398, 488):
            p1.draw_line(
                fitz.Point(col_x, 502),
                fitz.Point(col_x, ry),
                color=(0.82, 0.84, 0.88),
                width=0.6,
            )

        p1.draw_rect(fitz.Rect(380, ry + 8, 570, ry + 38), color=(0.08, 0.08, 0.08), fill=(0.96, 0.96, 0.96), width=1.4)
        p1.insert_text(fitz.Point(394, ry + 27), "TOTAL DUE:", fontname="hebo", fontsize=10, color=(0.08, 0.08, 0.08))
        p1.insert_text(fitz.Point(492, ry + 27), "$5,350.00", fontname="hebo", fontsize=11, color=(0.05, 0.05, 0.05))

        p1.insert_text(
            fitz.Point(42, 748),
            "TIP: Switch to 'Text Edit' to rewrite any line in-place, 'Forms' to edit or draw fields, or 'Redact' to scrub PII.",
            fontname="heit",
            fontsize=8.5,
            color=(0.42, 0.47, 0.55),
        )

        # =====================================================================
        # PAGE 2: ARCHITECTURE SPECIFICATION & EMBEDDED DIAGRAM
        # =====================================================================
        p2 = doc.new_page(width=612, height=792)
        p2.draw_rect(fitz.Rect(0, 0, 612, 54), color=None, fill=(0.07, 0.08, 0.10))
        p2.insert_text(
            fitz.Point(42, 33),
            "PDFX // SECTION 04 — PIPELINE ARCHITECTURE & STREAM SPECIFICATION",
            fontname="hebo",
            fontsize=11.5,
            color=(1, 1, 1),
        )

        p2.insert_text(
            fitz.Point(42, 92),
            "4.1 Content-Stream Processing Topology",
            fontname="hebo",
            fontsize=13,
            color=(0.08, 0.10, 0.14),
        )
        p2.insert_textbox(
            fitz.Rect(42, 106, 570, 195),
            "Unlike superficial overlay editors that merely paint opaque rectangles above confidential text, "
            "the PDFX engine rewrites underlying PDF page streams directly. Redacted glyphs, vector paths, "
            "and raster pixel regions are excised from the binary cross-reference table prior to deflate serialization.",
            fontname="helv",
            fontsize=10.5,
            color=(0.18, 0.22, 0.29),
        )

        # Embedded diagnostic diagram
        diag_png = _build_diagnostic_diagram_png()
        p2.insert_image(fitz.Rect(42, 200, 570, 366), stream=diag_png)
        p2.insert_text(
            fitz.Point(42, 382),
            "FIG 2.1 — Embedded 760x240 RGB Pipeline Diagram (extractable & compressible via Finishing tools).",
            fontname="cour",
            fontsize=8.5,
            color=(0.40, 0.45, 0.54),
        )

        p2.insert_text(
            fitz.Point(42, 424),
            "4.2 Operational Quality Gates",
            fontname="hebo",
            fontsize=13,
            color=(0.08, 0.10, 0.14),
        )
        bullets = [
            "1. Coordinate Normalization: All vector overlays map cleanly in normalized [0..1] page space.",
            "2. Cryptographic Envelope: Export supports 256-bit AES encryption with granular permission flags.",
            "3. Form Persistence: AcroForm widgets remain editable across compliant viewers until flattened.",
            "4. Lossless Optimization: Unused xref objects and duplicate font streams are garbage-collected.",
        ]
        by = 448
        for b_line in bullets:
            p2.insert_text(fitz.Point(52, by), b_line, fontname="helv", fontsize=10, color=(0.16, 0.20, 0.27))
            by += 24

        # =====================================================================
        # PAGE 3: AUTHORIZATION & SIGN-OFF BLOCK
        # =====================================================================
        p3 = doc.new_page(width=612, height=792)
        p3.draw_rect(fitz.Rect(0, 0, 612, 54), color=None, fill=(0.07, 0.08, 0.10))
        p3.insert_text(
            fitz.Point(42, 33),
            "PDFX // SECTION 05 — EXECUTION & SIGN-OFF CERTIFICATE",
            fontname="hebo",
            fontsize=11.5,
            color=(1, 1, 1),
        )

        p3.insert_text(
            fitz.Point(42, 98),
            "5.1 Acceptance & Execution",
            fontname="hebo",
            fontsize=13,
            color=(0.08, 0.10, 0.14),
        )
        p3.insert_textbox(
            fitz.Rect(42, 114, 570, 185),
            "By signing below or applying an authorized approval stamp, both parties certify that the deliverables, "
            "redaction audit logs, and cryptographic hashes conform to Project Specification MOS-HELIOS-09.",
            fontname="helv",
            fontsize=10.5,
            color=(0.18, 0.22, 0.29),
        )

        # Signature Zone Box
        p3.draw_rect(
            fitz.Rect(42, 210, 330, 340),
            color=(0.72, 0.77, 0.84),
            fill=(0.985, 0.99, 0.995),
            width=1.2,
        )
        p3.insert_text(
            fitz.Point(56, 232),
            "AUTHORIZED SIGNATURE (DRAW OR PLACE HERE)",
            fontname="cour",
            fontsize=8.5,
            color=(0.45, 0.50, 0.58),
        )
        p3.draw_line(fitz.Point(56, 312), fitz.Point(314, 312), color=(0.55, 0.60, 0.68), width=1)
        p3.insert_text(fitz.Point(56, 327), " Elena Vance, VP Flight Engineering", fontname="helv", fontsize=9, color=(0.25, 0.3, 0.38))

        # Stamp Zone Box
        p3.draw_rect(
            fitz.Rect(352, 210, 570, 340),
            color=(0.72, 0.77, 0.84),
            fill=(0.985, 0.99, 0.995),
            width=1.2,
        )
        p3.insert_text(
            fitz.Point(366, 232),
            "COMPLIANCE STAMP ZONE",
            fontname="cour",
            fontsize=8.5,
            color=(0.45, 0.50, 0.58),
        )

        p3.insert_text(fitz.Point(42, 378), "Signatory Title", fontname="hebo", fontsize=9.5, color=(0.2, 0.24, 0.32))
        w_title = fitz.Widget()
        w_title.field_name = "signatory_title"
        w_title.field_label = "Signatory Title"
        w_title.field_type = fitz.PDF_WIDGET_TYPE_TEXT
        w_title.rect = fitz.Rect(42, 386, 330, 410)
        w_title.field_value = "VP of Flight Engineering"
        w_title.text_fontsize = 10.5
        w_title.fill_color = (1.0, 1.0, 1.0)
        w_title.border_color = (0.62, 0.68, 0.76)
        w_title.border_width = 1
        p3.add_widget(w_title)

        p3.insert_text(fitz.Point(352, 378), "Execution Date", fontname="hebo", fontsize=9.5, color=(0.2, 0.24, 0.32))
        w_date = fitz.Widget()
        w_date.field_name = "execution_date"
        w_date.field_label = "Execution Date"
        w_date.field_type = fitz.PDF_WIDGET_TYPE_TEXT
        w_date.rect = fitz.Rect(352, 386, 570, 410)
        w_date.field_value = "2026-12-06"
        w_date.text_fontsize = 10.5
        w_date.fill_color = (1.0, 1.0, 1.0)
        w_date.border_color = (0.62, 0.68, 0.76)
        w_date.border_width = 1
        p3.add_widget(w_date)

        # Table of contents / bookmarks
        doc.set_toc(
            [
                [1, "01. Executive Summary & Work Order", 1],
                [2, "02. Interactive AcroForm Configuration", 1],
                [2, "03. Deliverables & Fee Schedule", 1],
                [1, "04. Pipeline Architecture & Stream Spec", 2],
                [1, "05. Execution & Sign-Off Certificate", 3],
            ]
        )

        return doc.tobytes(garbage=3, deflate=True)
    finally:
        doc.close()
