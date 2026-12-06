# PDFX // Precision PDF Engineering Studio

[![PDFX CI/CD Pipeline](https://github.com/AsimAftab/PDFX/actions/workflows/ci-cd.yml/badge.svg)](https://github.com/AsimAftab/PDFX/actions/workflows/ci-cd.yml)
[![Open Source](https://img.shields.io/badge/Open%20Source-Community-000000?style=flat)](https://github.com/AsimAftab/PDFX)
[![Python 3.12+](https://img.shields.io/badge/Python-3.12%2B-111111?style=flat)](https://www.python.org/)
[![React 18 + TypeScript](https://img.shields.io/badge/Frontend-React%2018%20%2B%20TS-111111?style=flat)](https://react.dev/)

**Live Production Demo:** [https://pdfx-studio.wittymoss-1831ab12.centralindia.azurecontainerapps.io](https://pdfx-studio.wittymoss-1831ab12.centralindia.azurecontainerapps.io)

**PDFX** is an open-source, full-stack PDF manipulation, interactive AcroForm builder, content-stream redaction, and prepress finishing studio designed with a high-contrast monochrome light-table interface.

---

## Table of Contents

- [Architecture & Tech Stack](#architecture--tech-stack)
- [Core Feature Suites](#core-feature-suites)
- [Project Structure](#project-structure)
- [Quick Start & Self-Hosting](#quick-start--self-hosting)
- [REST API Overview](#rest-api-overview)
- [Responsible Use, Privacy & Ethics](#responsible-use-privacy--ethics)
- [Open Source, Contributing & License](#open-source-contributing--license)

---

## Architecture & Tech Stack

- **Frontend Studio (`frontend/`)**: React 18, TypeScript, Vite 6, `lucide-react`, and Mozilla `pdfjs-dist` (bundled ES module worker + HiDPI canvas rendering + normalized `[0..1]` interactive vector overlay stage).
- **PDF Surgery Engine (`backend/`)**: Python 3.12+, FastAPI, **PyMuPDF (`fitz` 1.28.x)**, Pydantic v2, and Pillow, backed by a thread-safe **Document Revision Store** supporting multi-step Undo/Redo (`Ctrl+Z` / `Ctrl+Y`) and instant revision history jumping.
- **Deployment & CI/CD**: Multi-stage [Dockerfile](./Dockerfile) (`node:22-alpine` → `python:3.12-slim`) with automated testing, container caching, and scale-to-zero Azure Container Apps deployment via [GitHub Actions](./.github/workflows/ci-cd.yml).

### Why Hybrid React + PDF.js + PyMuPDF?

Pure browser JavaScript PDF writers (`pdf-lib`, `jsPDF`) excel at basic page assembly and form filling, but cannot extract existing PDF text spans with exact glyph bounding boxes, rewrite underlying content streams in-place, perform true stream-level redaction, or run xref garbage-collection and raster DPI downsampling. Pairing **PDF.js** on the interactive viewport with **PyMuPDF**'s native C engine unlocks deep surgical PDF operations with sub-100ms turnaround.

---

## Core Feature Suites

1. **01 · Organize, Merge, Split, Impose & De-Spread**
   - **Multi-PDF Merge Workbench** with drag ordering and per-file page-range filtering (e.g. `1-3, 5`).
   - Light-table & sidebar drag-and-drop page reordering, sheet duplication, `-90°/+90°` rotation, blank page insertion, subset extraction, and `.zip` splitting (custom groups, every *N* pages, single-page burst, or **Split by Chapter Bookmarks**).
   - **N-Up Handout Imposition (`2-Up`, `4-Up`, `6-Up`)**, **Page Size Normalizer** (`ISO A4` / `US Letter`), **2-Page Book & Spread Splitter (`De-Spread`)**, and visual precision page cropping.
   - **Interactive Bookmark / TOC Builder**: Add, organize, and delete multi-level (`H1`–`H3`) clickable outline bookmarks.

2. **02 · Canvas, In-Place Text Surgery, Ink, QR & Signatures**
   - **In-Place Text Rewriting**: Click any existing PDF text line to rewrite or erase it directly in the content stream, or run global Find & Replace across the document.
   - **Freehand Vector Ink, QR Codes, Hyperlinks & Stamps**: Draw smooth vector ink strokes (`Ink Pen`), embed scannable vector **QR Codes + Clickable URI Links**, add text boxes, highlights, underlines, strikeouts, shapes, prepress stamps, images, and drawn/calligraphic signatures.

3. **03 · AcroForm Inspector, Interactive Builder & JSON/CSV Data Bridge**
   - Inspect and edit existing text, multiline, checkbox, and combobox/dropdown AcroForm widgets directly on the sheet or in the Inspector dock.
   - Draw brand-new interactive AcroForm fields (`Text`, `Multiline`, `Checkbox`, `Dropdown`) anywhere on a page, delete widgets, or **Bake / Flatten** forms into static page ink.
   - **Form Data Bridge**: Export form responses as `.json` or `.csv`, bulk-populate templates from `.json`, or **Reset All Fields** in one click.

4. **04 · True Stream Redaction, PDF Compare, AES-256 Vault & Unlock**
   - **True Content-Stream Redaction**: Permanently excise underlying glyphs, vector paths, and raster pixels via marquee regions, exact phrases, or PII regex presets (`Email`, `Phone`, `SSN`, `Credit Card`, `IPv4`, `Date`).
   - **PDF Visual & Text Compare**: Compare two PDF versions to inspect line-by-line text diffs and generate an annotated **Visual Diff PDF**.
   - **AES-256 Lock, Unlock & Forensic Sanitizer**: Export password-locked PDFs with granular permissions, permanently remove passwords from authorized PDFs (**Unlock & Repair**), edit PDF Info metadata, or strip hidden XMP/JS/thumbnails.

5. **05 · Finishing, Table Extractor, 6-Zone Bates, Scan Enhancer & Reader Themes**
   - **Smart Table Extractor**: Automatically detect structured PDF tables and export them as `.csv`, Markdown, or `.zip` spreadsheets.
   - **6-Zone Header, Footer & Bates Numbering**: Simultaneous `Top/Bottom` × `Left/Center/Right` stamps supporting `{page}`, `{total}`, `{date}`, `{filename}`, and `{bates}` tokens, plus diagonal/tiled vector watermarks.
   - **Compress PDF**: Font subsetting, unused xref garbage collection, stream deflation, optional grayscale conversion, and configurable DPI/JPEG downsampling (`Balanced`, `Max Shrink`, `B&W Compact`, `Lossless`).
   - **Image to PDF + Scan Enhancer & Auto-Straightener**: Visual drag-and-drop image reordering, per-image rotation, EXIF orientation normalization, automatic uniform Portrait/Landscape straightening of sideways scans, and document clarity filters (`Magic Scan`, `Crisp B&W`, `Vivid`).
   - **PDF to Image & Reader Editions**: Direct single-page or multi-page **PDF → PNG/JPG** export (`96`/`150`/`300` DPI), **Night Dark Mode / Warm Sepia / Toner-Saver** reader conversions, **Embedded Asset Extractor**, and **Markdown / Plain Text Extractor**.

---

## Project Structure

```text
PDFX/
├── .github/workflows/ci-cd.yml   # Automated Pytest, TypeScript build & Azure deploy pipeline
├── backend/
│   ├── app/
│   │   ├── main.py               # FastAPI routes, MIME setup & static production mount
│   │   ├── models.py             # Pydantic request/response schemas
│   │   └── services/
│   │       ├── pdf_engine.py     # Core PyMuPDF manipulation, AcroForm & redaction engine
│   │       ├── sample_generator.py # 3-page interactive showcase PDF generator
│   │       └── session_store.py  # Thread-safe revision workspace & Undo/Redo manager
│   ├── pyproject.toml            # Pytest configuration
│   ├── requirements.txt          # Backend + test dependencies
│   └── tests/test_pdfx_api.py    # End-to-end API & PDF engine verification suite
├── frontend/
│   ├── src/
│   │   ├── api/client.ts         # Typed REST client
│   │   ├── components/           # Launchpad, Stage Canvas, Filmstrip, OrganizeGrid, Inspector
│   │   ├── types/pdfx.ts         # Shared TypeScript interfaces
│   │   ├── utils/pdfjs.ts        # Bundled PDF.js worker & HiDPI canvas renderer
│   │   ├── App.tsx               # Main 3-pane monochrome studio shell
│   │   └── index.css             # Monochrome prepress design system
│   └── vite.config.ts            # Vite bundler & local /api proxy config
├── Dockerfile                    # Multi-stage production container build
├── requirements.txt              # Lean production Python dependencies
├── start-pdfx.ps1                # Single-command Windows local launcher
└── startup.sh                    # Linux container startup entrypoint
```

---

## Quick Start & Self-Hosting

### Option A: Single Launcher (Windows PowerShell)

```powershell
.\start-pdfx.ps1
```

### Option B: Run Backend & Frontend Separately

```powershell
# Terminal 1 — Backend Engine (http://127.0.0.1:8000)
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000

# Terminal 2 — Frontend Studio (http://localhost:5173)
cd frontend
npm install
npm run dev
```

### Option C: Self-Host with Docker (Recommended for Sensitive Documents)

```bash
docker build -t pdfx-studio .
docker run --rm -p 8000:8000 pdfx-studio
# Open http://localhost:8000
```

### Run Automated Tests

```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -v
```

---

## REST API Overview

| Category | Endpoint | Description |
| :--- | :--- | :--- |
| **Workspace** | `POST /api/documents/upload` | Upload PDF (with optional decryption password) and start revision session |
| **Workspace** | `POST /api/documents/sample` | Generate interactive 3-page showcase PDF |
| **History** | `POST /api/documents/{id}/undo` / `redo` | Step backward or forward across binary PDF revisions |
| **Pages** | `POST /api/documents/{id}/pages/reorder` | Reorder, duplicate, rotate, delete, crop, or insert pages |
| **Batch** | `POST /api/batch/merge`, `compress`, `images-to-pdf`, `pdf-to-images` | Multi-PDF merge, 1-click PDF compression, enhanced/straightened Image-to-PDF & PDF-to-Image |
| **Forms** | `POST /api/documents/{id}/forms/create` | Create, update, delete, or flatten interactive AcroForm fields |
| **Text** | `POST /api/documents/{id}/text/edit-span` | Rewrite existing PDF text spans in-place or run global find/replace |
| **Canvas** | `POST /api/documents/{id}/canvas/apply` | Burn vector text, highlights, shapes, stamps & signatures into PDF |
| **Security** | `POST /api/documents/{id}/redact` | Permanently scrub content streams via marquees, terms, or PII regexes |
| **Security** | `POST /api/documents/{id}/export-encrypted` | Export 256-bit AES encrypted PDF with granular permission flags |
| **Finishing** | `POST /api/documents/{id}/compress` & `enhance-scans` | Compress streams/images, auto-straighten & enhance scans, watermarks, Bates numbers & image/text exports |

---

## Responsible Use, Privacy & Ethics

PDFX provides powerful low-level document editing, stream rewriting, decryption, and redaction capabilities. By using, deploying, or contributing to PDFX, please adhere to the following responsible-use principles:

1. **Authorized Documents Only**: Only upload, unlock, edit, redact, or extract assets from documents that you own or have explicit legal permission to process. Do not use password-unlock features to circumvent access controls without authorization.
2. **Zero Tolerance for Document Forgery**: Never use in-place text editing, metadata modification, stamp overlays, or signature placement to falsify financial statements, invoices, contracts, academic credentials, medical records, government IDs, or legal filings.
3. **Verify Redactions Before Distribution**: While PDFX uses PyMuPDF's content-stream redaction (`apply_redactions`) rather than superficial visual rectangles, you should **always** verify exported files (test text selection/search, check embedded images, and run **Sanitize All** to strip hidden XMP/Info metadata and thumbnails) before sharing regulated or confidential material (GDPR, HIPAA, legal discovery).
4. **Public Demo vs. Local Self-Hosting**:
   - Sessions on the public demo server are stored ephemerally in `/tmp` and automatically purged on expiry or container scale-down, **but you should never upload confidential, proprietary, or PII-containing documents to any shared public demo URL.**
   - For sensitive or regulated workflows, **self-host PDFX locally** (`docker run -p 8000:8000 pdfx-studio` or `.\start-pdfx.ps1`) so no byte ever leaves your machine.
5. **No Warranty**: This software is provided *"as is"*, without warranty of any kind. Users assume sole legal and operational responsibility for how modified documents are used and distributed.

---

## Open Source, Contributing & License

Contributions, bug reports, security disclosures, and feature pull requests are welcome!

1. Fork [AsimAftab/PDFX](https://github.com/AsimAftab/PDFX) and create a feature branch (`git checkout -b feat/your-feature`).
2. Add or update backend tests in `backend/tests/test_pdfx_api.py` and verify `pytest -v` and `npm run build` pass.
3. Open a Pull Request against `main`.

### Open-Source Acknowledgements & Licensing Notice

- **PDFX** is open-source software maintained at [github.com/AsimAftab/PDFX](https://github.com/AsimAftab/PDFX).
- Core PDF processing is powered by **[PyMuPDF](https://github.com/pymupdf/PyMuPDF)** (MuPDF), which is distributed under the **GNU Affero General Public License v3.0 (AGPL-3.0)** (or commercial licensing via Artifex). Any public network deployment or redistribution of PDFX incorporating PyMuPDF must comply with **AGPL-3.0** source-availability terms (satisfied by publishing your source repository, as done here).
- Browser rendering is powered by **[Mozilla PDF.js](https://github.com/mozilla/pdf.js)** (Apache-2.0), UI icons by **[Lucide](https://lucide.dev)** (ISC), and web API by **[FastAPI](https://fastapi.tiangolo.com)** (MIT).