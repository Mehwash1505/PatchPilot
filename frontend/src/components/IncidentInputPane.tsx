import { useState } from 'react';
import { AlertTriangle, Zap, ChevronRight, Loader2, Terminal } from 'lucide-react';
import type { IncidentPreset, Severity } from '../types/triage';

// ── Preset Incidents ──────────────────────────────────────────────────────────

const PRESETS: IncidentPreset[] = [
  {
    id: 'double-charge',
    label: 'Double-Charge Bug',
    severity: 'CRITICAL',
    description: 'Duplicate charges on card retry — payment_processor.py',
    log: `CRITICAL: Double charge detected for customer cust_8f3a92b
Traceback (most recent call last):
  File "/app/api/checkout.py", line 143, in post_checkout
    result = process_payment(payment_id, amount, currency, card_token, customer_id)
  File "/app/payment_processor.py", line 67, in process_payment
    session.add(payment)
sqlalchemy.exc.IntegrityError: (sqlite3.IntegrityError) UNIQUE constraint failed: payments.id
[SQL: INSERT INTO payments (id, customer_id, amount, currency, status, created_at) VALUES (?, ?, ?, ?, ?, ?)]
[parameters: ('pay_7x9k2m', 'cust_8f3a92b', 149.99, 'USD', 'pending', '2024-01-15 14:23:11')]

Stripe charge log shows 2x charges of $149.99 on card tok_visa_4242 for order ord_q8p2k1.
Payment ID pay_7x9k2m was submitted twice — network retry on 504 timeout triggered duplicate.
Incident started at 14:23:08 UTC — 847 affected transactions in the last 15 minutes.
Customer support queue: 143 open tickets. Chargeback risk: HIGH.`,
  },
  {
    id: 'webhook-keyerror',
    label: 'Webhook KeyError',
    severity: 'HIGH',
    description: 'Unsafe dict access on optional webhook fields — webhook_handler.py',
    log: `ERROR: Unhandled exception in Stripe webhook processor — service degraded
Traceback (most recent call last):
  File "/app/api/webhooks.py", line 89, in handle_stripe_webhook
    result = handle_webhook_event(raw_body, stripe_signature)
  File "/app/webhook_handler.py", line 78, in handle_webhook_event
    payment_id = data_object["metadata"]["payment_id"]
KeyError: 'metadata'

Event type: payment_intent.succeeded
Event ID: evt_3OKvH2LkdIwHuIn90gCxDfv2
Webhook endpoint: https://api.acme.com/v1/webhooks/stripe

This error is causing all payment_intent.succeeded events to fail silently.
~340 webhooks per hour are being dropped. Payment statuses are stuck in 'pending'.
Stripe will retry each failed webhook 72 times over 3 days before giving up.
Revenue recognition pipeline downstream is also stalled — 1,240 orders unreconciled.`,
  },
  {
    id: 'db-rollback',
    label: 'DB Rollback Missing',
    severity: 'HIGH',
    description: 'Missing session.rollback() on exception — database_models.py',
    log: `ERROR: Database session left in dirty state after failed transaction
Traceback (most recent call last):
  File "/app/payment_processor.py", line 71, in process_payment
    charge_result = gateway.charge(amount, currency, card_token)
  File "/app/payment_processor.py", line 32, in charge
    raise ConnectionError("Gateway timeout after 30s")
ConnectionError: Gateway timeout after 30s

During handling of the above exception, another exception occurred:
  File "/app/database_models.py", line 98, in __exit__
    self._session.close()
sqlalchemy.exc.InvalidRequestError: Can't reconnect until invalid transaction is rolled back.
Previous exception: Gateway timeout after 30s

Downstream effect: All subsequent DB operations on this connection are failing.
Connection pool exhausted — 32/32 connections in invalid state.
Payment service is fully degraded. Health checks failing. PagerDuty P1 open.`,
  },
];

// ── Helpers ───────────────────────────────────────────────────────────────────

const SEVERITY_STYLES: Record<Severity, { bg: string; text: string; border: string }> = {
  CRITICAL: {
    bg: 'rgba(239,68,68,0.1)',
    text: 'var(--accent-crimson)',
    border: 'rgba(239,68,68,0.3)',
  },
  HIGH: {
    bg: 'rgba(245,158,11,0.1)',
    text: 'var(--accent-amber)',
    border: 'rgba(245,158,11,0.3)',
  },
  MEDIUM: {
    bg: 'rgba(99,102,241,0.1)',
    text: 'var(--accent-indigo)',
    border: 'rgba(99,102,241,0.3)',
  },
};

// ── Component ─────────────────────────────────────────────────────────────────

interface IncidentInputPaneProps {
  value: string;
  onChange: (v: string) => void;
  onRun: () => void;
  isStreaming: boolean;
  error: string | null;
}

