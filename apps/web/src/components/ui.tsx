import React, { useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, Check, Copy, Loader2, X } from './icons';
import { statusTone, titleCase } from '../lib/format';

export { Select, MultiSelect, Combobox } from './Select';

export function Button({ children, variant = 'secondary', size = 'md', loading, className = '', ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-ghost' | 'subtle'; size?: 'sm' | 'md' | 'lg'; loading?: boolean;
}) {
  return (
    <button type="button" {...rest} disabled={rest.disabled || loading} className={`btn btn-${variant} btn-${size} ${className}`}>
      {loading ? <Loader2 size={14} className="spin" /> : null}
      {children}
    </button>
  );
}

export function Card({ title, subtitle, actions, children, className = '', pad = true }: {
  title?: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string; pad?: boolean;
}) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) ? (
        <header className="card-head">
          <div className="card-head-text">
            {title ? <h3 className="card-title">{title}</h3> : null}
            {subtitle ? <div className="card-sub">{subtitle}</div> : null}
          </div>
          {actions ? <div className="card-actions">{actions}</div> : null}
        </header>
      ) : null}
      <div className={pad ? 'card-body' : 'card-body card-body-flush'}>{children}</div>
    </section>
  );
}

export function Badge({ children, tone = 'muted', className = '', title }: { children: React.ReactNode; tone?: 'ok' | 'warn' | 'bad' | 'info' | 'muted' | 'running' | 'accent'; className?: string; title?: string }) {
  return <span className={`badge badge-${tone} ${className}`} title={title}>{children}</span>;
}

export function StatusBadge({ status, label }: { status?: string | null; label?: string }) {
  const tone = statusTone(status);
  return (
    <span className={`badge badge-${tone} badge-status`}>
      {tone === 'running' ? <span className="pulse-dot" /> : null}
      {label ?? titleCase(status ?? 'unknown')}
    </span>
  );
}

export function Field({ label, hint, error, children, required, className = '' }: {
  label?: React.ReactNode; hint?: React.ReactNode; error?: string | null; children: React.ReactNode; required?: boolean; className?: string;
}) {
  return (
    <label className={`field ${className}`}>
      {label ? <span className="field-label">{label}{required ? <span className="req" aria-hidden="true"> *</span> : null}</span> : null}
      {children}
      {hint ? <span className="field-hint">{hint}</span> : null}
      {error ? <span className="field-error" role="alert">{error}</span> : null}
    </label>
  );
}

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(function Input({ className = '', ...rest }, ref) {
  return <input ref={ref} {...rest} className={`input ${className}`} />;
});

export const TextArea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(function TextArea({ className = '', ...rest }, ref) {
  return <textarea ref={ref} {...rest} className={`input textarea ${className}`} />;
});

export function Toggle({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: React.ReactNode; hint?: React.ReactNode; disabled?: boolean }) {
  return (
    <label className={`toggle-row ${disabled ? 'disabled' : ''}`}>
      <button type="button" role="switch" aria-checked={checked} disabled={disabled} className={`toggle ${checked ? 'on' : ''}`} onClick={() => onChange(!checked)}>
        <span className="toggle-knob" />
      </button>
      {label || hint ? <span className="toggle-text"><span className="toggle-label">{label}</span>{hint ? <span className="field-hint">{hint}</span> : null}</span> : null}
    </label>
  );
}

