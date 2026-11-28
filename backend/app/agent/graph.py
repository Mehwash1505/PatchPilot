"""
PatchPilot — LangGraph Multi-Agent Triage Workflow

Graph topology (cyclic):
  log_detective → code_retriever → blast_radius_and_patcher → patch_verifier
                                              ↑________________________________|
                                (conditional: retry if is_valid=False & retry_count < 2)

Streaming: run_triage_stream() yields SSE-formatted JSON strings for all events.
"""
from __future__ import annotations

import ast
import json
import logging
import re
import time
from typing import AsyncGenerator

from langchain_core.messages import HumanMessage, SystemMessage
from langchain_google_genai import ChatGoogleGenerativeAI
from langgraph.graph import END, StateGraph

from app.agent.prompts import (
    LOG_DETECTIVE_SYSTEM,
    PATCH_VERIFIER_SYSTEM,
    build_patcher_messages,
    build_verifier_message,
)
from app.agent.state import TriageState
from app.config import get_settings
from app.rag.code_indexer import get_indexer

logger = logging.getLogger(__name__)

# Node name constants — used as keys in LangGraph and in SSE events
NODE_LOG_DETECTIVE = "log_detective"
NODE_CODE_RETRIEVER = "code_retriever"
NODE_PATCHER = "blast_radius_and_patcher"
NODE_VERIFIER = "patch_verifier"


#Utilities

def _strip_fences(text: str) -> str:
    """Remove markdown code fences that some LLMs wrap their JSON output in."""
    text = text.strip()
    text = re.sub(r"^```(?:json)?\s*\n?", "", text)
    text = re.sub(r"\n?```\s*$", "", text)
    return text.strip()


def _make_llm() -> ChatGoogleGenerativeAI:
    """Create a fresh ChatOpenAI instance from current settings."""
    s = get_settings()
    return ChatGoogleGenerativeAI(
        model=s.GEMINI_MODEL,
        temperature=0.1,
        google_api_key=s.GOOGLE_API_KEY,
    )


# Node 1: log_detective 

async def log_detective(state: TriageState) -> dict:
    """
    SRE Planner node: parse the incident log, extract symbols, generate sub-queries.
    """
    t0 = time.monotonic()
    llm = _make_llm()

    messages = [
        SystemMessage(content=LOG_DETECTIVE_SYSTEM),
        HumanMessage(
            content=f"Parse this production incident and return the JSON triage object:\n\n{state['incident_log']}"
        ),
    ]

    response = await llm.ainvoke(messages)
    parsed = json.loads(_strip_fences(response.content))

    latency_ms = round((time.monotonic() - t0) * 1000, 1)
    timings = {**state.get("node_timings", {}), NODE_LOG_DETECTIVE: latency_ms}

    return {
        "sub_queries": parsed.get("sub_queries", []),
        "suspected_symbols": parsed.get("suspected_symbols", []),
        "node_timings": timings,
    }


# Node 2: code_retriever

async def code_retriever(state: TriageState) -> dict:
    """
    Hybrid search node: queries the FAISS+BM25 index for each sub_query and
    suspected symbol. Deduplicates by chunk_id and returns top-10 unique chunks.
    """
    t0 = time.monotonic()
    indexer = await get_indexer(state["repo_id"])

    if not indexer.is_indexed():
        logger.warning(
            "Repo '%s' is not indexed — proceeding without code context", state["repo_id"]
        )
        latency_ms = round((time.monotonic() - t0) * 1000, 1)
        timings = {**state.get("node_timings", {}), NODE_CODE_RETRIEVER: latency_ms}
        return {"retrieved_chunks": [], "node_timings": timings}

    seen_ids: set[str] = set()
    all_chunks: list[dict] = []

    # Build query list: sub-queries + symbol-based queries (capped at 7 total)
    queries = list(state.get("sub_queries", []))
    for symbol in state.get("suspected_symbols", [])[:3]:
        queries.append(f"function {symbol} definition implementation body")
    queries = queries[:7]

    for query in queries:
        for chunk in indexer.search(query, k=6):
            if chunk.chunk_id not in seen_ids:
                seen_ids.add(chunk.chunk_id)
                all_chunks.append(chunk.to_dict())

    latency_ms = round((time.monotonic() - t0) * 1000, 1)
    timings = {**state.get("node_timings", {}), NODE_CODE_RETRIEVER: latency_ms}

    return {
        "retrieved_chunks": all_chunks[:10],  # Cap at 10 unique chunks
        "node_timings": timings,
    }


