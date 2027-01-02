import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity, Bell, Bot, ChevronLeft, ChevronRight, FileText, FolderKanban, GitPullRequest, LayoutDashboard, ListChecks,
  LogOut, Menu, Moon, Plug, ScrollText, Search, Settings2, ShieldCheck, Sidebar, Sparkles, Sun, Users, X,
} from './icons';
import { BrandLockup, BrandMark } from './icons';
import { useApp, useLoad } from '../state';
import { api } from '../lib/api';
import { Button, EmptyState, Select } from './ui';
import { timeAgo } from '../lib/format';

interface NavItem { to: string; label: string; icon: React.ReactNode; match?: string[] }
const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  { label: 'Workbench', items: [
    { to: '/', label: 'Overview', icon: <LayoutDashboard size={17} /> },
    { to: '/projects', label: 'Projects', icon: <FolderKanban size={17} /> },
  ] },
  { label: 'Engines', items: [
    { to: '/review', label: 'Review', icon: <GitPullRequest size={17} /> },
    { to: '/ghost', label: 'Ghost Users', icon: <Bot size={17} /> },
    { to: '/security', label: 'Security', icon: <ShieldCheck size={17} /> },
    { to: '/community', label: 'Community', icon: <Users size={17} />, match: ['/community/interviews', '/community/simulations'] },
  ] },
  { label: 'Insights', items: [
    { to: '/findings', label: 'Findings', icon: <ListChecks size={17} /> },
    { to: '/reports', label: 'Reports', icon: <FileText size={17} /> },
  ] },
  { label: 'Configure', items: [
    { to: '/ai', label: 'AI Gateway', icon: <Sparkles size={17} /> },
    { to: '/integrations', label: 'Integrations', icon: <Plug size={17} /> },
    { to: '/settings', label: 'Settings', icon: <Settings2 size={17} /> },
  ] },
];

function isItemActive(item: NavItem, pathname: string) {
  if (item.to === '/') return pathname === '/';
  if (pathname === item.to || pathname.startsWith(item.to + '/')) return true;
  return (item.match ?? []).some(m => pathname.startsWith(m));
}

