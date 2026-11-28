"""
PatchPilot — Hybrid Code Indexer
Combines FAISS dense vector search with BM25 keyword search,
merged via Reciprocal Rank Fusion (RRF) for superior code retrieval.

Supports code-aware chunking for:
  .py   — AST-level function/class boundaries
  .ts   — Regex-based top-level declaration detection
  .js   — Regex-based top-level declaration detection
  .sql  — Semicolon-delimited statement splitting
  .md   — Heading-section splitting
  *     — Generic line-based overlapping windows
"""
from __future__ import annotations

import ast
import hashlib
import logging
import re
from pathlib import Path
from typing import Any, Optional

import numpy as np
from langchain_google_genai import GoogleGenerativeAIEmbeddings
from rank_bm25 import BM25Okapi
import faiss

from app.config import get_settings

logger = logging.getLogger(__name__)


# ─── Data Model ───────────────────────────────────────────────────────────────

class CodeChunk:
    """A single chunk of source code with rich metadata."""

    __slots__ = (
        "content",
        "file_path",
        "language",
        "symbol_name",
        "start_line",
        "end_line",
        "chunk_id",
    )

    def __init__(
        self,
        content: str,
        file_path: str,
        language: str,
        symbol_name: str = "",
        start_line: int = 0,
        end_line: int = 0,
    ) -> None:
        self.content = content
        self.file_path = file_path
        self.language = language
        self.symbol_name = symbol_name
        self.start_line = start_line
        self.end_line = end_line
        # Deterministic ID based on location + content fingerprint
        self.chunk_id = hashlib.md5(
            f"{file_path}:{start_line}:{end_line}:{content[:64]}".encode()
        ).hexdigest()

    def to_dict(self) -> dict[str, Any]:
        return {
            "content": self.content,
            "file_path": self.file_path,
            "language": self.language,
            "symbol_name": self.symbol_name,
            "start_line": self.start_line,
            "end_line": self.end_line,
            "chunk_id": self.chunk_id,
        }

    def __repr__(self) -> str:
        return (
            f"<CodeChunk {self.file_path}:{self.start_line}-{self.end_line}"
            f" [{self.symbol_name}]>"
        )


# ─── Language Detection ───────────────────────────────────────────────────────

_EXT_TO_LANG: dict[str, str] = {
    ".py": "python",
    ".ts": "typescript",
    ".tsx": "typescript",
    ".js": "javascript",
    ".jsx": "javascript",
    ".sql": "sql",
    ".md": "markdown",
    ".mdx": "markdown",
}


def detect_language(file_path: str) -> str:
    """Return the language identifier for a file based on its extension."""
    return _EXT_TO_LANG.get(Path(file_path).suffix.lower(), "text")


# ─── Python Chunker (AST-based) ───────────────────────────────────────────────

def _chunk_python(content: str, file_path: str) -> list[CodeChunk]:
    """
    Split Python source into chunks at function and class definition boundaries.
    Uses ast.parse for precise boundary detection; falls back to generic chunking
    if the file has syntax errors (e.g., Python 2 syntax in a Python 3 codebase).
    """
    lines = content.splitlines()

    try:
        tree = ast.parse(content)
    except SyntaxError:
        logger.debug("AST parse failed for %s — falling back to generic chunking", file_path)
        return _chunk_generic(content, file_path, "python")

    # Collect only top-level and class-body definitions (avoid nested closures)
    top_level: list[ast.AST] = [
        node
        for node in ast.walk(tree)
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))
        and hasattr(node, "lineno")
    ]

    if not top_level:
        return [
            CodeChunk(
                content=content,
                file_path=file_path,
                language="python",
                symbol_name="<module>",
                start_line=1,
                end_line=len(lines),
            )
        ]

    top_level.sort(key=lambda n: n.lineno)  # type: ignore[attr-defined]
    chunks: list[CodeChunk] = []

    # Module-level code before the first definition
    first_start = top_level[0].lineno  # type: ignore[attr-defined]
    if first_start > 1:
        header = "\n".join(lines[: first_start - 1]).strip()
        if header:
            chunks.append(
                CodeChunk(
                    content=header,
                    file_path=file_path,
                    language="python",
                    symbol_name="<module_header>",
                    start_line=1,
                    end_line=first_start - 1,
                )
            )

    for i, node in enumerate(top_level):
        start = node.lineno  # type: ignore[attr-defined]
        end = top_level[i + 1].lineno - 1 if i + 1 < len(top_level) else len(lines)  # type: ignore[attr-defined]
        body = "\n".join(lines[start - 1 : end]).strip()

        if not body:
            continue

        node_name = getattr(node, "name", "<anonymous>")
        prefix = "class " if isinstance(node, ast.ClassDef) else "def "
        chunks.append(
            CodeChunk(
                content=body,
                file_path=file_path,
                language="python",
                symbol_name=f"{prefix}{node_name}",
                start_line=start,
                end_line=end,
            )
        )

    return chunks or _chunk_generic(content, file_path, "python")


