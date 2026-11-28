import { CheckCircle2, Circle, Loader2, AlertCircle, RefreshCw, Activity } from 'lucide-react';
import type { AgentNode, NodeStatus } from '../types/triage';

// ── Status Icon ───────────────────────────────────────────────────────────────

function StatusIcon({ status }: { status: NodeStatus }) {
  switch (status) {
    case 'pending':
      return <Circle size={16} style={{ color: 'var(--text-muted)' }} />;
    case 'running':
      return (
        <Loader2
          size={16}
          className="animate-spin-slow"
          style={{ color: 'var(--accent-indigo)' }}
        />
      );
    case 'done':
      return <CheckCircle2 size={16} style={{ color: 'var(--accent-emerald)' }} />;
    case 'retrying':
      return (
        <RefreshCw
          size={16}
          className="animate-spin-slow"
          style={{ color: 'var(--accent-amber)' }}
        />
      );
    case 'error':
      return <AlertCircle size={16} style={{ color: 'var(--accent-crimson)' }} />;
  }
}

// ── Status-based card styling ─────────────────────────────────────────────────

function nodeCardStyle(status: NodeStatus): React.CSSProperties {
  const base: React.CSSProperties = {
    background: 'var(--bg-card)',
    border: '1px solid var(--border-hairline)',
    borderRadius: '10px',
    padding: '12px 14px',
    transition: 'all 0.2s ease',
  };

  if (status === 'running') {
    return {
      ...base,
      background: 'rgba(99,102,241,0.06)',
      borderColor: 'rgba(99,102,241,0.3)',
      boxShadow: '0 0 12px rgba(99,102,241,0.12)',
    };
  }
  if (status === 'done') {
    return { ...base, background: 'rgba(16,185,129,0.04)', borderColor: 'rgba(16,185,129,0.2)' };
  }
  if (status === 'retrying') {
    return {
      ...base,
      background: 'rgba(245,158,11,0.06)',
      borderColor: 'rgba(245,158,11,0.3)',
      boxShadow: '0 0 12px rgba(245,158,11,0.12)',
    };
  }
  if (status === 'error') {
    return { ...base, background: 'rgba(239,68,68,0.04)', borderColor: 'rgba(239,68,68,0.2)' };
  }
  return base;
}

// ── Node Row ──────────────────────────────────────────────────────────────────

