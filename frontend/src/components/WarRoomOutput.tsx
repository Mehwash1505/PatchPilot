import { useState, useCallback } from 'react';
import ReactMarkdown from 'react-markdown';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { vscDarkPlus } from 'react-syntax-highlighter/dist/esm/styles/prism';
import {
  Code2,
  Radiation,
  GitPullRequest,
  Copy,
  Check,
  FileCode,
  AlertTriangle,
  Loader2,
} from 'lucide-react';
import type { TriageResult, Severity } from '../types/triage';

// ── Helpers ───────────────────────────────────────────────────────────────────

const SEVERITY_CONFIG: Record<
  Severity,
  { label: string; bg: string; text: string; border: string; icon: React.ReactNode }
> = {
  CRITICAL: {
    label: 'CRITICAL',
    bg: 'rgba(239,68,68,0.1)',
    text: '#EF4444',
    border: 'rgba(239,68,68,0.3)',
    icon: <AlertTriangle size={12} />,
  },
  HIGH: {
    label: 'HIGH',
    bg: 'rgba(245,158,11,0.1)',
    text: '#F59E0B',
    border: 'rgba(245,158,11,0.3)',
    icon: <AlertTriangle size={12} />,
  },
  MEDIUM: {
    label: 'MEDIUM',
    bg: 'rgba(99,102,241,0.1)',
    text: '#6366F1',
    border: 'rgba(99,102,241,0.3)',
    icon: <AlertTriangle size={12} />,
  },
};

type TabId = 'diff' | 'rootcause' | 'pr';

interface Tab {
  id: TabId;
  label: string;
  icon: React.ReactNode;
}

const TABS: Tab[] = [
  { id: 'diff', label: 'Code Diff & Test', icon: <Code2 size={13} /> },
  { id: 'rootcause', label: 'Root Cause & Blast Radius', icon: <Radiation size={13} /> },
  { id: 'pr', label: 'GitHub PR Draft', icon: <GitPullRequest size={13} /> },
];

// ── Diff Computation ──────────────────────────────────────────────────────────

type DiffLineType = 'context' | 'removed' | 'added';
interface DiffLine {
  type: DiffLineType;
  content: string;
}

function computeUnifiedDiff(original: string, patched: string): DiffLine[] {
  const origLines = original.split('\n');
  const patchLines = patched.split('\n');

  // Find common prefix length
  let prefixLen = 0;
  while (
    prefixLen < origLines.length &&
    prefixLen < patchLines.length &&
    origLines[prefixLen] === patchLines[prefixLen]
  ) {
    prefixLen++;
  }

  // Find common suffix length
  let origSuffixStart = origLines.length;
  let patchSuffixStart = patchLines.length;
  while (
    origSuffixStart > prefixLen &&
    patchSuffixStart > prefixLen &&
    origLines[origSuffixStart - 1] === patchLines[patchSuffixStart - 1]
  ) {
    origSuffixStart--;
    patchSuffixStart--;
  }

  const result: DiffLine[] = [];
  const contextWindow = 3;

  // Context before changes
  const ctxBefore = Math.max(0, prefixLen - contextWindow);
  for (let i = ctxBefore; i < prefixLen; i++) {
    result.push({ type: 'context', content: origLines[i] });
  }

  // Removed lines
  for (let i = prefixLen; i < origSuffixStart; i++) {
    result.push({ type: 'removed', content: origLines[i] });
  }

  // Added lines
  for (let i = prefixLen; i < patchSuffixStart; i++) {
    result.push({ type: 'added', content: patchLines[i] });
  }

  // Context after changes
  const ctxAfter = Math.min(origLines.length, origSuffixStart + contextWindow);
  for (let i = origSuffixStart; i < ctxAfter; i++) {
    result.push({ type: 'context', content: origLines[i] });
  }

  if (result.length === 0) {
    // No visible diff — return full context
    return patchLines.slice(0, 40).map(l => ({ type: 'context', content: l }));
  }

  return result;
}

