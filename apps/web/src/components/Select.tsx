import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from './icons';

/**
 * Custom listbox controls. No native <select> anywhere in the product.
 * Select keeps the old call-site API (`value`, `onChange({ target })`, <option> children)
 * so every existing form converts without rewrites.
 */

export interface OptionDef { value: string; label: React.ReactNode; text: string; disabled?: boolean }

function flattenOptions(children: React.ReactNode, out: OptionDef[] = []): OptionDef[] {
  React.Children.forEach(children, child => {
    if (child === null || child === undefined || typeof child === 'boolean') return;
    if (Array.isArray(child)) { flattenOptions(child, out); return; }
    if (!React.isValidElement(child)) return;
    if (child.type === React.Fragment) { flattenOptions((child.props as any).children, out); return; }
    if (child.type === 'option') {
      const p = child.props as any;
      const raw = p.children;
      const text = Array.isArray(raw) ? raw.map(x => (typeof x === 'string' || typeof x === 'number' ? String(x) : '')).join('') : raw === undefined || raw === null ? '' : typeof raw === 'string' || typeof raw === 'number' ? String(raw) : String(p.value ?? '');
      out.push({ value: p.value === undefined ? text : String(p.value), label: raw ?? text, text, disabled: Boolean(p.disabled) });
      return out;
    }
    if ((child.props as any)?.children) flattenOptions((child.props as any).children, out);
  });
  return out;
}

interface PopupPos { left: number; width: number; top?: number; bottom?: number; maxHeight: number }

function usePopupPos(open: boolean, triggerRef: React.RefObject<HTMLElement | null>, popupRef: React.RefObject<HTMLElement | null>, minWidth = 200, prefHeight = 280) {
  const [pos, setPos] = useState<PopupPos | null>(null);
  const compute = useCallback(() => {
    const el = triggerRef.current; if (!el) return;
    const r = el.getBoundingClientRect();
    const ph = popupRef.current?.offsetHeight ?? prefHeight;
    const below = window.innerHeight - r.bottom - 10;
    const above = r.top - 10;
    const up = below < Math.min(ph, 220) && above > below;
    const width = Math.max(r.width, minWidth);
    const left = Math.min(Math.max(8, r.left), Math.max(8, window.innerWidth - width - 8));
    if (up) setPos({ left, width, bottom: window.innerHeight - r.top + 6, maxHeight: Math.min(prefHeight, above) });
    else setPos({ left, width, top: r.bottom + 6, maxHeight: Math.min(prefHeight, below) });
  }, [triggerRef, popupRef, minWidth, prefHeight]);
  useLayoutEffect(() => { if (open) compute(); else setPos(null); }, [open, compute]);
  useEffect(() => {
    if (!open) return;
    const onScroll = (e: Event) => { if (popupRef.current && e.target instanceof Node && popupRef.current.contains(e.target)) return; compute(); };
    window.addEventListener('resize', compute);
    window.addEventListener('scroll', onScroll, true);
    return () => { window.removeEventListener('resize', compute); window.removeEventListener('scroll', onScroll, true); };
  }, [open, compute, popupRef]);
  return pos;
}

function useOutside(open: boolean, onClose: () => void, refs: React.RefObject<HTMLElement | null>[]) {
  const refsRef = useRef(refs); refsRef.current = refs;
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (refsRef.current.some(r => r.current && r.current.contains(t))) return;
      onClose();
    };
    document.addEventListener('mousedown', onDown, true);
    return () => document.removeEventListener('mousedown', onDown, true);
  }, [open, onClose]);
}

export interface SelectProps extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'value' | 'children' | 'size'> {
  value?: string | number | readonly string[];
  onChange?: (e: { target: { value: string; name?: string } }) => void;
  children?: React.ReactNode;
  className?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  placeholder?: string;
  size?: 'sm' | 'md';
}

