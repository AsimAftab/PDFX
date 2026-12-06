# PDFX // Precision PDF Engineering Studio

[![PDFX CI/CD Pipeline](https://github.com/AsimAftab/PDFX/actions/workflows/ci-cd.yml/badge.svg)](https://github.com/AsimAftab/PDFX/actions/workflows/ci-cd.yml)

**Live Production URL (Azure Container Apps — Scale-to-Zero Consumption):** [https://pdfx-studio.wittymoss-1831ab12.centralindia.azurecontainerapps.io](https://pdfx-studio.wittymoss-1831ab12.centralindia.azurecontainerapps.io)

**PDFX** is a full-stack PDF manipulation, AcroForm engineering, content-stream redaction, and prepress finishing studio.

## Architecture & Tech Stack

- **Frontend (`frontend/`)**: React 18 + TypeScript + Vite 6 + `pdfjs-dist` (HiDPI canvas rendering + normalized `[0..1]` interactive vector overlay stage).
- **Engine Backend (`backend/`)**: FastAPI + **PyMuPDF (`fitz` 2.2)** + `pymupdf4llm` + Pillow, backed by a thread-safe ephemeral **Document Revision Store** supporting multi-step Undo/Redo (`Ctrl+Z` / `Ctrl+Y`) and instant revision time-travel.

### Why Hybrid React + PDF.js + PyMuPDF?
Pure browser PDF writers (`pdf-lib`) cannot extract existing text spans with bounding boxes, rewrite underlying PDF text streams, perform true cryptographic content-stream redaction, or run xref/stream garbage-collection & image DPI downsampling. Pairing PDF.js on the canvas with PyMuPDF's C engine unlocks true surgical PDF editing locally with sub-100ms latency.

## Core Feature Suites

1. **01 · Organize, Merge, Split & Crop**
   - Multi-PDF Merge Workbench with per-file page-range filtering (`1-3, 5`).
   - Light-table drag-and-drop page reordering, duplication, `-90°/+90°` rotation, blank page insertion, in-session PDF merging, subset extraction, and `.zip` splitting (custom ranges, every *N* pages, or single-page burst).
   - Visual precision page cropping (`top`, `right`, `bottom`, `left` margins in points).
2. **02 · Canvas, In-Place Text Surgery & Signatures**
   - Click any existing PDF text line to rewrite or erase it directly in the content stream, or run global Find & Replace.
   - Add vector text boxes, highlights, underlines, strikeouts, rectangles/ellipses, prepress stamps (`APPROVED`, `CONFIDENTIAL`, `DRAFT`, `FINAL`, `VOID`, `REVIEWED`), uploaded images, and drawn/calligraphic signatures.
3. **03 · AcroForm Inspector & Interactive Form Builder**
   - Inspect and edit existing text, multiline, checkbox, and combobox/dropdown AcroForm fields directly on the canvas or in the Inspector.
   - Draw brand-new interactive AcroForm fields (`Text`, `Multiline`, `Checkbox`, `Dropdown`) anywhere on a page, or **Bake/Flatten** forms to static vector ink.
4. **04 · True Stream Redaction, AES-256 Vault & Forensic Sanitizer**
   - Permanently excise underlying glyphs, vector paths, and raster pixels via marquee boxes, exact phrases, or PII regex presets (`Email`, `Phone`, `SSN`, `Credit Card`, `IPv4`, `Date`).
   - Export with **256-bit AES encryption** (User + Owner passwords + granular Print/Copy/Form/Annotate permissions) and unlock encrypted PDFs on import.
   - Edit PDF Info metadata or run 1-click **Forensic Sanitization** (strips Info dict, XMP XML, embedded JavaScript, attachments, and thumbnails).
5. **05 · Finishing, Compression & Conversions**
   - Diagonal, tiled-matrix, header, or footer vector watermarks.
   - Dynamic Bates / page numbering (`Page {n} of {total}`).
   - Lossless xref garbage collection + configurable image DPI downsampling & JPEG compression.
   - **Images → PDF** compiler, **PDF → PNG/JPG `.zip`** renderer (`96`/`150`/`300` DPI), **Embedded Raster Asset Extractor**, and AI-ready **Markdown / Plain Text Extractor**.

## Quick Start

### Option A: Single Launcher (Windows PowerShell)
```powershell
.\start-pdfx.ps1
```

### Option B: Run Backend & Frontend Separately
```powershell
# Terminal 1 — Backend API (http://127.0.0.1:8000)
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000

# Terminal 2 — Frontend Studio (http://localhost:5173)
cd frontend
npm run dev
```

### Run Backend Tests
```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -v
```