export default function IncidentInputPane({
  value,
  onChange,
  onRun,
  isStreaming,
  error,
}: IncidentInputPaneProps) {
  const [activePreset, setActivePreset] = useState<string | null>(null);

  const handlePreset = (preset: IncidentPreset) => {
    setActivePreset(preset.id);
    onChange(preset.log);
  };

  return (
    <div className="flex flex-col h-full" style={{ background: 'var(--bg-base)' }}>
      {/* Section header */}
      <div
        className="flex-shrink-0 flex items-center gap-2 px-4 py-3"
        style={{ borderBottom: '1px solid var(--border-hairline)' }}
      >
        <Terminal size={14} style={{ color: 'var(--text-muted)' }} />
        <span
          className="text-xs font-semibold uppercase tracking-widest"
          style={{ color: 'var(--text-muted)', letterSpacing: '0.1em' }}
        >
          Incident Input
        </span>
      </div>

      {/* Presets */}
      <div className="flex-shrink-0 p-3 flex flex-col gap-2">
        <span className="text-xs font-medium px-1 mb-0.5" style={{ color: 'var(--text-muted)' }}>
          One-click presets
        </span>
        {PRESETS.map(preset => {
          const styles = SEVERITY_STYLES[preset.severity];
          const isActive = activePreset === preset.id;
          return (
            <button
              key={preset.id}
              id={`preset-${preset.id}`}
              onClick={() => handlePreset(preset)}
              className="flex items-center gap-3 w-full text-left px-3 py-2.5 rounded-lg transition-all duration-150"
              style={{
                background: isActive ? styles.bg : 'var(--bg-card)',
                border: `1px solid ${isActive ? styles.border : 'var(--border-hairline)'}`,
                cursor: 'pointer',
              }}
              onMouseEnter={e => {
                if (!isActive) {
                  (e.currentTarget as HTMLButtonElement).style.background = 'var(--bg-elevated)';
                  (e.currentTarget as HTMLButtonElement).style.borderColor = 'var(--border-muted)';
                }
              }}
              onMouseLeave={e => {
                if (!isActive) {
                  (e.currentTarget as HTMLButtonElement).style.background = 'var(--bg-card)';
                  (e.currentTarget as HTMLButtonElement).style.borderColor = 'var(--border-hairline)';
                }
              }}
            >
              <span
                className="flex-shrink-0 text-xs font-bold px-1.5 py-0.5 rounded"
                style={{ background: styles.bg, color: styles.text, fontSize: '9px', letterSpacing: '0.08em' }}
              >
                {preset.severity}
              </span>
              <div className="flex-1 min-w-0">
                <div className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                  {preset.label}
                </div>
                <div className="text-xs truncate" style={{ color: 'var(--text-muted)', fontSize: '11px' }}>
                  {preset.description}
                </div>
              </div>
              <ChevronRight size={12} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
            </button>
          );
        })}
      </div>

      {/* Divider */}
      <div
        className="flex-shrink-0 flex items-center gap-3 px-3 pb-2"
        style={{ color: 'var(--text-muted)' }}
      >
        <div className="flex-1" style={{ height: '1px', background: 'var(--border-hairline)' }} />
        <span style={{ fontSize: '10px', fontWeight: 500, letterSpacing: '0.08em' }}>OR PASTE MANUALLY</span>
        <div className="flex-1" style={{ height: '1px', background: 'var(--border-hairline)' }} />
      </div>

      {/* Textarea */}
      <div className="flex-1 px-3 pb-3 flex flex-col min-h-0">
        <textarea
          id="incident-log-input"
          value={value}
          onChange={e => { onChange(e.target.value); setActivePreset(null); }}
          placeholder={"Paste your production stack trace or error log here...\n\nExamples:\n• Python Traceback\n• Java/Node.js stack trace\n• CloudWatch log snippet\n• Datadog alert payload"}
          className="flex-1 w-full resize-none text-xs leading-relaxed p-3 rounded-lg outline-none font-mono"
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-hairline)',
            color: 'var(--text-secondary)',
            minHeight: '180px',
            caretColor: 'var(--accent-indigo)',
            transition: 'border-color 0.15s',
          }}
          onFocus={e => { e.currentTarget.style.borderColor = 'var(--accent-indigo)'; }}
          onBlur={e => { e.currentTarget.style.borderColor = 'var(--border-hairline)'; }}
          disabled={isStreaming}
          spellCheck={false}
        />
      </div>

      {/* Error */}
      {error && (
        <div
          className="flex-shrink-0 mx-3 mb-3 flex items-start gap-2 px-3 py-2.5 rounded-lg animate-fade-up"
          style={{ background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.2)' }}
        >
          <AlertTriangle size={13} style={{ color: 'var(--accent-crimson)', flexShrink: 0, marginTop: '1px' }} />
          <span className="text-xs" style={{ color: 'var(--accent-crimson)', lineHeight: 1.5 }}>
            {error}
          </span>
        </div>
      )}

      {/* Run button */}
      <div className="flex-shrink-0 p-3 pt-0">
        <button
          id="run-triage-btn"
          onClick={onRun}
          disabled={isStreaming || !value.trim()}
          className="w-full flex items-center justify-center gap-2 py-3 rounded-xl font-semibold text-sm transition-all duration-150"
          style={{
            background: isStreaming || !value.trim()
              ? 'var(--bg-elevated)'
              : 'linear-gradient(135deg, #6366F1 0%, #5457E8 100%)',
            color: isStreaming || !value.trim() ? 'var(--text-muted)' : 'white',
            border: `1px solid ${isStreaming || !value.trim() ? 'var(--border-muted)' : 'transparent'}`,
            cursor: isStreaming || !value.trim() ? 'not-allowed' : 'pointer',
            boxShadow: isStreaming || !value.trim() ? 'none' : '0 4px 20px rgba(99,102,241,0.3)',
            letterSpacing: '-0.01em',
          }}
        >
          {isStreaming ? (
            <>
              <Loader2 size={15} className="animate-spin-slow" />
              Triaging…
            </>
          ) : (
            <>
              <Zap size={15} strokeWidth={2.5} />
              Run Autonomous Triage
            </>
          )}
        </button>
      </div>
    </div>
  );
}