export const Select = React.forwardRef<HTMLButtonElement, SelectProps>(function Select(
  { value, onChange, children, className = '', disabled, id, name, searchable, searchPlaceholder = 'Search…', placeholder = 'Select…', size, 'aria-label': ariaLabel, title, required, ...rest },
  _ref,
) {
  const options = useMemo(() => flattenOptions(children), [children]);
  const current = value === undefined ? '' : String(value);
  const selected = options.find(o => o.value === current);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const pos = usePopupPos(open, triggerRef, popupRef);
  const close = useCallback(() => { setOpen(false); setQuery(''); triggerRef.current?.focus(); }, []);
  useOutside(open, close, [triggerRef, popupRef]);

  const showSearch = searchable === true || (searchable !== false && options.length > 7);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(o => o.text.toLowerCase().includes(q));
  }, [options, query]);

  const openList = () => {
    if (disabled) return;
    const idx = Math.max(0, options.findIndex(o => o.value === current));
    setActive(idx); setQuery(''); setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    if (showSearch) { const t = setTimeout(() => searchRef.current?.focus(), 20); return () => clearTimeout(t); }
    popupRef.current?.focus();
  }, [open, showSearch]);

  useEffect(() => { if (open) setActive(a => Math.min(Math.max(0, a), Math.max(0, filtered.length - 1))); }, [filtered, open]);

  useEffect(() => {
    if (!open) return;
    const el = popupRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    el?.scrollIntoView({ block: 'nearest' });
  }, [active, open, filtered]);

  const commit = (opt: OptionDef) => {
    if (opt.disabled) return;
    onChange?.({ target: { value: opt.value, name } });
    setOpen(false); setQuery(''); triggerRef.current?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openList(); }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key === 'Tab') { setOpen(false); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(filtered.length - 1, a + 1)); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(0, a - 1)); return; }
    if (e.key === 'Home') { e.preventDefault(); setActive(0); return; }
    if (e.key === 'End') { e.preventDefault(); setActive(Math.max(0, filtered.length - 1)); return; }
    if (e.key === 'Enter') { e.preventDefault(); const opt = filtered[active]; if (opt) commit(opt); return; }
    if (!showSearch && e.key.length === 1 && /[a-z0-9 ]/i.test(e.key)) {
      const q = e.key.toLowerCase();
      const start = active + 1;
      const order = [...filtered.slice(start), ...filtered.slice(0, start)];
      const hit = order.find(o => o.text.toLowerCase().startsWith(q));
      if (hit) setActive(filtered.indexOf(hit));
    }
  };

  const onSearchKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(filtered.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(0, a - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); const opt = filtered[active]; if (opt) commit(opt); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Tab') { setOpen(false); }
  };

  return (
    <>
      <button
        ref={triggerRef} type="button" id={id} disabled={disabled} title={title} aria-label={ariaLabel} aria-haspopup="listbox" aria-expanded={open}
        aria-controls={open ? listId : undefined} aria-required={required || undefined}
        className={`input select-trigger ${size === 'sm' ? 'select-sm' : ''} ${className} ${open ? 'is-open' : ''} ${!selected ? 'is-placeholder' : ''}`}
        onClick={() => { if (open) { setOpen(false); setQuery(''); } else openList(); }} onKeyDown={onKeyDown}
      >
        <span className="select-value">{selected ? selected.label : placeholder}</span>
        <ChevronDown size={14} className="select-caret" />
      </button>
      {open && pos ? createPortal(
        <div ref={popupRef} className="select-pop" style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxHeight + (showSearch ? 44 : 0) }} tabIndex={-1} onKeyDown={onKeyDown}>
          {showSearch ? (
            <div className="select-search">
              <Search size={14} />
              <input ref={searchRef} value={query} onChange={e => { setQuery(e.target.value); setActive(0); }} onKeyDown={onSearchKey} placeholder={searchPlaceholder} aria-label={searchPlaceholder} aria-controls={listId} aria-activedescendant={filtered[active] ? `${listId}-opt-${active}` : undefined} />
              {query ? <button type="button" className="select-search-clear" onClick={() => { setQuery(''); setActive(0); searchRef.current?.focus(); }} aria-label="Clear search"><X size={12} /></button> : null}
            </div>
          ) : null}
          <div className="select-list" role="listbox" id={listId} aria-label={ariaLabel ?? 'Options'}>
            {filtered.length === 0 ? <div className="select-empty">No matches</div> : filtered.map((o, i) => (
              <div key={`${o.value}-${i}`} id={`${listId}-opt-${i}`} role="option" aria-selected={o.value === current} aria-disabled={o.disabled || undefined}
                data-active={i === active} className={`select-opt ${i === active ? 'active' : ''} ${o.value === current ? 'selected' : ''} ${o.disabled ? 'disabled' : ''}`}
                onMouseEnter={() => setActive(i)} onMouseDown={e => { e.preventDefault(); commit(o); }}>
                <span className="select-opt-label">{o.label}</span>
                {o.value === current ? <Check size={14} className="select-tick" /> : null}
              </div>
            ))}
          </div>
        </div>, document.body) : null}
    </>
  );
});

