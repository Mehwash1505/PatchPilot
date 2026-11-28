import { Shield, Database, Plus } from 'lucide-react';

interface HeaderProps {
  fileCount: number;
  isIndexed: boolean;
  onIndexClick: () => void;
}

export default function Header({ fileCount, isIndexed, onIndexClick }: HeaderProps) {
  return (
    <header
      className="flex-shrink-0 flex items-center justify-between px-6"
      style={{
        height: '56px',
        background: 'var(--bg-card)',
        borderBottom: '1px solid var(--border-hairline)',
      }}
    >
      {/* Brand */}
      <div className="flex items-center gap-2.5">
        <div
          className="flex items-center justify-center rounded-lg"
          style={{
            width: '32px',
            height: '32px',
            background: 'linear-gradient(135deg, #6366F1 0%, #4F46E5 100%)',
            boxShadow: '0 0 12px rgba(99,102,241,0.3)',
          }}
        >
          <Shield size={16} color="white" strokeWidth={2.5} />
        </div>
        <div className="flex items-baseline gap-1.5">
          <span
            className="font-bold tracking-tight"
            style={{ fontSize: '17px', color: 'var(--text-primary)', letterSpacing: '-0.02em' }}
          >
            PatchPilot
          </span>
          <span
            className="text-xs font-medium px-1.5 py-0.5 rounded"
            style={{
              background: 'rgba(99,102,241,0.15)',
              color: 'var(--accent-indigo)',
              fontSize: '10px',
              letterSpacing: '0.08em',
            }}
          >
            WAR ROOM
          </span>
        </div>
      </div>

      {/* Center — Repo Status */}
      <div className="flex items-center gap-2">
        <div
          className="flex items-center gap-2 px-3 py-1.5 rounded-lg"
          style={{ background: 'var(--bg-elevated)', border: '1px solid var(--border-hairline)' }}
        >
          <Database size={12} style={{ color: isIndexed ? 'var(--accent-emerald)' : 'var(--text-muted)' }} />
          {isIndexed ? (
            <>
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{ background: 'var(--accent-emerald)', display: 'inline-block' }}
              />
              <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                <span style={{ color: 'var(--accent-emerald)', fontFamily: 'var(--font-mono)' }}>
                  {fileCount}
                </span>
                {' '}files indexed
              </span>
            </>
          ) : (
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              No index loaded
            </span>
          )}
        </div>
      </div>

      {/* Right — Action */}
      <button
        id="index-codebase-btn"
        onClick={onIndexClick}
        className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium transition-all duration-150"
        style={{
          background: 'var(--accent-indigo)',
          color: 'white',
          border: 'none',
          cursor: 'pointer',
          fontSize: '13px',
          letterSpacing: '-0.01em',
        }}
        onMouseEnter={e => {
          (e.currentTarget as HTMLButtonElement).style.background = '#5457E8';
          (e.currentTarget as HTMLButtonElement).style.boxShadow = '0 0 16px rgba(99,102,241,0.35)';
        }}
        onMouseLeave={e => {
          (e.currentTarget as HTMLButtonElement).style.background = 'var(--accent-indigo)';
          (e.currentTarget as HTMLButtonElement).style.boxShadow = 'none';
        }}
      >
        <Plus size={14} strokeWidth={2.5} />
        Index Codebase
      </button>
    </header>
  );
}