# ─── TypeScript / JavaScript Chunker (Regex-based) ────────────────────────────

# Matches top-level function declarations, arrow function exports, and class defs
_TS_DECL_RE = re.compile(
    r"^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\s+\w+|class\s+\w+)"
    r"|^(?:export\s+)?(?:const|let|var)\s+\w+\s*[:=]\s*(?:async\s*)?\(",
    re.MULTILINE,
)


def _chunk_typescript_js(content: str, file_path: str, language: str) -> list[CodeChunk]:
    """
    Split TypeScript/JavaScript using regex to locate top-level declarations.
    Captures function/class declarations and const arrow-function exports.
    """
    lines = content.splitlines()
    matches = list(_TS_DECL_RE.finditer(content))

    if not matches:
        return _chunk_generic(content, file_path, language)

    # Map byte offsets → 1-indexed line numbers
    line_offsets: list[int] = [0]
    for line in lines:
        line_offsets.append(line_offsets[-1] + len(line) + 1)

    def _offset_to_line(offset: int) -> int:
        lo, hi = 0, len(line_offsets) - 1
        while lo < hi:
            mid = (lo + hi + 1) // 2
            if line_offsets[mid] <= offset:
                lo = mid
            else:
                hi = mid - 1
        return lo + 1  # 1-indexed

    boundary_lines = [_offset_to_line(m.start()) for m in matches]
    boundary_lines.append(len(lines) + 1)

    chunks: list[CodeChunk] = []
    for i, (match, start_line) in enumerate(zip(matches, boundary_lines[:-1])):
        end_line = boundary_lines[i + 1] - 1
        body = "\n".join(lines[start_line - 1 : end_line]).strip()
        if not body:
            continue

        sym_match = re.search(r"(?:function|class|const|let|var)\s+(\w+)", match.group())
        symbol_name = sym_match.group(1) if sym_match else f"block_{i + 1}"

        chunks.append(
            CodeChunk(
                content=body,
                file_path=file_path,
                language=language,
                symbol_name=symbol_name,
                start_line=start_line,
                end_line=end_line,
            )
        )

    return chunks or _chunk_generic(content, file_path, language)


# ─── SQL Chunker ──────────────────────────────────────────────────────────────

def _chunk_sql(content: str, file_path: str) -> list[CodeChunk]:
    """Split SQL source at semicolons, keeping the delimiter in each chunk."""
    statements = [s.strip() for s in content.split(";") if s.strip()]
    chunks: list[CodeChunk] = []
    current_line = 1

    for stmt in statements:
        line_count = stmt.count("\n") + 1
        words = stmt.strip().split()
        symbol_name = " ".join(words[:2]).upper() if len(words) >= 2 else words[0].upper() if words else "STMT"

        chunks.append(
            CodeChunk(
                content=stmt + ";",
                file_path=file_path,
                language="sql",
                symbol_name=symbol_name,
                start_line=current_line,
                end_line=current_line + line_count - 1,
            )
        )
        current_line += line_count

    return chunks or _chunk_generic(content, file_path, "sql")


# ─── Markdown Chunker ─────────────────────────────────────────────────────────

_MD_HEADING_RE = re.compile(r"^#{1,3}\s+.+", re.MULTILINE)


