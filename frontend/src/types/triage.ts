// PatchPilot — TypeScript Type Definitions
// Mirrors the backend Pydantic schemas exactly.

export type Severity = 'CRITICAL' | 'HIGH' | 'MEDIUM';

export type NodeStatus = 'pending' | 'running' | 'done' | 'error' | 'retrying';

// ── Core Result ───────────────────────────────────────────────────────────────

export interface TriageResult {
  root_cause_summary: string;
  severity: Severity;
  blast_radius: string[];
  target_file: string;
  original_code: string;
  patched_code: string;
  unit_test: string;
  pr_markdown: string;
}

// ── Agent Node UI Model ───────────────────────────────────────────────────────

export interface AgentNode {
  id: string;
  label: string;
  status: NodeStatus;
  latency_ms: number | null;
  retry_count: number;
}

// Ordered node definitions — drives the pipeline panel rendering
export const AGENT_NODE_DEFS: Readonly<Pick<AgentNode, 'id' | 'label'>[]> = [
  { id: 'log_detective', label: 'Log Detective' },
  { id: 'code_retriever', label: 'Code Retriever' },
  { id: 'blast_radius_and_patcher', label: 'Blast Radius & Patcher' },
  { id: 'patch_verifier', label: 'Patch Verifier' },
] as const;

// ── SSE Event Payloads ────────────────────────────────────────────────────────

export interface NodeStartEvent {
  event: 'node_start';
  node: string;
  timestamp: number;
}

export interface NodeEndEvent {
  event: 'node_end';
  node: string;
  latency_ms: number;
}

export interface VerificationLoopEvent {
  event: 'verification_loop';
  retry_count: number;
  critique: string;
}

export interface TriageResultEvent {
  event: 'triage_result';
  payload: TriageResult;
}

export interface DoneEvent {
  event: 'done';
  total_ms: number;
}

export interface ErrorEvent {
  event: 'error';
  message: string;
}

export type SSEEvent =
  | NodeStartEvent
  | NodeEndEvent
  | VerificationLoopEvent
  | TriageResultEvent
  | DoneEvent
  | ErrorEvent;

// ── API Response Types ────────────────────────────────────────────────────────

export interface FilesResponse {
  repo_id: string;
  files: string[];
  file_count: number;
  is_indexed: boolean;
}

export interface IngestResponse {
  repo_id: string;
  file_count: number;
  files: string[];
  message: string;
}

// ── Incident Presets ──────────────────────────────────────────────────────────

export interface IncidentPreset {
  id: string;
  label: string;
  severity: Severity;
  description: string;
  log: string;
}
