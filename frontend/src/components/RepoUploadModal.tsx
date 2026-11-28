import { useState, useRef } from 'react';
import { X, Upload, FileCode, Trash2, CheckCircle2, AlertTriangle, Loader2 } from 'lucide-react';
import type { IngestResponse } from '../types/triage';

const API_BASE = (import.meta as unknown as { env: Record<string, string> }).env.VITE_API_URL || '';

interface RepoUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (res: IngestResponse) => void;
}

const ACCEPTED_EXTS = ['.py', '.ts', '.tsx', '.js', '.jsx', '.sql', '.md', '.mdx'];

export default function RepoUploadModal({ isOpen, onClose, onSuccess }: RepoUploadModalProps) {
  const [files, setFiles] = useState<File[]>([]);
  const [repoId, setRepoId] = useState('default');
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const addFiles = (incoming: FileList | null) => {
    if (!incoming) return;
    setError(null);
    setSuccessMsg(null);
    const valid: File[] = [];
    Array.from(incoming).forEach(f => {
      if (ACCEPTED_EXTS.some(ext => f.name.toLowerCase().endsWith(ext))) {
        valid.push(f);
      }
    });
    if (valid.length === 0) {
      setError(`Unsupported file type. Allowed: ${ACCEPTED_EXTS.join(', ')}`);
      return;
    }
    setFiles(prev => [...prev, ...valid]);
  };

  const removeFile = (idx: number) => {
    setFiles(prev => prev.filter((_, i) => i !== idx));
  };

  const handleUpload = async () => {
    if (files.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append('repo_id', repoId.trim() || 'default');
      files.forEach(f => formData.append('files', f));

      const res = await fetch(`${API_BASE}/api/repo/ingest`, {
        method: 'POST',
        body: formData,
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData?.detail?.error || `Upload failed (${res.status})`);
      }
      const data: IngestResponse = await res.json();
      setSuccessMsg(data.message);
      setFiles([]);
      onSuccess(data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to upload files');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(4px)' }}
    >
      <div
        className="w-full max-w-lg rounded-2xl overflow-hidden animate-fade-up"
        style={{ background: 'var(--bg-card)', border: '1px solid var(--border-muted)' }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between px-5 py-4"
          style={{ borderBottom: '1px solid var(--border-hairline)' }}
        >
          <div className="flex items-center gap-2">
            <Upload size={16} style={{ color: 'var(--accent-indigo)' }} />
            <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              Index Repository Files
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg"
            style={{ color: 'var(--text-muted)', background: 'transparent', border: 'none', cursor: 'pointer' }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 flex flex-col gap-4">
          <div>
            <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
              Target Index ID
            </label>
            <input
              type="text"
              value={repoId}
              onChange={e => setRepoId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg text-xs font-mono outline-none"
              style={{
                background: 'var(--bg-base)',
                border: '1px solid var(--border-hairline)',
                color: 'var(--text-primary)',
              }}
            />
          </div>

          {/* Drop zone */}
          <div
            onDragOver={e => e.preventDefault()}
            onDrop={e => {
              e.preventDefault();
              addFiles(e.dataTransfer.files);
            }}
            onClick={() => inputRef.current?.click()}
            className="flex flex-col items-center justify-center gap-2 p-6 rounded-xl text-center cursor-pointer transition-colors"
            style={{
              background: 'var(--bg-base)',
              border: '1px dashed var(--border-muted)',
            }}
          >
            <Upload size={22} style={{ color: 'var(--accent-indigo)' }} />
            <p className="text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
              Click to browse or drag & drop source files
            </p>
            <p className="text-xs" style={{ color: 'var(--text-muted)', fontSize: '11px' }}>
              Supports {ACCEPTED_EXTS.join(', ')}
            </p>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept={ACCEPTED_EXTS.join(',')}
              onChange={e => addFiles(e.target.files)}
              className="hidden"
            />
          </div>

          {/* Selected files */}
          {files.length > 0 && (
            <div className="flex flex-col gap-1.5 max-h-36 overflow-y-auto">
              {files.map((f, i) => (
                <div
                  key={`${f.name}-${i}`}
                  className="flex items-center justify-between px-3 py-2 rounded-lg text-xs"
                  style={{ background: 'var(--bg-elevated)', border: '1px solid var(--border-hairline)' }}
                >
                  <div className="flex items-center gap-2 truncate">
                    <FileCode size={13} style={{ color: 'var(--accent-indigo)' }} />
                    <span className="font-mono truncate" style={{ color: 'var(--text-primary)' }}>
                      {f.name}
                    </span>
                  </div>
                  <button
                    onClick={() => removeFile(i)}
                    style={{ color: 'var(--text-muted)', background: 'transparent', border: 'none', cursor: 'pointer' }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {error && (
            <div
              className="flex items-center gap-2 px-3 py-2 rounded-lg text-xs"
              style={{ background: 'rgba(239,68,68,0.1)', color: 'var(--accent-crimson)' }}
            >
              <AlertTriangle size={14} />
              <span>{error}</span>
            </div>
          )}

          {successMsg && (
            <div
              className="flex items-center gap-2 px-3 py-2 rounded-lg text-xs"
              style={{ background: 'rgba(16,185,129,0.1)', color: 'var(--accent-emerald)' }}
            >
              <CheckCircle2 size={14} />
              <span>{successMsg}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-end gap-2 px-5 py-3.5"
          style={{ borderTop: '1px solid var(--border-hairline)', background: 'var(--bg-base)' }}
        >
          <button
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg text-xs font-medium"
            style={{
              background: 'var(--bg-elevated)',
              color: 'var(--text-secondary)',
              border: '1px solid var(--border-hairline)',
              cursor: 'pointer',
            }}
          >
            Close
          </button>
          <button
            onClick={handleUpload}
            disabled={uploading || files.length === 0}
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold"
            style={{
              background: uploading || files.length === 0 ? 'var(--bg-elevated)' : 'var(--accent-indigo)',
              color: uploading || files.length === 0 ? 'var(--text-muted)' : 'white',
              border: 'none',
              cursor: uploading || files.length === 0 ? 'not-allowed' : 'pointer',
            }}
          >
            {uploading && <Loader2 size={13} className="animate-spin-slow" />}
            {uploading ? 'Indexing…' : `Index ${files.length || ''} File${files.length === 1 ? '' : 's'}`}
          </button>
        </div>
      </div>
    </div>
  );
}