/** Creatable multi-select used for tags such as a project's tech stack. */
export function MultiSelect({ value, onChange, options = [], placeholder = 'Add…', id, className = '', searchPlaceholder = 'Search or add…' }: {
  value: string[]; onChange: (next: string[]) => void; options?: string[]; placeholder?: string; id?: string; className?: string; searchPlaceholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const pos = usePopupPos(open, triggerRef, popupRef, 220);
  const close = useCallback(() => { setOpen(false); setQuery(''); }, []);
  useOutside(open, close, [wrapRef, popupRef]);

  const q = query.trim().toLowerCase();
  const all = useMemo(() => Array.from(new Set([...options, ...value])), [options, value]);
  const filtered = useMemo(() => all.filter(o => !q || o.toLowerCase().includes(q)), [all, q]);
  const exact = all.some(o => o.toLowerCase() === q);
  const canCreate = q.length > 0 && !exact;

  useEffect(() => { if (open) setTimeout(() => searchRef.current?.focus(), 20); }, [open]);

  const add = (v: string) => {
    const clean = v.trim(); if (!clean) return;
    if (!value.some(x => x.toLowerCase() === clean.toLowerCase())) onChange([...value, clean]);
    setQuery(''); setActive(0); searchRef.current?.focus();
  };
  const remove = (v: string) => onChange(value.filter(x => x !== v));

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(Math.max(0, filtered.length + (canCreate ? 1 : 0) - 1), a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(0, a - 1)); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      if (active < filtered.length) add(filtered[active]); else if (canCreate) add(query);
    } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); triggerRef.current?.focus(); }
    else if (e.key === 'Tab') close();
  };

  return (
    <div ref={wrapRef} className={`select-multi-wrap ${className}`}>
      <div ref={triggerRef} id={id} tabIndex={0} role="combobox" aria-expanded={open} aria-haspopup="listbox" aria-controls={open ? listId : undefined}
        className={`input select-multi ${open ? 'is-open' : ''}`}
        onClick={() => { if (!open) setOpen(true); searchRef.current?.focus(); }}
        onKeyDown={e => { if (!open && (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === ' ')) { e.preventDefault(); setOpen(true); } else if (!open && e.key.length === 1) { setOpen(true); setQuery(e.key); } }}
      >
        {value.length === 0 ? <span className="select-multi-placeholder">{placeholder}</span> : value.map(v => (
          <span className="tag" key={v}>{v}
            <button type="button" className="tag-x" aria-label={`Remove ${v}`} onClick={e => { e.stopPropagation(); remove(v); }}><X size={11} /></button>
          </span>
        ))}
        <ChevronDown size={14} className="select-caret" />
      </div>
      {open && pos ? createPortal(
        <div ref={popupRef} className="select-pop" style={{ left: pos.left, width: Math.max(pos.width, 240), top: pos.top, bottom: pos.bottom, maxHeight: pos.maxHeight + 44 }}>
          <div className="select-search">
            <Search size={14} />
            <input ref={searchRef} value={query} onChange={e => { setQuery(e.target.value); setActive(0); }} onKeyDown={onKey} placeholder={searchPlaceholder} aria-label={searchPlaceholder} role="combobox" aria-expanded="true" aria-controls={listId} />
          </div>
          <div className="select-list" role="listbox" id={listId} aria-multiselectable="true" aria-label={searchPlaceholder}>
            {filtered.map((o, i) => {
              const on = value.some(x => x.toLowerCase() === o.toLowerCase());
              return (
                <div key={o} role="option" aria-selected={on} data-active={i === active} className={`select-opt ${i === active ? 'active' : ''} ${on ? 'selected' : ''}`}
                  onMouseEnter={() => setActive(i)} onMouseDown={e => { e.preventDefault(); on ? remove(value.find(x => x.toLowerCase() === o.toLowerCase()) ?? o) : add(o); }}>
                  <span className="select-opt-label">{o}</span>{on ? <Check size={14} className="select-tick" /> : null}
                </div>
              );
            })}
            {canCreate ? (
              <div role="option" aria-selected={false} data-active={active === filtered.length} className={`select-opt select-create ${active === filtered.length ? 'active' : ''}`}
                onMouseEnter={() => setActive(filtered.length)} onMouseDown={e => { e.preventDefault(); add(query); }}>
                <span className="select-opt-label">Add &ldquo;{query.trim()}&rdquo;</span>
              </div>
            ) : null}
            {filtered.length === 0 && !canCreate ? <div className="select-empty">No matches</div> : null}
          </div>
        </div>, document.body) : null}
    </div>
  );
}