function Brand() {
  return (
    <div className="brand">
      <BrandLockup height={26} className="brand-lockup" />
      <BrandMark height={32} className="brand-solo" />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Command palette                                                     */
/* ------------------------------------------------------------------ */

interface CmdItem { id: string; label: string; hint?: string; icon: React.ReactNode; group: string; run: () => void }

function CommandPalette({ open, onClose, onOpenChange }: { open: boolean; onClose: () => void; onOpenChange: (v: boolean) => void }) {
  const { projects, project, projectId, setProjectId, toggleTheme, logout } = useApp();
  const ghostEnabled = Boolean(project?.appUrl);
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const items = useMemo<CmdItem[]>(() => {
    const list: CmdItem[] = [];
    for (const g of NAV_GROUPS) for (const it of g.items) {
      if (it.to === '/ghost' && !ghostEnabled) continue;
      list.push({ id: 'nav' + it.to, label: it.label, hint: g.label, icon: it.icon, group: 'Navigate', run: () => navigate(it.to) });
    }
    list.push(
      { id: 'act-theme', label: 'Toggle color theme', hint: 'Dark / light', icon: <Moon size={16} />, group: 'Actions', run: () => toggleTheme() },
      { id: 'act-project', label: 'Manage projects', hint: 'Create or edit a project', icon: <FolderKanban size={16} />, group: 'Actions', run: () => navigate('/projects') },
      ...(ghostEnabled ? [{ id: 'act-relay', label: 'Pair a browser relay', hint: 'Ghost Users', icon: <Bot size={16} />, group: 'Actions', run: () => navigate('/ghost?tab=relay') }] : []),
      { id: 'act-jobs', label: 'View job queue', hint: 'Settings', icon: <Activity size={16} />, group: 'Actions', run: () => navigate('/settings?tab=jobs') },
      { id: 'act-signout', label: 'Sign out', icon: <LogOut size={16} />, group: 'Actions', run: () => { void logout().then(() => navigate('/')); } },
    );
    for (const p of projects) list.push({ id: 'proj' + p.id, label: p.name, hint: p.id === projectId ? 'Current project' : 'Switch project', icon: <FolderKanban size={16} />, group: 'Projects', run: () => setProjectId(p.id) });
    return list;
  }, [projects, project, projectId, setProjectId, navigate, toggleTheme, logout, ghostEnabled]);

  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => (q ? items.filter(i => `${i.label} ${i.hint ?? ''}`.toLowerCase().includes(q)) : items), [items, q]);
  const groups = useMemo(() => {
    const map = new Map<string, { item: CmdItem; index: number }[]>();
    filtered.forEach((item, index) => { const arr = map.get(item.group) ?? []; arr.push({ item, index }); map.set(item.group, arr); });
    return Array.from(map.entries());
  }, [filtered]);

  useEffect(() => {
    if (!open) return;
    setQuery(''); setActive(0);
    const t = setTimeout(() => inputRef.current?.focus(), 30);
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { clearTimeout(t); document.body.style.overflow = prev; };
  }, [open]);
  useEffect(() => { if (active >= filtered.length) setActive(Math.max(0, filtered.length - 1)); }, [filtered, active]);

  if (!open) return null;

  const runItem = (item?: CmdItem) => { if (!item) return; onOpenChange(false); item.run(); };

  return (
    <div className="cmd-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="cmd-panel" role="dialog" aria-modal="true" aria-label="Command palette">
        <div className="cmd-input-row">
          <Search size={17} />
          <input ref={inputRef} value={query} onChange={e => { setQuery(e.target.value); setActive(0); }} placeholder="Search pages, projects and actions…" aria-label="Search commands" role="combobox" aria-expanded="true" aria-controls="cmd-list"
            aria-activedescendant={filtered[active] ? `cmd-item-${filtered[active].id}` : undefined}
            onKeyDown={e => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(filtered.length - 1, a + 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(0, a - 1)); }
              else if (e.key === 'Enter') { e.preventDefault(); runItem(filtered[active]); }
              else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
              else if (e.key === 'Tab') { e.preventDefault(); }
            }} />
          <kbd className="kbd">Esc</kbd>
        </div>
        <div className="cmd-list" id="cmd-list" role="listbox">
          {filtered.length === 0 ? <div className="cmd-empty">No results for &ldquo;{query.trim()}&rdquo;</div> : groups.map(([group, entries]) => (
            <div className="cmd-group" key={group} role="group" aria-label={group}>
              <div className="cmd-group-label">{group}</div>
              {entries.map(({ item, index }) => (
                <button key={item.id} id={`cmd-item-${item.id}`} type="button" role="option" aria-selected={index === active} data-active={index === active}
                  className={`cmd-item ${index === active ? 'active' : ''}`} onMouseEnter={() => setActive(index)} onClick={() => runItem(item)}>
                  <span className="cmd-item-icon">{item.icon}</span>
                  <span className="cmd-item-label">{item.label}</span>
                  {item.hint ? <span className="cmd-item-hint">{item.hint}</span> : null}
                  {index === active ? <ChevronRight size={14} className="cmd-item-go" /> : null}
                </button>
              ))}
            </div>
          ))}
        </div>
        <div className="cmd-foot" aria-hidden="true">
          <span><kbd className="kbd">↑</kbd><kbd className="kbd">↓</kbd> navigate</span>
          <span><kbd className="kbd">↵</kbd> open</span>
          <span><kbd className="kbd">esc</kbd> close</span>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Layout                                                              */
/* ------------------------------------------------------------------ */

export function Layout() {
  const { user, logout, projects, projectId, setProjectId, project, theme, toggleTheme, sidebarCollapsed, setSidebarCollapsed } = useApp();
  const ghostEnabled = Boolean(project?.appUrl);
  const visibleNavGroups = useMemo(
    () => NAV_GROUPS.map(g => ({ ...g, items: g.items.filter(it => it.to !== '/ghost' || ghostEnabled) })),
    [ghostEnabled],
  );
  const [mobileOpen, setMobileOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [pop, setPop] = useState<'notif' | 'user' | null>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const status = useLoad<any>(() => api('/api/system/status'), [projectId], { pollMs: 10000 });
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => { setMobileOpen(false); setPop(null); }, [location.pathname, location.search]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setCmdOpen(o => !o); }
      if (e.key === 'Escape') setPop(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const closePop = useCallback(() => setPop(null), []);
  useEffect(() => {
    if (!pop) return;
    const onDown = (e: MouseEvent) => { if (popRef.current && !popRef.current.contains(e.target as Node)) closePop(); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [pop, closePop]);

  const s = status.data;
  const running = (s?.queue?.running ?? 0) + (s?.queue?.queued ?? 0);
  const relayOnline = s?.modules?.ghost?.relayOnline ?? 0;
  const providers = s?.ai?.providers ?? 0;
  const aiTasks: any[] = s?.ai?.tasks ?? [];
  const unconfiguredAi = aiTasks.filter(t => !t.configured).length;

  const activeItem = useMemo(() => {
    for (const g of NAV_GROUPS) for (const it of g.items) if (isItemActive(it, location.pathname)) return { group: g.label, item: it };
    return null;
  }, [location.pathname]);

  const notifications = useMemo(() => {
    const list: { id: string; tone: 'ok' | 'warn' | 'info' | 'muted'; title: string; detail: string; go?: string; cta?: string }[] = [];
    if (running > 0) list.push({ id: 'jobs', tone: 'info', title: `${running} active job${running === 1 ? '' : 's'}`, detail: 'Work is running in the background queue.', go: '/settings?tab=jobs', cta: 'View queue' });
    if (ghostEnabled) {
      if (s && relayOnline === 0) list.push({ id: 'relay', tone: 'warn', title: 'No browser relay connected', detail: 'Pair the Chrome extension to run Ghost Users tests without a server-side browser.', go: '/ghost?tab=relay', cta: 'Pair relay' });
      else if (relayOnline > 0) list.push({ id: 'relay', tone: 'ok', title: `${relayOnline} Chrome relay${relayOnline === 1 ? '' : 's'} online`, detail: 'Ghost Users can drive your browser right now.', go: '/ghost', cta: 'Open Ghost Users' });
    }
    if (s && providers === 0) list.push({ id: 'ai', tone: 'muted', title: 'No AI provider configured', detail: 'Deterministic review, security checks and simulations still run. Add a provider to unlock AI routes.', go: '/ai', cta: 'Connect a provider' });
    else if (s && unconfiguredAi > 0) list.push({ id: 'ai', tone: 'info', title: `${unconfiguredAi} AI task${unconfiguredAi === 1 ? '' : 's'} without a route`, detail: 'Tasks without a route fall back to deterministic behaviour.', go: '/ai', cta: 'Open AI Gateway' });
    if (projects.length === 0) list.push({ id: 'proj', tone: 'muted', title: 'No projects yet', detail: 'Create a project to start a review, browser test, security assessment or simulation.', go: '/projects', cta: 'Create a project' });
    else if (running === 0) list.push({ id: 'queue', tone: 'ok', title: 'Queue is idle', detail: 'No jobs are running or waiting.', go: '/settings?tab=jobs', cta: 'View queue' });
    return list;
  }, [running, s, relayOnline, providers, unconfiguredAi, projects.length, ghostEnabled]);

  const alertCount = notifications.filter(n => n.tone === 'warn' || n.tone === 'info').length;

  const signOut = () => { void logout().then(() => navigate('/')); };

  return (
    <div className={`app-shell ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      {mobileOpen ? <div className="sidebar-scrim" onClick={() => setMobileOpen(false)} /> : null}
      <aside className={`sidebar ${mobileOpen ? 'open' : ''}`} aria-label="Primary">
        <div className="sidebar-top">
          <Brand />
          <button type="button" className="icon-btn sidebar-close" onClick={() => setMobileOpen(false)} aria-label="Close menu"><X size={18} /></button>
        </div>

        <div className="project-switch">
          {sidebarCollapsed ? (
            <button type="button" className="project-expand" onClick={() => setSidebarCollapsed(false)} title="Switch project" aria-label="Switch project">
              <FolderKanban size={17} /><ChevronRight size={13} />
            </button>
          ) : (
            <>
              <label htmlFor="project-select">Active project</label>
              <Select id="project-select" value={projectId} onChange={e => setProjectId(e.target.value)} placeholder="No projects yet" searchable={projects.length > 6} aria-label="Active project"
                className="project-select">
                {projects.length === 0 ? <option value="">No projects yet</option> : null}
                {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </>
          )}
        </div>

        <nav className="nav" aria-label="Sections">
          {visibleNavGroups.map(g => (
            <div className="nav-group" key={g.label}>
              {!sidebarCollapsed ? <div className="nav-label">{g.label}</div> : <div className="nav-rule" aria-hidden="true" />}
              {g.items.map(it => {
                const active = isItemActive(it, location.pathname);
                return (
                  <NavLink key={it.to} to={it.to} end={it.to === '/'} title={sidebarCollapsed ? it.label : undefined}
                    aria-current={active ? 'page' : undefined}
                    className={({ isActive }) => `nav-item ${isActive || active ? 'active' : ''}`}>
                    <span className="nav-ico">{it.icon}</span>
                    <span className="nav-text">{it.label}</span>
                    {it.to === '/ghost' && relayOnline > 0 ? <span className="nav-pip" title="Chrome relay connected" /> : null}
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="sidebar-foot">
          <button type="button" className="sidebar-collapse" onClick={() => setSidebarCollapsed(!sidebarCollapsed)} aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
            {sidebarCollapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
            <span>{sidebarCollapsed ? '' : 'Collapse'}</span>
          </button>
        </div>
      </aside>

      <div className="main-col">
        <header className="topbar">
          <button type="button" className="icon-btn topbar-menu" onClick={() => setMobileOpen(true)} aria-label="Open menu"><Menu size={19} /></button>
          <button type="button" className="icon-btn topbar-collapse" onClick={() => setSidebarCollapsed(!sidebarCollapsed)} aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
            <Sidebar size={17} />
          </button>
          <div className="topbar-crumbs">
            {activeItem ? <span className="topbar-crumb">{activeItem.group}</span> : null}
            <span className="topbar-current">{activeItem?.item.label ?? 'DryLaunch'}</span>
          </div>

          <div className="topbar-right">
            <button type="button" className="topbar-search" onClick={() => setCmdOpen(true)} aria-label="Search pages, projects and actions">
              <Search size={15} />
              <span className="topbar-search-text">Search or jump to…</span>
              <kbd className="kbd">⌘K</kbd>
            </button>
            {running > 0 ? (
              <button type="button" className="topbar-chip" onClick={() => navigate('/settings?tab=jobs')} title="Active jobs">
                <Activity size={14} className="spin-slow" /> <span>{running} running</span>
              </button>
            ) : null}
            <button type="button" className="icon-btn topbar-icon" onClick={toggleTheme} aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}>
              <span className="theme-ico" key={theme}>{theme === 'dark' ? <Moon size={17} /> : <Sun size={17} />}</span>
            </button>
            <div className="pop-anchor" ref={pop === 'notif' ? popRef : undefined}>
              <button type="button" className={`icon-btn topbar-icon ${pop === 'notif' ? 'is-active' : ''}`} onClick={() => setPop(p => (p === 'notif' ? null : 'notif'))} aria-label={`Notifications${alertCount ? `, ${alertCount} need attention` : ''}`} aria-haspopup="dialog" aria-expanded={pop === 'notif'}>
                <Bell size={17} />
                {alertCount > 0 ? <span className="notif-dot" aria-hidden="true">{alertCount}</span> : null}
              </button>
              {pop === 'notif' ? (
                <div className="popover popover-wide" role="dialog" aria-label="Notifications">
                  <div className="popover-head"><strong>Workspace status</strong><span className="small muted">{s ? `Updated ${timeAgo(s.time)}` : 'Connecting…'}</span></div>
                  <div className="notif-list">
                    {notifications.map(n => (
                      <div className={`notif-item notif-${n.tone}`} key={n.id}>
                        <span className="notif-dot-mark" aria-hidden="true" />
                        <div className="notif-body">
                          <div className="notif-title">{n.title}</div>
                          <div className="notif-detail">{n.detail}</div>
                          {n.go ? <button type="button" className="link-btn notif-cta" onClick={() => { setPop(null); navigate(n.go!); }}>{n.cta} <ChevronRight size={12} /></button> : null}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
            <div className="pop-anchor" ref={pop === 'user' ? popRef : undefined}>
              <button type="button" className={`avatar-btn ${pop === 'user' ? 'is-active' : ''}`} onClick={() => setPop(p => (p === 'user' ? null : 'user'))} aria-label="Account menu" aria-haspopup="menu" aria-expanded={pop === 'user'}>
                <span className="avatar">{(user?.name || user?.email || '?').slice(0, 1).toUpperCase()}</span>
              </button>
              {pop === 'user' ? (
                <div className="popover popover-user" role="menu" aria-label="Account">
                  <div className="user-card">
                    <div className="avatar avatar-lg">{(user?.name || user?.email || '?').slice(0, 1).toUpperCase()}</div>
                    <div className="user-card-meta">
                      <div className="user-name">{user?.name || 'Account'}</div>
                      <div className="user-mail">{user?.email}</div>
                    </div>
                  </div>
                  <div className="popover-sep" />
                  <button type="button" role="menuitem" className="menu-item" onClick={() => { setPop(null); navigate('/settings'); }}><Settings2 size={15} /> Settings</button>
                  <button type="button" role="menuitem" className="menu-item" onClick={() => { setPop(null); navigate('/settings?tab=audit'); }}><ScrollText size={15} /> Audit log</button>
                  <button type="button" role="menuitem" className="menu-item" onClick={() => { toggleTheme(); }}>{theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />} Use {theme === 'dark' ? 'light' : 'dark'} theme</button>
                  <div className="popover-sep" />
                  <button type="button" role="menuitem" className="menu-item menu-item-danger" onClick={signOut}><LogOut size={15} /> Sign out</button>
                </div>
              ) : null}
            </div>
          </div>
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>
      <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} onOpenChange={setCmdOpen} />
    </div>
  );
}

export function PageHeader({ title, sub, actions, back }: {
  eyebrow?: React.ReactNode; title: React.ReactNode; sub?: React.ReactNode; actions?: React.ReactNode; back?: { to: string; label: string };
}) {
  const navigate = useNavigate();
  return (
    <div className="page-head">
      <div className="page-head-main">
        {back ? (
          <button type="button" className="back-link" onClick={() => navigate(back.to)}><ChevronLeft size={15} /> {back.label}</button>
        ) : null}
        <h1 className="page-title">{title}</h1>
        {sub ? <p className="page-sub">{sub}</p> : null}
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </div>
  );
}

export function ProjectGate({ children, needs }: { children: (project: NonNullable<ReturnType<typeof useApp>['project']>) => React.ReactNode; needs?: string }) {
  const { project, projects, projectsLoading } = useApp();
  const navigate = useNavigate();
  if (projectsLoading && !project) return <div className="panel-pad"><span className="skeleton skeleton-line" /><span className="skeleton skeleton-line short" /></div>;
  if (!project) {
    return (
      <div className="card">
        <EmptyState
          icon={<FolderKanban size={26} />}
          title={projects.length === 0 ? 'Create your first project' : 'Select a project'}
          text={needs ?? 'DryLaunch organises every review, browser test, security assessment and community simulation inside a project.'}
          action={<Button variant="primary" onClick={() => navigate('/projects')}>Go to Projects</Button>}
        />
      </div>
    );
  }
  return <>{children(project)}</>;
}

export { timeAgo };
