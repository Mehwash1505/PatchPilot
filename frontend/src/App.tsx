import { useState, useEffect, useCallback } from 'react';
import Header from './components/Header';
import IncidentInputPane from './components/IncidentInputPane';
import WarRoomOutput from './components/WarRoomOutput';
import AgentPipelinePanel from './components/AgentPipelinePanel';
import RepoUploadModal from './components/RepoUploadModal';
import {
  AGENT_NODE_DEFS,
  type AgentNode,
  type FilesResponse,
  type SSEEvent,
  type TriageResult,
} from './types/triage';

const API_BASE = (import.meta as unknown as { env: Record<string, string> }).env.VITE_API_URL || '';

function buildInitialNodes(): AgentNode[] {
  return AGENT_NODE_DEFS.map(def => ({
    id: def.id,
    label: def.label,
    status: 'pending',
    latency_ms: null,
    retry_count: 0,
  }));
}

export default function App() {
  const [incidentLog, setIncidentLog] = useState('');
  const [repoId] = useState('default');
  const [fileCount, setFileCount] = useState(0);
  const [isIndexed, setIsIndexed] = useState(false);

  const [nodes, setNodes] = useState<AgentNode[]>(buildInitialNodes);
  const [isStreaming, setIsStreaming] = useState(false);
  const [totalMs, setTotalMs] = useState<number | null>(null);
  const [result, setResult] = useState<TriageResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showUploadModal, setShowUploadModal] = useState(false);

  const fetchRepoStatus = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/repo/files?repo_id=${encodeURIComponent(repoId)}`);
      if (res.ok) {
        const data: FilesResponse = await res.json();
        setFileCount(data.file_count);
        setIsIndexed(data.is_indexed);
      }
    } catch {
      // Backend may still be booting
    }
  }, [repoId]);

  useEffect(() => {
    fetchRepoStatus();
  }, [fetchRepoStatus]);

  const handleRunTriage = async () => {
    if (!incidentLog.trim() || isStreaming) return;

    setIsStreaming(true);
    setError(null);
    setResult(null);
    setTotalMs(null);
    setNodes(buildInitialNodes());

    try {
      const response = await fetch(`${API_BASE}/api/triage/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ incident_log: incidentLog, repo_id: repoId }),
      });

      if (!response.ok || !response.body) {
        throw new Error(`Server error (${response.status})`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() || '';

        for (const part of parts) {
          const line = part.trim();
          if (!line.startsWith('data:')) continue;
          const jsonStr = line.slice(5).trim();
          if (!jsonStr) continue;

          const evt: SSEEvent = JSON.parse(jsonStr);

          if (evt.event === 'node_start') {
            setNodes(prev =>
              prev.map(n =>
                n.id === evt.node ? { ...n, status: 'running' } : n
              )
            );
          } else if (evt.event === 'node_end') {
            setNodes(prev =>
              prev.map(n =>
                n.id === evt.node
                  ? { ...n, status: 'done', latency_ms: evt.latency_ms }
                  : n
              )
            );
          } else if (evt.event === 'verification_loop') {
            setNodes(prev =>
              prev.map(n =>
                n.id === 'blast_radius_and_patcher'
                  ? { ...n, status: 'retrying', retry_count: evt.retry_count }
                  : n
              )
            );
          } else if (evt.event === 'triage_result') {
            setResult(evt.payload);
          } else if (evt.event === 'done') {
            setTotalMs(evt.total_ms);
          } else if (evt.event === 'error') {
            setError(evt.message);
            setNodes(prev =>
              prev.map(n => (n.status === 'running' ? { ...n, status: 'error' } : n))
            );
          }
        }
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Triage stream failed');
    } finally {
      setIsStreaming(false);
    }
  };

  return (
    <div className="flex flex-col h-full w-full overflow-hidden">
      <Header
        fileCount={fileCount}
        isIndexed={isIndexed}
        onIndexClick={() => setShowUploadModal(true)}
      />

      <main className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Column — 30% */}
        <section
          className="h-full overflow-hidden"
          style={{ width: '30%', borderRight: '1px solid var(--border-hairline)' }}
        >
          <IncidentInputPane
            value={incidentLog}
            onChange={setIncidentLog}
            onRun={handleRunTriage}
            isStreaming={isStreaming}
            error={error}
          />
        </section>

        {/* Center Column — 45% */}
        <section
          className="h-full overflow-hidden"
          style={{ width: '45%', borderRight: '1px solid var(--border-hairline)' }}
        >
          <WarRoomOutput result={result} isStreaming={isStreaming} />
        </section>

        {/* Right Column — 25% */}
        <section className="h-full overflow-hidden" style={{ width: '25%' }}>
          <AgentPipelinePanel nodes={nodes} isStreaming={isStreaming} totalMs={totalMs} />
        </section>
      </main>

      <RepoUploadModal
        isOpen={showUploadModal}
        onClose={() => setShowUploadModal(false)}
        onSuccess={() => fetchRepoStatus()}
      />
    </div>
  );
}