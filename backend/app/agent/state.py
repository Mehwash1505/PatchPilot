"""
PatchPilot — LangGraph TypedDict State
Shared state object threaded through all 4 agent nodes.
"""
from __future__ import annotations

from typing import Any, TypedDict


class TriageState(TypedDict):
    # ── Input ──────────────────────────────────────────────────────────────────
    incident_log: str           # Raw stack trace / error log from the user
    repo_id: str                # Code index to search (default = "default")

    # ── log_detective outputs ──────────────────────────────────────────────────
    sub_queries: list[str]              # Targeted search queries for the code index
    suspected_symbols: list[str]        # Function/class names extracted from trace

    # ── code_retriever outputs ─────────────────────────────────────────────────
    retrieved_chunks: list[dict[str, Any]]  # CodeChunk.to_dict() records

    # ── blast_radius_and_patcher outputs ──────────────────────────────────────
    root_cause_summary: str
    severity: str               # "CRITICAL" | "HIGH" | "MEDIUM"
    blast_radius: list[str]     # Affected endpoints / models / services
    target_file: str            # Primary file with the bug
    original_code: str          # Verbatim buggy code block
    patched_code: str           # Corrected code block
    unit_test: str              # pytest test validating the fix
    pr_markdown: str            # GitHub PR description

    # ── patch_verifier outputs ─────────────────────────────────────────────────
    is_valid: bool              # Whether the patch passed verification
    critique: str               # Detailed critique if is_valid=False
    retry_count: int            # Number of patcher→verifier cycles so far

    # ── Telemetry ──────────────────────────────────────────────────────────────
    node_timings: dict[str, float]  # node_name → latency_ms