def _chunk_markdown(content: str, file_path: str) -> list[CodeChunk]:
    """Split Markdown at H1–H3 headings. Each heading and its body is one chunk."""
    lines = content.splitlines()
    matches = list(_MD_HEADING_RE.finditer(content))

    if not matches:
        return [
            CodeChunk(
                content=content,
                file_path=file_path,
                language="markdown",
                symbol_name="<document>",
                start_line=1,
                end_line=len(lines),
            )
        ]

    # Build cumulative byte offsets per line
    line_offsets = [0]
    for line in lines:
        line_offsets.append(line_offsets[-1] + len(line) + 1)

    def _offset_to_line(offset: int) -> int:
        for i, start in enumerate(line_offsets):
            if start > offset:
                return i
        return len(lines) + 1

    boundary_lines = [_offset_to_line(m.start()) for m in matches]
    boundary_lines.append(len(lines) + 1)

    chunks: list[CodeChunk] = []
    for i, (match, start_line) in enumerate(zip(matches, boundary_lines[:-1])):
        end_line = boundary_lines[i + 1] - 1
        body = "\n".join(lines[start_line - 1 : end_line]).strip()
        if not body:
            continue
        symbol_name = match.group().lstrip("# ").strip()
        chunks.append(
            CodeChunk(
                content=body,
                file_path=file_path,
                language="markdown",
                symbol_name=symbol_name,
                start_line=start_line,
                end_line=end_line,
            )
        )

    return chunks


# ─── Generic Chunker (fallback) ───────────────────────────────────────────────

def _chunk_generic(
    content: str,
    file_path: str,
    language: str,
    chunk_lines: int = 60,
    overlap: int = 8,
) -> list[CodeChunk]:
    """
    Sliding-window line-based chunker for unrecognized file types.
    Uses a 8-line overlap between adjacent chunks to preserve context.
    """
    lines = content.splitlines()
    if not lines:
        return []

    chunks: list[CodeChunk] = []
    step = chunk_lines - overlap
    block = 0

    for i in range(0, len(lines), step):
        window = lines[i : i + chunk_lines]
        body = "\n".join(window).strip()
        if body:
            chunks.append(
                CodeChunk(
                    content=body,
                    file_path=file_path,
                    language=language,
                    symbol_name=f"block_{block + 1}",
                    start_line=i + 1,
                    end_line=min(i + chunk_lines, len(lines)),
                )
            )
        block += 1

    return chunks


# ─── Routing ──────────────────────────────────────────────────────────────────

def chunk_file(file_path: str, content: str) -> list[CodeChunk]:
    """Route a file to the appropriate language-aware chunker."""
    language = detect_language(file_path)
    if language == "python":
        return _chunk_python(content, file_path)
    elif language in ("typescript", "javascript"):
        return _chunk_typescript_js(content, file_path, language)
    elif language == "sql":
        return _chunk_sql(content, file_path)
    elif language == "markdown":
        return _chunk_markdown(content, file_path)
    else:
        return _chunk_generic(content, file_path, language)


# ─── CodeIndexer ──────────────────────────────────────────────────────────────

