from __future__ import annotations

import json
import os
import shutil
import threading
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional


MAX_REVISIONS_PER_DOC = 25
SESSION_TTL_SECONDS = 60 * 60 * 12  # 12 hours


@dataclass
class RevisionEntry:
    revision: int
    label: str
    timestamp: str
    path: Path
    size_bytes: int


@dataclass
class DocumentSession:
    doc_id: str
    filename: str
    created_at: float
    updated_at: float
    original_size_bytes: int
    was_encrypted: bool = False
    current_index: int = 0
    revisions: list[RevisionEntry] = field(default_factory=list)
    lock: threading.RLock = field(default_factory=threading.RLock)


class SessionStore:
    """Manages active PDF workspaces on disk with full multi-step Undo/Redo history."""

    def __init__(self, base_dir: Optional[Path] = None) -> None:
        if base_dir is None:
            env_dir = os.environ.get("PDFX_SESSION_DIR", "").strip()
            if env_dir:
                base_dir = Path(env_dir)
            else:
                base_dir = Path(__file__).resolve().parents[2] / ".pdfx_sessions"
        self.base_dir = base_dir
        self.base_dir.mkdir(parents=True, exist_ok=True)
        self._sessions: dict[str, DocumentSession] = {}
        self._global_lock = threading.RLock()

    def _now_iso(self) -> str:
        return datetime.now(timezone.utc).strftime("%H:%M:%S UTC")

    def cleanup_expired(self) -> None:
        cutoff = time.time() - SESSION_TTL_SECONDS
        with self._global_lock:
            expired_ids = [
                doc_id
                for doc_id, sess in self._sessions.items()
                if sess.updated_at < cutoff
            ]
            for doc_id in expired_ids:
                sess = self._sessions.pop(doc_id, None)
                if sess:
                    doc_dir = self.base_dir / doc_id
                    shutil.rmtree(doc_dir, ignore_errors=True)

    def create_session(
        self,
        pdf_bytes: bytes,
        filename: str,
        initial_label: str = "Opened document",
        was_encrypted: bool = False,
    ) -> DocumentSession:
        self.cleanup_expired()
        doc_id = uuid.uuid4().hex[:12]
        doc_dir = self.base_dir / doc_id
        doc_dir.mkdir(parents=True, exist_ok=True)

        rev_path = doc_dir / "rev_000.pdf"
        rev_path.write_bytes(pdf_bytes)

        now = time.time()
        entry = RevisionEntry(
            revision=0,
            label=initial_label,
            timestamp=self._now_iso(),
            path=rev_path,
            size_bytes=len(pdf_bytes),
        )
        session = DocumentSession(
            doc_id=doc_id,
            filename=filename or "document.pdf",
            created_at=now,
            updated_at=now,
            original_size_bytes=len(pdf_bytes),
            was_encrypted=was_encrypted,
            current_index=0,
            revisions=[entry],
        )
        self._persist_meta(session)
        with self._global_lock:
            self._sessions[doc_id] = session
        return session

    def get_session(self, doc_id: str) -> DocumentSession:
        with self._global_lock:
            sess = self._sessions.get(doc_id)
            if sess is not None:
                sess.updated_at = time.time()
                return sess

            # Recover session from disk if server reloaded
            meta_file = self.base_dir / doc_id / "session.json"
            if meta_file.exists():
                sess = self._load_meta(meta_file)
                self._sessions[doc_id] = sess
                return sess

        raise KeyError(f"Document session '{doc_id}' not found.")

    def get_current_bytes(self, doc_id: str) -> bytes:
        sess = self.get_session(doc_id)
        with sess.lock:
            return sess.revisions[sess.current_index].path.read_bytes()

    def get_current_path(self, doc_id: str) -> Path:
        sess = self.get_session(doc_id)
        with sess.lock:
            return sess.revisions[sess.current_index].path

    def commit_revision(
        self, doc_id: str, pdf_bytes: bytes, label: str
    ) -> DocumentSession:
        sess = self.get_session(doc_id)
        with sess.lock:
            # Drop any redo tail ahead of current_index
            if sess.current_index < len(sess.revisions) - 1:
                dropped = sess.revisions[sess.current_index + 1 :]
                sess.revisions = sess.revisions[: sess.current_index + 1]
                for item in dropped:
                    item.path.unlink(missing_ok=True)

            next_rev_num = sess.revisions[-1].revision + 1
            doc_dir = self.base_dir / sess.doc_id
            rev_path = doc_dir / f"rev_{next_rev_num:03d}.pdf"
            rev_path.write_bytes(pdf_bytes)

            entry = RevisionEntry(
                revision=next_rev_num,
                label=label,
                timestamp=self._now_iso(),
                path=rev_path,
                size_bytes=len(pdf_bytes),
            )
            sess.revisions.append(entry)

            # Enforce bounded revision window while keeping current at tip
            while len(sess.revisions) > MAX_REVISIONS_PER_DOC:
                oldest = sess.revisions.pop(0)
                oldest.path.unlink(missing_ok=True)

            sess.current_index = len(sess.revisions) - 1
            sess.updated_at = time.time()
            self._persist_meta(sess)
            return sess

    def undo(self, doc_id: str) -> DocumentSession:
        sess = self.get_session(doc_id)
        with sess.lock:
            if sess.current_index > 0:
                sess.current_index -= 1
                sess.updated_at = time.time()
                self._persist_meta(sess)
            return sess

    def redo(self, doc_id: str) -> DocumentSession:
        sess = self.get_session(doc_id)
        with sess.lock:
            if sess.current_index < len(sess.revisions) - 1:
                sess.current_index += 1
                sess.updated_at = time.time()
                self._persist_meta(sess)
            return sess

    def jump_to_revision(self, doc_id: str, revision: int) -> DocumentSession:
        sess = self.get_session(doc_id)
        with sess.lock:
            for idx, entry in enumerate(sess.revisions):
                if entry.revision == revision:
                    sess.current_index = idx
                    sess.updated_at = time.time()
                    self._persist_meta(sess)
                    return sess
        raise ValueError(f"Revision {revision} not found.")

    def rename_session(self, doc_id: str, new_filename: str) -> DocumentSession:
        sess = self.get_session(doc_id)
        with sess.lock:
            clean = new_filename.strip()
            if clean and not clean.lower().endswith(".pdf"):
                clean += ".pdf"
            if clean:
                sess.filename = clean
                self._persist_meta(sess)
            return sess

    def delete_session(self, doc_id: str) -> None:
        with self._global_lock:
            self._sessions.pop(doc_id, None)
            shutil.rmtree(self.base_dir / doc_id, ignore_errors=True)

    def _persist_meta(self, sess: DocumentSession) -> None:
        meta_path = self.base_dir / sess.doc_id / "session.json"
        payload = {
            "doc_id": sess.doc_id,
            "filename": sess.filename,
            "created_at": sess.created_at,
            "updated_at": sess.updated_at,
            "original_size_bytes": sess.original_size_bytes,
            "was_encrypted": sess.was_encrypted,
            "current_index": sess.current_index,
            "revisions": [
                {
                    "revision": r.revision,
                    "label": r.label,
                    "timestamp": r.timestamp,
                    "filename": r.path.name,
                    "size_bytes": r.size_bytes,
                }
                for r in sess.revisions
            ],
        }
        meta_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    def _load_meta(self, meta_path: Path) -> DocumentSession:
        data = json.loads(meta_path.read_text(encoding="utf-8"))
        doc_dir = meta_path.parent
        revisions = [
            RevisionEntry(
                revision=r["revision"],
                label=r["label"],
                timestamp=r["timestamp"],
                path=doc_dir / r["filename"],
                size_bytes=r["size_bytes"],
            )
            for r in data["revisions"]
            if (doc_dir / r["filename"]).exists()
        ]
        if not revisions:
            raise KeyError("Session has no valid revisions on disk.")
        idx = min(max(0, data.get("current_index", len(revisions) - 1)), len(revisions) - 1)
        return DocumentSession(
            doc_id=data["doc_id"],
            filename=data["filename"],
            created_at=data["created_at"],
            updated_at=time.time(),
            original_size_bytes=data["original_size_bytes"],
            was_encrypted=data.get("was_encrypted", False),
            current_index=idx,
            revisions=revisions,
        )
