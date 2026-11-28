# PatchPilot 🛡️

**Autonomous Production Incident Triage & Code Patching War-Room**

PatchPilot is a full-stack AI application that autonomously triages production incidents. Paste a stack trace → a 4-node LangGraph agent parses it, retrieves the buggy code via hybrid FAISS+BM25 search, generates a patch + unit test + GitHub PR draft, self-verifies via AST check, and streams every step live to the UI.

---

## Quick Start

### Prerequisites
- Docker & Docker Compose
- An OpenAI API key

### 1. Clone & Configure

```bash
git clone <repo-url>
cd PatchPilot
cp .env.example .env
# Edit .env and set OPENAI_API_KEY=sk-...
```

### 2. Build & Run

```bash
docker-compose up --build
```

Navigate to **http://localhost:5173**

The app auto-indexes the sample payment microservice on startup — no manual setup required.

---

## Architecture

```
┌───────────────────────────────────────────────────────────────┐
│                        PatchPilot UI                          │
│  Left: Incident Input │ Center: Results │ Right: Agent Live   │
└──────────────────────────────┬────────────────────────────────┘
                               │ POST /api/triage/stream (SSE)
┌──────────────────────────────▼────────────────────────────────┐
│                      FastAPI Backend                          │
│                                                               │
│  ┌─────────────────────────────────────────────────────────┐  │
│  │              LangGraph StateGraph                        │  │
│  │                                                          │  │
│  │  log_detective → code_retriever → blast_radius_patcher  │  │
│  │                                          ↓              │  │
│  │                                    patch_verifier       │  │
│  │                                     ↙ (retry < 2)      │  │
│  │                              blast_radius_patcher ←─────┘  │
│  └─────────────────────────────────────────────────────────┘  │
│                                                               │
│  ┌─────────────────────┐  ┌──────────────────────────────┐   │
│  │   FAISS Dense Index │  │  BM25 Keyword Index          │   │
│  │  (text-embedding-3) │  │  (rank_bm25 Okapi)           │   │
│  └──────────┬──────────┘  └──────────────┬───────────────┘   │
│             └─────────── RRF Fusion ──────┘                   │
└───────────────────────────────────────────────────────────────┘
```

## LangGraph Agent Nodes

| Node | Role |
|------|------|
| `log_detective` | SRE planner: parses stack traces, extracts symbols & sub-queries |
| `code_retriever` | Hybrid FAISS+BM25 search with Reciprocal Rank Fusion |
| `blast_radius_and_patcher` | Generates root cause, patch, unit test, and PR draft |
| `patch_verifier` | AST syntax check + LLM review; loops back if invalid (max 2 retries) |

## Demo Incidents

Three one-click presets demonstrate real bugs in the sample payment microservice:

| Preset | File | Bug | Severity |
|--------|------|-----|----------|
| Double-Charge Bug | `payment_processor.py` | Missing idempotency check | CRITICAL |
| Webhook KeyError | `webhook_handler.py` | Unsafe dict access on optional fields | HIGH |
| DB Rollback Missing | `database_models.py` | Missing `session.rollback()` in exception path | HIGH |

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/health` | Health check + indexed repo list |
| `POST` | `/api/repo/ingest` | Upload & index custom source files |
| `GET` | `/api/repo/files` | List indexed files for a repo |
| `POST` | `/api/triage/stream` | SSE stream: run full triage pipeline |

## Tech Stack

- **Backend**: Python 3.11, FastAPI, LangGraph 0.2, LangChain, FAISS, BM25
- **Frontend**: React 18, Vite, TypeScript, Tailwind CSS, Lucide Icons
- **LLM**: OpenAI `gpt-4o-mini` (configurable via `.env`)
- **DevOps**: Multi-stage Dockerfiles, Docker Compose