class CodeIndexer:
    """
    Hybrid Code Indexer: FAISS dense search + BM25 keyword search.
    Results are merged using Reciprocal Rank Fusion (RRF).

    RRF score = Σ 1 / (rank_i + 60)
    The constant 60 is taken from the original Cormack et al. 2009 paper.
    """

    def __init__(self) -> None:
        settings = get_settings()
        self._embeddings = GoogleGenerativeAIEmbeddings(
            model=settings.GEMINI_EMBEDDING_MODEL,
            google_api_key=settings.GOOGLE_API_KEY,
        )
        self._chunks: list[CodeChunk] = []
        self._faiss_index: Optional[faiss.Index] = None
        self._bm25: Optional[BM25Okapi] = None
        self._indexed_files: list[str] = []
        self._is_indexed: bool = False

    # ── Indexing ──────────────────────────────────────────────────────────────

    def ingest(self, files: list[tuple[str, str]]) -> int:
        """
        Ingest a list of (filename, content) pairs.

        Steps:
          1. Chunk each file with the language-appropriate chunker.
          2. Tokenize all chunks and build a BM25Okapi index.
          3. Embed all chunk contents via OpenAI and build a FAISS flat L2 index.

        Returns:
            Total number of chunks indexed.
        """
        all_chunks: list[CodeChunk] = []
        file_names: list[str] = []

        for file_path, content in files:
            if not content.strip():
                continue
            new_chunks = chunk_file(file_path, content)
            all_chunks.extend(new_chunks)
            if file_path not in file_names:
                file_names.append(file_path)

        if not all_chunks:
            logger.warning("ingest() received no content — index unchanged")
            return 0

        self._chunks = all_chunks
        self._indexed_files = file_names

        # BM25 index — tokenize by whitespace (fast, language-agnostic)
        corpus = [chunk.content.lower().split() for chunk in self._chunks]
        self._bm25 = BM25Okapi(corpus)

        # FAISS index — embed all chunks in one batched API call
        texts = [chunk.content for chunk in self._chunks]
        logger.info("Embedding %d chunks via OpenAI (%s)…", len(texts), get_settings().GEMINI_EMBEDDING_MODEL)
        embeddings = self._embeddings.embed_documents(texts)
        matrix = np.array(embeddings, dtype=np.float32)

        dimension = matrix.shape[1]
        self._faiss_index = faiss.IndexFlatL2(dimension)
        self._faiss_index.add(matrix)  # type: ignore[arg-type]

        self._is_indexed = True
        logger.info(
            "Index ready: %d chunks from %d files",
            len(self._chunks),
            len(self._indexed_files),
        )
        return len(self._chunks)

    # ── Search ────────────────────────────────────────────────────────────────

    def search(self, query: str, k: int = 8) -> list[CodeChunk]:
        """
        Hybrid search using FAISS dense retrieval + BM25 keyword retrieval,
        merged via Reciprocal Rank Fusion (RRF).

        Args:
            query: Natural language or code query string.
            k: Number of results to return after fusion.

        Returns:
            List of CodeChunk objects ordered by RRF score (best first).
        """
        if not self._is_indexed or not self._chunks:
            return []

        rrf_constant = 60  # Standard RRF constant (Cormack et al., 2009)
        candidate_k = min(k * 3, len(self._chunks))
        rrf_scores: dict[str, float] = {}

        # ── FAISS Dense Search ────────────────────────────────────────────────
        query_vec = np.array(
            [self._embeddings.embed_query(query)], dtype=np.float32
        )
        _, faiss_indices = self._faiss_index.search(query_vec, candidate_k)  # type: ignore[union-attr]

        for rank, idx in enumerate(faiss_indices[0]):
            if idx < 0 or idx >= len(self._chunks):
                continue
            cid = self._chunks[idx].chunk_id
            rrf_scores[cid] = rrf_scores.get(cid, 0.0) + 1.0 / (rank + 1 + rrf_constant)

        # ── BM25 Keyword Search ───────────────────────────────────────────────
        bm25_raw = self._bm25.get_scores(query.lower().split())  # type: ignore[union-attr]
        bm25_ranked = np.argsort(bm25_raw)[::-1][:candidate_k]

        for rank, idx in enumerate(bm25_ranked):
            if bm25_raw[idx] <= 0:
                break  # Remaining scores are zero — no keyword match
            cid = self._chunks[idx].chunk_id
            rrf_scores[cid] = rrf_scores.get(cid, 0.0) + 1.0 / (rank + 1 + rrf_constant)

        # ── Merge & Return ────────────────────────────────────────────────────
        sorted_ids = sorted(rrf_scores, key=rrf_scores.__getitem__, reverse=True)
        id_map = {chunk.chunk_id: chunk for chunk in self._chunks}
        return [id_map[cid] for cid in sorted_ids[:k] if cid in id_map]

    # ── Metadata ──────────────────────────────────────────────────────────────

    def get_all_files(self) -> list[str]:
        """Return the list of file paths that have been indexed."""
        return list(self._indexed_files)

    def is_indexed(self) -> bool:
        """Return True if the indexer has been populated with at least one file."""
        return self._is_indexed


# ─── Global Registry ──────────────────────────────────────────────────────────

_registry: dict[str, CodeIndexer] = {}


def get_indexer_sync(repo_id: str) -> CodeIndexer:
    """
    Get or create the CodeIndexer for the given repo_id (synchronous, for startup).
    Thread-safe for single-threaded startup use; protected by GIL for dict writes.
    """
    if repo_id not in _registry:
        _registry[repo_id] = CodeIndexer()
    return _registry[repo_id]


async def get_indexer(repo_id: str) -> CodeIndexer:
    """Async-compatible wrapper — returns the same singleton as get_indexer_sync."""
    return get_indexer_sync(repo_id)


def list_indexed_repos() -> list[str]:
    """Return all repo_ids that have been successfully indexed."""
    return [rid for rid, indexer in _registry.items() if indexer.is_indexed()]