/** Editable combobox with suggestions, replaces input + native <datalist>. */
export function Combobox({ value, onChange, options = [], placeholder, className = '', disabled, id, name, mono, 'aria-label': ariaLabel }: {
  value: string; onChange: (value: string) => void; options?: string[]; placeholder?: string; className?: string; disabled?: boolean; id?: string; name?: string; mono?: boolean; 'aria-label'?: string;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const pos = usePopupPos(open, inputRef, popupRef, 200, 240);
  const close = useCallback(() => { setOpen(false); setActive(-1); }, []);
  useOutside(open, close, [wrapRef, popupRef]);

  const q = value.trim().toLowerCase();
  const filtered = useMemo(() => (q ? options.filter(o => o.toLowerCase().includes(q) && o.toLowerCase() !== q) : options), [options, q]);

  const pick = (v: string) => { onChange(v); setOpen(false); setActive(-1); };

  return (
    <div ref={wrapRef} className={`combobox ${className}`}>
      <input ref={inputRef} id={id} name={name} value={value} disabled={disabled} placeholder={placeholder} aria-label={ariaLabel} autoComplete="off"
        role="combobox" aria-expanded={open && filtered.length > 0} aria-controls={open ? listId : undefined} aria-autocomplete="list" aria-activedescendant={active >= 0 && filtered[active] ? `${listId}-opt-${active}` : undefined}
        className={`input ${mono ? 'mono' : ''}`}
        onChange={e => { onChange(e.target.value); setOpen(true); setActive(-1); }}
        onFocus={() => { if (filtered.length) setOpen(true); }}
        onKeyDown={e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) setOpen(true); setActive(a => Math.min(filtered.length - 1, a + 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(-1, a - 1)); }
          else if (e.key === 'Enter' && open && active >= 0) { e.preventDefault(); pick(filtered[active]); }
          else if (e.key === 'Escape') { if (open) { e.stopPropagation(); setOpen(false); setActive(-1); } }
          else if (e.key === 'Tab') close();
        }}
      />
      <button type="button" className="combobox-toggle" tabIndex={-1} aria-label="Show suggestions" disabled={disabled} onMouseDown={e => { e.preventDefault(); if (open) close(); else { setOpen(true); inputRef.current?.focus(); } }}>
        <ChevronDown size={14} />
      </button>
      {open && pos && filtered.length > 0 ? createPortal(
        <div ref={popupRef} className="select-pop" style={{ left: pos.left, width: Math.max(pos.width, 220), top: pos.top, bottom: pos.bottom, maxHeight: pos.maxHeight }}>
          <div className="select-list" role="listbox" id={listId} aria-label="Suggestions">
            {filtered.map((o, i) => (
              <div key={o} id={`${listId}-opt-${i}`} role="option" aria-selected={value === o} data-active={i === active} className={`select-opt ${i === active ? 'active' : ''} ${value === o ? 'selected' : ''}`}
                onMouseEnter={() => setActive(i)} onMouseDown={e => { e.preventDefault(); pick(o); }}>
                <span className="select-opt-label mono">{o}</span>{value === o ? <Check size={14} className="select-tick" /> : null}
              </div>
            ))}
          </div>
        </div>, document.body) : null}
    </div>
  );
}