function toPatchFormat(original: string, patched: string, targetFile: string): string {
  const diff = computeUnifiedDiff(original, patched);
  const header = `--- a/${targetFile}\n+++ b/${targetFile}\n@@ -1 +1 @@`;
  const body = diff
    .map(line => {
      if (line.type === 'removed') return `- ${line.content}`;
      if (line.type === 'added') return `+ ${line.content}`;
      return `  ${line.content}`;
    })
    .join('\n');
  return `${header}\n${body}`;
}

// ── Copy Button ───────────────────────────────────────────────────────────────

function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = useCallback(async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [text]);

  return (
    <button
      onClick={handleCopy}
      className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-all duration-150"
      style={{
        background: copied ? 'rgba(16,185,129,0.1)' : 'var(--bg-elevated)',
        color: copied ? 'var(--accent-emerald)' : 'var(--text-secondary)',
        border: `1px solid ${copied ? 'rgba(16,185,129,0.3)' : 'var(--border-hairline)'}`,
        cursor: 'pointer',
      }}
    >
      {copied ? <Check size={12} /> : <Copy size={12} />}
      {copied ? 'Copied!' : label}
    </button>
  );
}

// ── Diff Viewer ───────────────────────────────────────────────────────────────

function DiffViewer({ original, patched }: { original: string; patched: string }) {
  const diffLines = computeUnifiedDiff(original, patched);

  return (
    <div
      className="rounded-xl overflow-hidden font-mono text-xs"
      style={{ background: '#0D1117', border: '1px solid var(--border-hairline)' }}
    >
      {/* Header bar */}
      <div
        className="flex items-center justify-between px-4 py-2"
        style={{ background: 'var(--bg-elevated)', borderBottom: '1px solid var(--border-hairline)' }}
      >
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full" style={{ background: 'var(--accent-crimson)', display: 'inline-block' }} />
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>removed</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full" style={{ background: 'var(--accent-emerald)', display: 'inline-block' }} />
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>added</span>
          </div>
        </div>
        <span className="text-xs" style={{ color: 'var(--text-muted)' }}>unified diff</span>
      </div>

      {/* Diff lines */}
      <div className="overflow-x-auto overflow-y-auto" style={{ maxHeight: '340px' }}>
        <table className="w-full border-collapse" style={{ tableLayout: 'fixed' }}>
          <tbody>
            {diffLines.map((line, i) => (
              <tr
                key={i}
                className={`diff-${line.type}`}
                style={{ lineHeight: '1.6' }}
              >
                <td
                  className="select-none text-right pr-3 pl-3"
                  style={{
                    width: '28px',
                    color: 'var(--text-muted)',
                    fontSize: '10px',
                    userSelect: 'none',
                    verticalAlign: 'top',
                    paddingTop: '2px',
                  }}
                >
                  {line.type === 'removed' ? '−' : line.type === 'added' ? '+' : ' '}
                </td>
                <td
                  className="pl-1 pr-4"
                  style={{
                    color:
                      line.type === 'removed'
                        ? '#FDA4A4'
                        : line.type === 'added'
                          ? '#6EE7B7'
                          : '#8B949E',
                    whiteSpace: 'pre',
                    paddingTop: '2px',
                    paddingBottom: '2px',
                    fontSize: '11.5px',
                  }}
                >
                  {line.content || ' '}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── Tab: Code Diff & Unit Test ────────────────────────────────────────────────

function CodeDiffTab({ result }: { result: TriageResult }) {
  return (
    <div className="flex flex-col gap-5">
      <div>
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-xs font-semibold uppercase tracking-widest" style={{ color: 'var(--text-muted)', letterSpacing: '0.08em' }}>
            Patch Diff
          </h3>
          <div className="flex gap-2">
            <CopyButton
              text={toPatchFormat(result.original_code, result.patched_code, result.target_file)}
              label="Copy .patch"
            />
            <CopyButton text={result.patched_code} label="Copy fix" />
          </div>
        </div>
        <DiffViewer original={result.original_code} patched={result.patched_code} />
      </div>

      <div>
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-xs font-semibold uppercase tracking-widest" style={{ color: 'var(--text-muted)', letterSpacing: '0.08em' }}>
            Generated Unit Test
          </h3>
          <CopyButton text={result.unit_test} label="Copy test" />
        </div>
        <SyntaxHighlighter
          language="python"
          style={vscDarkPlus}
          customStyle={{
            borderRadius: '12px',
            border: '1px solid var(--border-hairline)',
            fontSize: '11.5px',
            lineHeight: '1.6',
            margin: 0,
            maxHeight: '300px',
          }}
          wrapLines
          wrapLongLines
        >
          {result.unit_test}
        </SyntaxHighlighter>
      </div>
    </div>
  );
}

// ── Tab: Root Cause & Blast Radius ────────────────────────────────────────────

function RootCauseTab({ result }: { result: TriageResult }) {
  const severity = SEVERITY_CONFIG[result.severity];

  return (
    <div className="flex flex-col gap-5">
      {/* Severity + file */}
      <div className="flex items-center gap-3 flex-wrap">
        <div
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold"
          style={{ background: severity.bg, color: severity.text, border: `1px solid ${severity.border}` }}
        >
          {severity.icon}
          {severity.label}
        </div>
        <div
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-full font-mono text-xs"
          style={{
            background: 'var(--bg-elevated)',
            color: 'var(--text-secondary)',
            border: '1px solid var(--border-hairline)',
          }}
        >
          <FileCode size={11} />
          {result.target_file}
        </div>
      </div>

      {/* Root cause */}
      <div>
        <h3
          className="text-xs font-semibold uppercase tracking-widest mb-2"
          style={{ color: 'var(--text-muted)', letterSpacing: '0.08em' }}
        >
          Root Cause
        </h3>
        <p
          className="text-sm leading-relaxed p-4 rounded-xl"
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-hairline)',
            color: 'var(--text-secondary)',
            lineHeight: '1.7',
          }}
        >
          {result.root_cause_summary}
        </p>
      </div>

      {/* Blast radius */}
      <div>
        <h3
          className="text-xs font-semibold uppercase tracking-widest mb-2"
          style={{ color: 'var(--text-muted)', letterSpacing: '0.08em' }}
        >
          Blast Radius
        </h3>
        <div className="flex flex-wrap gap-2">
          {result.blast_radius.map((item, i) => (
            <span
              key={i}
              className="px-3 py-1.5 rounded-lg text-xs font-medium"
              style={{
                background: 'rgba(239,68,68,0.06)',
                color: 'var(--accent-crimson)',
                border: '1px solid rgba(239,68,68,0.15)',
              }}
            >
              {item}
            </span>
          ))}
          {result.blast_radius.length === 0 && (
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              No downstream blast radius identified
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Tab: PR Draft ─────────────────────────────────────────────────────────────

function PRDraftTab({ result }: { result: TriageResult }) {
  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <div />
        <CopyButton text={result.pr_markdown} label="Copy PR" />
      </div>
      <div
        className="prose-dark p-5 rounded-xl overflow-y-auto"
        style={{
          background: 'var(--bg-card)',
          border: '1px solid var(--border-hairline)',
          maxHeight: '480px',
        }}
      >
        <ReactMarkdown>{result.pr_markdown}</ReactMarkdown>
      </div>
    </div>
  );
}

// ── Main Component ────────────────────────────────────────────────────────────

interface WarRoomOutputProps {
  result: TriageResult | null;
  isStreaming: boolean;
}

export default function WarRoomOutput({ result, isStreaming }: WarRoomOutputProps) {
  const [activeTab, setActiveTab] = useState<TabId>('diff');

  if (!result && !isStreaming) {
    return (
      <div
        className="flex flex-col items-center justify-center h-full gap-4"
        style={{ background: 'var(--bg-base)' }}
      >
        <div
          className="w-16 h-16 rounded-2xl flex items-center justify-center"
          style={{
            background: 'linear-gradient(135deg, rgba(99,102,241,0.1), rgba(99,102,241,0.05))',
            border: '1px solid rgba(99,102,241,0.2)',
          }}
        >
          <Code2 size={28} style={{ color: 'rgba(99,102,241,0.5)' }} />
        </div>
        <div className="text-center">
          <p className="font-semibold text-sm" style={{ color: 'var(--text-secondary)' }}>
            Triage results will appear here
          </p>
          <p className="text-xs mt-1.5" style={{ color: 'var(--text-muted)', maxWidth: '260px', lineHeight: 1.6 }}>
            Paste a stack trace and click "Run Autonomous Triage" to begin
          </p>
        </div>
      </div>
    );
  }

  if (isStreaming && !result) {
    return (
      <div
        className="flex flex-col items-center justify-center h-full gap-4"
        style={{ background: 'var(--bg-base)' }}
      >
        <div className="relative">
          <div
            className="w-16 h-16 rounded-2xl flex items-center justify-center animate-glow-pulse"
            style={{
              background: 'linear-gradient(135deg, rgba(99,102,241,0.15), rgba(99,102,241,0.08))',
              border: '1px solid rgba(99,102,241,0.3)',
            }}
          >
            <Loader2 size={28} className="animate-spin-slow" style={{ color: 'var(--accent-indigo)' }} />
          </div>
        </div>
        <div className="text-center">
          <p className="font-semibold text-sm" style={{ color: 'var(--text-secondary)' }}>
            Autonomous triage in progress…
          </p>
          <p className="text-xs mt-1.5" style={{ color: 'var(--text-muted)' }}>
            Parsing incident · Retrieving code · Generating patch
          </p>
        </div>
      </div>
    );
  }

  if (!result) return null;

  const severity = SEVERITY_CONFIG[result.severity];

  return (
    <div className="flex flex-col h-full" style={{ background: 'var(--bg-base)' }}>
      {/* Result header */}
      <div
        className="flex-shrink-0 flex items-center justify-between px-5 py-3 animate-fade-up"
        style={{ borderBottom: '1px solid var(--border-hairline)', background: 'var(--bg-card)' }}
      >
        <div className="flex items-center gap-3">
          <div
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold"
            style={{ background: severity.bg, color: severity.text, border: `1px solid ${severity.border}` }}
          >
            {severity.label}
          </div>
          <div
            className="flex items-center gap-1.5 font-mono text-xs px-2.5 py-1 rounded-lg"
            style={{
              background: 'var(--bg-elevated)',
              color: 'var(--text-secondary)',
              border: '1px solid var(--border-hairline)',
            }}
          >
            <FileCode size={11} />
            {result.target_file}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <CopyButton
            text={toPatchFormat(result.original_code, result.patched_code, result.target_file)}
            label="Copy .patch"
          />
          <CopyButton text={result.pr_markdown} label="Copy PR" />
        </div>
      </div>

      {/* Tabs */}
      <div
        className="flex-shrink-0 flex items-center gap-0.5 px-5 pt-3"
        style={{ borderBottom: '1px solid var(--border-hairline)', background: 'var(--bg-base)' }}
      >
        {TABS.map(tab => (
          <button
            key={tab.id}
            id={`tab-${tab.id}`}
            onClick={() => setActiveTab(tab.id)}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-t-lg text-xs font-medium transition-all duration-150"
            style={{
              background: activeTab === tab.id ? 'var(--bg-card)' : 'transparent',
              color:
                activeTab === tab.id ? 'var(--text-primary)' : 'var(--text-muted)',
              borderBottom: activeTab === tab.id ? '2px solid var(--accent-indigo)' : '2px solid transparent',
              cursor: 'pointer',
              border: 'none',
              outline: 'none',
              marginBottom: '-1px',
            }}
          >
            {tab.icon}
            {tab.label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      <div
        className="flex-1 overflow-y-auto p-5 animate-fade-up"
        style={{ background: 'var(--bg-base)' }}
      >
        {activeTab === 'diff' && <CodeDiffTab result={result} />}
        {activeTab === 'rootcause' && <RootCauseTab result={result} />}
        {activeTab === 'pr' && <PRDraftTab result={result} />}
      </div>
    </div>
  );
}
