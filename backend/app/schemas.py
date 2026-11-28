"""
PatchPilot — Pydantic v2 Schemas
Covers all API request/response models and SSE event payloads.
"""
from __future__ import annotations

import time
from typing import Literal

from pydantic import BaseModel, Field


# ─── API Request Models ───────────────────────────────────────────────────────

class TriageRequest(BaseModel):
    """Request body for POST /api/triage/stream"""
    incident_log: str = Field(
        ...,
        min_length=10,
        description="Raw production stack trace or error log to triage",
    )
    repo_id: str = Field(
        default="default",
        description="Code index identifier to search for relevant files",
    )


# ─── Core Result Model ────────────────────────────────────────────────────────

class TriageResult(BaseModel):
    """Fully-structured output from the blast_radius_and_patcher node."""
    root_cause_summary: str = Field(..., description="2–4 sentence technical root cause explanation")
    severity: Literal["CRITICAL", "HIGH", "MEDIUM"] = Field(..., description="Incident severity level")
    blast_radius: list[str] = Field(..., description="Affected endpoints, models, queues, or services")
    target_file: str = Field(..., description="Primary file containing the bug")
    original_code: str = Field(..., description="Verbatim buggy code block from retrieved context")
    patched_code: str = Field(..., description="Complete corrected replacement for original_code")
    unit_test: str = Field(..., description="Complete pytest module validating the fix")
    pr_markdown: str = Field(..., description="GitHub Pull Request body in Markdown")


# ─── SSE Event Payloads ───────────────────────────────────────────────────────

class NodeStartEvent(BaseModel):
    event: Literal["node_start"] = "node_start"
    node: str
    timestamp: float = Field(default_factory=time.time)


class NodeEndEvent(BaseModel):
    event: Literal["node_end"] = "node_end"
    node: str
    latency_ms: float


class VerificationLoopEvent(BaseModel):
    event: Literal["verification_loop"] = "verification_loop"
    retry_count: int
    critique: str


class TriageResultEvent(BaseModel):
    event: Literal["triage_result"] = "triage_result"
    payload: TriageResult


class DoneEvent(BaseModel):
    event: Literal["done"] = "done"
    total_ms: float


class ErrorEvent(BaseModel):
    event: Literal["error"] = "error"
    message: str


# ─── API Response Models ──────────────────────────────────────────────────────

class IngestResponse(BaseModel):
    repo_id: str
    file_count: int
    files: list[str]
    message: str


class FilesResponse(BaseModel):
    repo_id: str
    files: list[str]
    file_count: int
    is_indexed: bool


class HealthResponse(BaseModel):
    status: Literal["ok"] = "ok"
    indexed_repos: list[str]