#Node 3: blast_radius_and_patcher
async def blast_radius_and_patcher(state: TriageState) -> dict:
    """
    Analysis & patch generation node.
    On retry loops, the prior verifier critique is passed in state["critique"].
    """
    t0 = time.monotonic()
    llm = _make_llm()

    # Build formatted context string from retrieved chunks
    chunks = state.get("retrieved_chunks", [])
    context_parts: list[str] = []
    for chunk in chunks:
        header = (
            f"### {chunk['file_path']} | {chunk['symbol_name']}"
            f" (lines {chunk['start_line']}–{chunk['end_line']})"
        )
        fence = chunk.get("language", "text")
        context_parts.append(f"{header}\n```{fence}\n{chunk['content']}\n```")

    retrieved_context = (
        "\n\n".join(context_parts)
        if context_parts
        else "⚠️ No code context retrieved — analyze from stack trace alone."
    )

    system_prompt, user_message = build_patcher_messages(
        incident_log=state["incident_log"],
        sub_queries=state.get("sub_queries", []),
        suspected_symbols=state.get("suspected_symbols", []),
        retrieved_context=retrieved_context,
        critique=state.get("critique", ""),
    )

    messages = [SystemMessage(content=system_prompt), HumanMessage(content=user_message)]
    response = await llm.ainvoke(messages)
    parsed = json.loads(_strip_fences(response.content))

    latency_ms = round((time.monotonic() - t0) * 1000, 1)
    timings = {**state.get("node_timings", {}), NODE_PATCHER: latency_ms}

    return {
        "root_cause_summary": parsed.get("root_cause_summary", ""),
        "severity": parsed.get("severity", "HIGH"),
        "blast_radius": parsed.get("blast_radius", []),
        "target_file": parsed.get("target_file", ""),
        "original_code": parsed.get("original_code", ""),
        "patched_code": parsed.get("patched_code", ""),
        "unit_test": parsed.get("unit_test", ""),
        "pr_markdown": parsed.get("pr_markdown", ""),
        "critique": "",  # Clear critique after consumption
        "node_timings": timings,
    }


# Node 4: patch_verifier 

async def patch_verifier(state: TriageState) -> dict:
    """
    Self-correction node: validates the patch via AST syntax check + LLM review.
    If invalid and retry budget remains (< 2), sets is_valid=False for retry loop.
    """
    t0 = time.monotonic()
    llm = _make_llm()

    patched_code = state.get("patched_code", "")
    target_file = state.get("target_file", "")
    retry_count = state.get("retry_count", 0)

    #Step 1: Python AST syntax check
    if target_file.endswith(".py") and patched_code.strip():
        try:
            ast.parse(patched_code)
        except SyntaxError as exc:
            critique = (
                f"The patched code has a Python syntax error at line {exc.lineno}: "
                f"{exc.msg}. Rewrite the patch with correct Python syntax before resubmitting."
            )
            latency_ms = round((time.monotonic() - t0) * 1000, 1)
            timings = {**state.get("node_timings", {}), NODE_VERIFIER: latency_ms}
            return {
                "is_valid": False,
                "critique": critique,
                "retry_count": retry_count + 1,
                "node_timings": timings,
            }

    #Step 2: LLM semantic verification
    messages = [
        SystemMessage(content=PATCH_VERIFIER_SYSTEM),
        HumanMessage(
            content=build_verifier_message(
                incident_log=state["incident_log"],
                original_code=state.get("original_code", ""),
                patched_code=patched_code,
                root_cause_summary=state.get("root_cause_summary", ""),
            )
        ),
    ]

    response = await llm.ainvoke(messages)
    parsed = json.loads(_strip_fences(response.content))

    is_valid: bool = bool(parsed.get("is_valid", True))
    critique: str = str(parsed.get("critique", ""))

    latency_ms = round((time.monotonic() - t0) * 1000, 1)
    timings = {**state.get("node_timings", {}), NODE_VERIFIER: latency_ms}

    return {
        "is_valid": is_valid,
        "critique": critique,
        "retry_count": retry_count + 1,
        "node_timings": timings,
    }


#Conditional Edge

def _route_after_verification(state: TriageState) -> str:
    """
    Route back to blast_radius_and_patcher if the patch failed verification
    and we still have retry budget (max 2 attempts).
    Otherwise terminate.
    """
    if not state.get("is_valid", True) and state.get("retry_count", 0) < 2:
        return NODE_PATCHER
    return END


#Graph Construction

def _build_graph() -> StateGraph:
    workflow = StateGraph(TriageState)

    workflow.add_node(NODE_LOG_DETECTIVE, log_detective)
    workflow.add_node(NODE_CODE_RETRIEVER, code_retriever)
    workflow.add_node(NODE_PATCHER, blast_radius_and_patcher)
    workflow.add_node(NODE_VERIFIER, patch_verifier)

    workflow.set_entry_point(NODE_LOG_DETECTIVE)
    workflow.add_edge(NODE_LOG_DETECTIVE, NODE_CODE_RETRIEVER)
    workflow.add_edge(NODE_CODE_RETRIEVER, NODE_PATCHER)
    workflow.add_edge(NODE_PATCHER, NODE_VERIFIER)
    workflow.add_conditional_edges(
        NODE_VERIFIER,
        _route_after_verification,
        {NODE_PATCHER: NODE_PATCHER, END: END},
    )

    return workflow.compile()


