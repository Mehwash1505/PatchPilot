"""
PatchPilot — FastAPI Application

Endpoints:
  GET  /health                  Health check + indexed repo list
  POST /api/repo/ingest         Upload & index custom source files (multipart)
  GET  /api/repo/files          List indexed files for a repo_id
  POST /api/triage/stream       Run full triage pipeline — Server-Sent Events
"""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from pathlib import Path
from typing import AsyncGenerator

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from app.agent.graph import run_triage_stream
from app.config import get_settings
from app.rag.code_indexer import get_indexer_sync, list_indexed_repos
from app.schemas import FilesResponse, HealthResponse, IngestResponse, TriageRequest

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s — %(message)s",
    datefmt="%Y-%m-%dT%H:%M:%S",
)
logger = logging.getLogger(__name__)

SUPPORTED_EXTENSIONS = frozenset({".py", ".ts", ".tsx", ".js", ".jsx", ".sql", ".md", ".mdx"})


# ─── Lifespan ─────────────────────────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator:
    """
    Auto-index the sample_repo/ directory on startup.
    This ensures the app works immediately out of the box with no manual setup.
    """
    settings = get_settings()
    sample_repo_path: Path = settings.SAMPLE_REPO_PATH

    if sample_repo_path.exists() and sample_repo_path.is_dir():
        file_tuples: list[tuple[str, str]] = []

        for file_path in sorted(sample_repo_path.rglob("*")):
            if not file_path.is_file():
                continue
            if file_path.suffix.lower() not in SUPPORTED_EXTENSIONS:
                continue
            try:
                content = file_path.read_text(encoding="utf-8", errors="replace")
                file_tuples.append((file_path.name, content))
                logger.info("  → Queued for indexing: %s", file_path.name)
            except OSError as exc:
                logger.warning("  ✗ Could not read %s: %s", file_path, exc)

        if file_tuples:
            indexer = get_indexer_sync("default")
            chunk_count = indexer.ingest(file_tuples)
            logger.info(
                "✅ Auto-indexed sample_repo: %d files, %d chunks → repo_id='default'",
                len(file_tuples),
                chunk_count,
            )
        else:
            logger.warning(
                "⚠️  sample_repo found at %s but contained no supported files",
                sample_repo_path,
            )
    else:
        logger.warning("⚠️  sample_repo not found at %s — skipping auto-index", sample_repo_path)

    yield  # Application runs here


# ─── FastAPI App ──────────────────────────────────────────────────────────────

app = FastAPI(
    title="PatchPilot API",
    description="Autonomous Production Incident Triage & Code Patching War-Room",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ─── Endpoints ────────────────────────────────────────────────────────────────

@app.get("/health", response_model=HealthResponse, tags=["System"])
async def health_check() -> HealthResponse:
    """Return service health status and list of indexed repos."""
    return HealthResponse(indexed_repos=list_indexed_repos())


@app.post("/api/repo/ingest", response_model=IngestResponse, tags=["Repository"])
async def ingest_repo(
    repo_id: str = Form(default="default", description="Identifier for this code index"),
    files: list[UploadFile] = File(..., description="Source files to index"),
) -> IngestResponse:
    """
    Upload and index one or more source files into the named code index.

    Supports: .py, .ts, .tsx, .js, .jsx, .sql, .md, .mdx
    Files with unsupported extensions are skipped with a warning.
    """
    file_tuples: list[tuple[str, str]] = []
    skipped: list[str] = []

    for upload in files:
        filename = upload.filename or "unknown"
        if Path(filename).suffix.lower() not in SUPPORTED_EXTENSIONS:
            skipped.append(filename)
            continue
        raw = await upload.read()
        content = raw.decode("utf-8", errors="replace")
        file_tuples.append((filename, content))

    if not file_tuples:
        raise HTTPException(
            status_code=422,
            detail={
                "error": "No supported files provided",
                "supported_extensions": sorted(SUPPORTED_EXTENSIONS),
                "skipped": skipped,
            },
        )

    indexer = get_indexer_sync(repo_id)
    chunk_count = indexer.ingest(file_tuples)
    file_names = [t[0] for t in file_tuples]

    logger.info(
        "Ingested %d files (%d chunks) into repo '%s'", len(file_tuples), chunk_count, repo_id
    )

    return IngestResponse(
        repo_id=repo_id,
        file_count=len(file_tuples),
        files=file_names,
        message=(
            f"Successfully indexed {len(file_tuples)} file(s) "
            f"({chunk_count} chunks) into repo '{repo_id}'."
            + (f" Skipped (unsupported): {skipped}." if skipped else "")
        ),
    )


@app.get("/api/repo/files", response_model=FilesResponse, tags=["Repository"])
async def get_repo_files(
    repo_id: str = Query(default="default", description="Repository identifier"),
) -> FilesResponse:
    """Return the list of files currently indexed for the given repo_id."""
    indexer = get_indexer_sync(repo_id)
    files = indexer.get_all_files()
    return FilesResponse(
        repo_id=repo_id,
        files=files,
        file_count=len(files),
        is_indexed=indexer.is_indexed(),
    )


@app.post("/api/triage/stream", tags=["Triage"])
async def triage_stream(request: TriageRequest) -> StreamingResponse:
    """
    Run the full 4-node LangGraph triage pipeline and stream progress as SSE.

    Event types (in order):
      node_start        — a pipeline node has begun executing
      node_end          — a node completed; includes latency_ms
      verification_loop — patch failed verification; retrying with critique
      triage_result     — final structured result (TriageResult payload)
      done              — pipeline finished; includes total_ms
      error             — unrecoverable error; pipeline aborted

    Each event is a "data: {json}\\n\\n" SSE message.
    """
    async def _event_generator() -> AsyncGenerator[bytes, None]:
        async for chunk in run_triage_stream(request.incident_log, request.repo_id):
            yield chunk.encode("utf-8")

    return StreamingResponse(
        _event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",  # Disable Nginx buffering for SSE
        },
    )