export function Modal({ open, onClose, title, subtitle, children, footer, wide, xwide }: {
  open: boolean; onClose: () => void; title: React.ReactNode; subtitle?: React.ReactNode; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean; xwide?: boolean;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<Element | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    restoreRef.current = document.activeElement;
    const t = setTimeout(() => {
      const panel = panelRef.current;
      const first = panel?.querySelector<HTMLElement>('[data-autofocus], .modal-body input:not([type=hidden]):not([disabled]), .modal-body textarea:not([disabled]), .modal-body select:not([disabled]), .modal-body button:not([disabled])')
        ?? panel?.querySelector<HTMLElement>('.modal-foot button:not([disabled]), .modal-head button:not([disabled])');
      (first ?? panel)?.focus();
    }, 30);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCloseRef.current(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      clearTimeout(t);
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
      if (restoreRef.current instanceof HTMLElement) restoreRef.current.focus();
    };
  }, [open]);
  if (!open) return null;
  return (
    <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={panelRef} tabIndex={-1} className={`modal ${wide ? 'modal-wide' : ''} ${xwide ? 'modal-xwide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="modal-head">
          <div className="modal-head-text"><h2 id={titleId}>{title}</h2>{subtitle ? <p className="modal-sub">{subtitle}</p> : null}</div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close dialog"><X size={18} /></button>
        </header>
        <div className="modal-body">{children}</div>
        {footer ? <footer className="modal-foot">{footer}</footer> : null}
      </div>
    </div>
  );
}

export function EmptyState({ icon, title, text, action }: { icon?: React.ReactNode; title: string; text?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="empty">
      {icon ? <div className="empty-icon">{icon}</div> : null}
      <div className="empty-title">{title}</div>
      {text ? <div className="empty-text">{text}</div> : null}
      {action ? <div className="empty-action">{action}</div> : null}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return <div className="spinner-row" role="status"><Loader2 size={18} className="spin" /><span>{label ?? 'Loading…'}</span></div>;
}

export function ErrorBanner({ error, onRetry }: { error?: string | null; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <div className="banner banner-error" role="alert">
      <AlertTriangle size={16} />
      <div className="banner-text">{error}</div>
      {onRetry ? <Button size="sm" variant="secondary" onClick={onRetry}>Retry</Button> : null}
    </div>
  );
}

export function InfoBanner({ children, tone = 'info' }: { children: React.ReactNode; tone?: 'info' | 'warn' | 'ok' }) {
  return <div className={`banner banner-${tone}`}>{children}</div>;
}

export interface TabDef { id: string; label: React.ReactNode; count?: number }
export function Tabs({ tabs, active, onChange }: { tabs: TabDef[]; active: string; onChange: (id: string) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map(t => (
        <button key={t.id} type="button" role="tab" aria-selected={active === t.id} className={`tab ${active === t.id ? 'active' : ''}`} onClick={() => onChange(t.id)}>
          {t.label}{typeof t.count === 'number' ? <span className="tab-count">{t.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: React.ReactNode; hint?: React.ReactNode; tone?: 'ok' | 'warn' | 'bad' }) {
  return (
    <div className={`stat ${tone ? `stat-${tone}` : ''}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {hint ? <div className="stat-hint">{hint}</div> : null}
    </div>
  );
}

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button size="sm" variant="ghost" onClick={async () => {
      try { await navigator.clipboard.writeText(text); } catch { /* clipboard unavailable */ }
      setDone(true); setTimeout(() => setDone(false), 1600);
    }}>
      {done ? <Check size={13} /> : <Copy size={13} />} {done ? 'Copied' : label}
    </Button>
  );
}

export function ProgressBar({ value, tone = 'accent' }: { value: number; tone?: 'accent' | 'ok' | 'bad' | 'warn' }) {
  const v = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  return <div className="progress" role="progressbar" aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100}><div className={`progress-fill progress-${tone}`} style={{ width: `${v}%` }} /></div>;
}

export function KV({ items }: { items: { label: string; value: React.ReactNode }[] }) {
  return (
    <dl className="kv">
      {items.filter(it => it.value !== undefined && it.value !== null && it.value !== '').map((it, i) => (
        <div className="kv-item" key={i}><dt>{it.label}</dt><dd>{it.value}</dd></div>
      ))}
    </dl>
  );
}

export { X, Copy };

/** Click-to-confirm button for destructive or irreversible actions. */
export function ConfirmButton({ children, onConfirm, confirmLabel = 'Confirm?', variant = 'danger', size = 'sm', disabled }: {
  children: React.ReactNode; onConfirm: () => void | Promise<void>; confirmLabel?: string; variant?: 'danger' | 'danger-ghost' | 'secondary'; size?: 'sm' | 'md'; disabled?: boolean;
}) {
  const [armed, setArmed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return (
    <Button size={size} variant={armed ? 'danger' : variant} disabled={disabled} onClick={() => {
      if (!armed) { setArmed(true); timer.current = setTimeout(() => setArmed(false), 3500); return; }
      setArmed(false); void onConfirm();
    }}>{armed ? confirmLabel : children}</Button>
  );
}