_compiled_graph = _build_graph()


# ─── SSE Streaming Interface ──────────────────────────────────────────────────

async def run_triage_stream(
    incident_log: str,
    repo_id: str,
) -> AsyncGenerator[str, None]:
    """
    Execute the full 4-node triage pipeline and yield SSE-formatted JSON strings.

    Event sequence:
      node_start       — emitted when a node begins executing
      node_end         — emitted with latency_ms when a node completes
      verification_loop — emitted when patch_verifier rejects and retries
      triage_result    — emitted after the final successful patcher run
      done             — emitted with total wall-clock time
      error            — emitted if an unrecoverable exception occurs

    Args:
        incident_log: Raw production stack trace / error log.
        repo_id: Code index to search (e.g., "default").

    Yields:
        SSE-formatted strings: "data: {...}\\n\\n"
    """
    total_start = time.monotonic()

    initial_state: TriageState = {
        "incident_log": incident_log,
        "repo_id": repo_id,
        "sub_queries": [],
        "suspected_symbols": [],
        "retrieved_chunks": [],
        "root_cause_summary": "",
        "severity": "HIGH",
        "blast_radius": [],
        "target_file": "",
        "original_code": "",
        "patched_code": "",
        "unit_test": "",
        "pr_markdown": "",
        "is_valid": True,
        "critique": "",
        "retry_count": 0,
        "node_timings": {},
    }

    last_patcher_update: dict = {}

    def _sse(data: dict) -> str:
        return f"data: {json.dumps(data)}\n\n"

    try:
        async for stream_event in _compiled_graph.astream(
            initial_state, stream_mode="updates"
        ):
            for node_name, node_updates in stream_event.items():
                # Skip LangGraph internal keys
                if node_name.startswith("__"):
                    continue

                # ── node_start ─────────────────────────────────────────────────
                yield _sse(
                    {
                        "event": "node_start",
                        "node": node_name,
                        "timestamp": time.time(),
                    }
                )

                # Extract latency recorded by the node itself
                timings: dict = node_updates.get("node_timings", {})
                latency_ms: float = timings.get(node_name, 0.0)

                # ── verification_loop (emit BEFORE node_end) ───────────────────
                if node_name == NODE_VERIFIER:
                    is_valid = node_updates.get("is_valid", True)
                    retry_count = node_updates.get("retry_count", 1)
                    critique = node_updates.get("critique", "")

                    if not is_valid:
                        truncated = (
                            (critique[:300] + "…") if len(critique) > 300 else critique
                        )
                        yield _sse(
                            {
                                "event": "verification_loop",
                                "retry_count": retry_count,
                                "critique": truncated,
                            }
                        )

                # ── Capture patcher result for final triage_result event ────────
                if node_name == NODE_PATCHER:
                    last_patcher_update = dict(node_updates)

                # ── node_end ───────────────────────────────────────────────────
                yield _sse(
                    {
                        "event": "node_end",
                        "node": node_name,
                        "latency_ms": latency_ms,
                    }
                )

        # ── triage_result ──────────────────────────────────────────────────────
        if last_patcher_update:
            triage_payload = {
                "root_cause_summary": last_patcher_update.get("root_cause_summary", ""),
                "severity": last_patcher_update.get("severity", "HIGH"),
                "blast_radius": last_patcher_update.get("blast_radius", []),
                "target_file": last_patcher_update.get("target_file", ""),
                "original_code": last_patcher_update.get("original_code", ""),
                "patched_code": last_patcher_update.get("patched_code", ""),
                "unit_test": last_patcher_update.get("unit_test", ""),
                "pr_markdown": last_patcher_update.get("pr_markdown", ""),
            }
            yield _sse({"event": "triage_result", "payload": triage_payload})

        # ── done ───────────────────────────────────────────────────────────────
        total_ms = round((time.monotonic() - total_start) * 1000, 1)
        yield _sse({"event": "done", "total_ms": total_ms})

    except json.JSONDecodeError as exc:
        logger.error("LLM returned invalid JSON: %s", exc, exc_info=True)
        yield _sse(
            {
                "event": "error",
                "message": (
                    f"The LLM returned malformed JSON: {exc}. "
                    "This can occur with very long stack traces — please try again."
                ),
            }
        )

    except Exception as exc:  # noqa: BLE001
        logger.error("Triage pipeline error: %s", exc, exc_info=True)
        yield _sse({"event": "error", "message": str(exc)})
