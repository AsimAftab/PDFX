# =============================================================================
# Stage 1: Build Frontend Production Bundle (React + TypeScript + Vite + PDF.js)
# =============================================================================
FROM node:22-alpine AS frontend-builder

WORKDIR /build/frontend
COPY frontend/package*.json ./
RUN npm install --no-audit --no-fund

COPY frontend/ ./
RUN npm run build

# =============================================================================
# Stage 2: Production Python Runtime (FastAPI + PyMuPDF + Built Static Assets)
# =============================================================================
FROM python:3.12-slim AS runtime

LABEL org.opencontainers.image.source="https://github.com/AsimAftab/PDFX"
LABEL org.opencontainers.image.description="PDFX // Precision PDF Engineering Studio"

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PDFX_SESSION_DIR=/tmp/pdfx_sessions \
    PORT=8000

WORKDIR /app/backend

COPY requirements.txt ./requirements.txt
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir -r requirements.txt

COPY backend/app ./app
COPY --from=frontend-builder /build/frontend/dist /app/frontend/dist

RUN mkdir -p /tmp/pdfx_sessions

EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