function NodeRow({ node }: { node: AgentNode }) {
  const isAnimated = node.status === 'running' || node.status === 'retrying';

  return (
    <div
      style={nodeCardStyle(node.status)}
      className={isAnimated ? 'animate-slide-in-right' : ''}
    >
      <div className="flex items-center gap-3">
        <div className="flex-shrink-0">
          <StatusIcon status={node.status} />
        </div>

        <div className="flex-1 min-w-0">
          <div
            className="text-xs font-semibold truncate"
            style={{
              color:
                node.status === 'pending'
                  ? 'var(--text-muted)'
                  : node.status === 'running'
                    ? 'var(--accent-indigo)'
                    : node.status === 'retrying'
                      ? 'var(--accent-amber)'
                      : node.status === 'done'
                        ? 'var(--text-primary)'
                        : 'var(--accent-crimson)',
              letterSpacing: '-0.01em',
            }}
          >
            {node.label}
          </div>

          {/* Status label */}
          <div className="text-xs mt-0.5" style={{ color: 'var(--text-muted)', fontSize: '10px' }}>
            {node.status === 'pending' && 'Waiting…'}
            {node.status === 'running' && 'Executing…'}
            {node.status === 'done' && 'Complete'}
            {node.status === 'retrying' && `Retry #${node.retry_count}`}
            {node.status === 'error' && 'Failed'}
          </div>
        </div>

        {/* Latency badge */}
        <div className="flex-shrink-0">
          {node.latency_ms !== null ? (
            <span
              className="text-xs font-mono px-2 py-0.5 rounded"
              style={{
                background: 'var(--bg-elevated)',
                color: 'var(--text-secondary)',
                fontSize: '10px',
                fontWeight: 600,
                border: '1px solid var(--border-hairline)',
              }}
            >
              {node.latency_ms < 1000
                ? `${Math.round(node.latency_ms)}ms`
                : `${(node.latency_ms / 1000).toFixed(1)}s`}
            </span>
          ) : node.status === 'running' || node.status === 'retrying' ? (
            <span className="flex gap-0.5">
              {[0, 1, 2].map(i => (
                <span
                  key={i}
                  className="rounded-full animate-pulse-dot"
                  style={{
                    width: '4px',
                    height: '4px',
                    background: node.status === 'retrying' ? 'var(--accent-amber)' : 'var(--accent-indigo)',
                    animationDelay: `${i * 0.2}s`,
                    display: 'inline-block',
                  }}
                />
              ))}
            </span>
          ) : null}
        </div>
      </div>

      {/* Retry badge (for patcher during self-correction) */}
      {node.status === 'retrying' && node.retry_count > 0 && (
        <div
          className="mt-2 flex items-center gap-1.5 px-2 py-1 rounded"
          style={{ background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(245,158,11,0.2)' }}
        >
          <RefreshCw size={9} style={{ color: 'var(--accent-amber)' }} />
          <span style={{ fontSize: '10px', color: 'var(--accent-amber)', fontWeight: 600 }}>
            Self-correcting — attempt {node.retry_count + 1} of 3
          </span>
        </div>
      )}
    </div>
  );
}

// ── Main Component ────────────────────────────────────────────────────────────

interface AgentPipelinePanelProps {
  nodes: AgentNode[];
  isStreaming: boolean;
  totalMs: number | null;
}

export default function AgentPipelinePanel({
  nodes,
  isStreaming,
  totalMs,
}: AgentPipelinePanelProps) {
  return (
    <div
      className="flex flex-col h-full"
      style={{ background: 'var(--bg-base)' }}
    >
      {/* Panel header */}
      <div
        className="flex-shrink-0 flex items-center gap-2 px-4 py-3"
        style={{ borderBottom: '1px solid var(--border-hairline)' }}
      >
        <Activity size={14} style={{ color: 'var(--text-muted)' }} />
        <span
          className="text-xs font-semibold uppercase tracking-widest"
          style={{ color: 'var(--text-muted)', letterSpacing: '0.1em' }}
        >
          Agent Telemetry
        </span>
        {isStreaming && (
          <span
            className="ml-auto flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-medium animate-fade-up"
            style={{
              background: 'rgba(99,102,241,0.12)',
              color: 'var(--accent-indigo)',
              fontSize: '10px',
            }}
          >
            <span
              className="w-1.5 h-1.5 rounded-full animate-pulse-dot"
              style={{ background: 'var(--accent-indigo)', display: 'inline-block' }}
            />
            LIVE
          </span>
        )}
      </div>

      {/* Node timeline */}
      <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-2">
        {nodes.map((node, index) => (
          <div key={node.id} className="relative">
            <NodeRow node={node} />

            {/* Connector line between nodes */}
            {index < nodes.length - 1 && (
              <div
                className="mx-auto"
                style={{
                  width: '1px',
                  height: '10px',
                  background: 'var(--border-hairline)',
                  marginTop: '2px',
                  marginBottom: '2px',
                  marginLeft: '23px',
                }}
              />
            )}
          </div>
        ))}

        {/* Total time */}
        {totalMs !== null && (
          <div
            className="mt-2 flex items-center justify-between px-3 py-2.5 rounded-lg animate-fade-up"
            style={{ background: 'var(--bg-card)', border: '1px solid var(--border-hairline)' }}
          >
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Total triage time
            </span>
            <span
              className="font-mono text-xs font-bold"
              style={{ color: 'var(--accent-emerald)' }}
            >
              {totalMs < 1000
                ? `${Math.round(totalMs)}ms`
                : `${(totalMs / 1000).toFixed(1)}s`}
            </span>
          </div>
        )}

        {/* Idle state */}
        {!isStreaming && totalMs === null && (
          <div
            className="flex flex-col items-center justify-center gap-2 py-8 text-center"
          >
            <div
              className="w-10 h-10 rounded-full flex items-center justify-center"
              style={{ background: 'var(--bg-card)', border: '1px solid var(--border-hairline)' }}
            >
              <Activity size={16} style={{ color: 'var(--text-muted)' }} />
            </div>
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Pipeline idle
            </span>
            <span style={{ fontSize: '11px', color: 'var(--text-muted)', maxWidth: '140px', lineHeight: 1.5 }}>
              Run triage to see live node execution
            </span>
          </div>
        )}
      </div>

      {/* Footer — Legend */}
      <div
        className="flex-shrink-0 p-3 pt-2 flex flex-col gap-1.5"
        style={{ borderTop: '1px solid var(--border-hairline)' }}
      >
        <span style={{ fontSize: '10px', color: 'var(--text-muted)', fontWeight: 600, letterSpacing: '0.08em' }}>
          LEGEND
        </span>
        {[
          { color: 'var(--accent-indigo)', label: 'Running' },
          { color: 'var(--accent-emerald)', label: 'Complete' },
          { color: 'var(--accent-amber)', label: 'Self-Correcting' },
          { color: 'var(--accent-crimson)', label: 'Error' },
        ].map(item => (
          <div key={item.label} className="flex items-center gap-2">
            <div
              className="rounded-full flex-shrink-0"
              style={{ width: '6px', height: '6px', background: item.color }}
            />
            <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>{item.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
