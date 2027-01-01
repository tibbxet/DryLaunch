import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from './lib/api';
import { AlertTriangle, CheckCircle2, Info, X } from './components/icons';

export type Theme = 'dark' | 'light';

function readTheme(): Theme {
  try {
    const stored = localStorage.getItem('dl.theme');
    if (stored === 'light' || stored === 'dark') return stored;
  } catch { /* storage unavailable */ }
  return 'dark';
}

export interface User { id: string; email: string; name: string; role: string }
export interface Project {
  id: string; name: string; description: string; repoUrl: string | null; localRepoPath: string | null; appUrl: string | null;
  techStack: string[]; environment: string; deploymentInfo: string; targetAudience: string; documentation: string;
  aiConfig: Record<string, any>; connectedModules: string[];
  counts: { findings: Record<string, number>; openFindings: Record<string, number>; reports: number; activeJobs: number };
  createdAt: string; updatedAt: string;
}

interface Toast { id: number; kind: 'ok' | 'error' | 'info'; text: string }

interface AppState {
  user: User | null;
  needsSetup: boolean;
  authLoading: boolean;
  login: (email: string, password: string) => Promise<void>;
  setup: (email: string, name: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshMe: () => Promise<void>;
  projects: Project[];
  projectsLoading: boolean;
  refreshProjects: () => Promise<Project[]>;
  projectId: string;
  setProjectId: (id: string) => void;
  project: Project | null;
  toast: (kind: Toast['kind'], text: string) => void;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (collapsed: boolean) => void;
}

const Ctx = createContext<AppState | null>(null);

export function useApp(): AppState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [projectId, setProjectIdState] = useState<string>(() => localStorage.getItem('dl.project') || '');
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(1);
  const [theme, setThemeState] = useState<Theme>(readTheme);
  const [sidebarCollapsed, setSidebarCollapsedState] = useState<boolean>(() => {
    try { return localStorage.getItem('dl.sidebar') === 'collapsed'; } catch { return false; }
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#090A0D' : '#F5F0E7');
    try { localStorage.setItem('dl.theme', theme); } catch { /* storage unavailable */ }
  }, [theme]);

  const setTheme = useCallback((next: Theme) => setThemeState(next), []);
  const toggleTheme = useCallback(() => setThemeState(t => (t === 'dark' ? 'light' : 'dark')), []);
  const setSidebarCollapsed = useCallback((collapsed: boolean) => {
    setSidebarCollapsedState(collapsed);
    try { localStorage.setItem('dl.sidebar', collapsed ? 'collapsed' : 'expanded'); } catch { /* storage unavailable */ }
  }, []);

  const toast = useCallback((kind: Toast['kind'], text: string) => {
    const id = toastId.current++;
    setToasts(t => [...t, { id, kind, text }]);
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), kind === 'error' ? 7000 : 4000);
  }, []);

  const refreshMe = useCallback(async () => {
    try {
      const res = await api<{ user: User | null; needsSetup: boolean }>('/api/auth/me');
      setUser(res.user);
      setNeedsSetup(res.needsSetup);
    } catch {
      setUser(null);
    } finally {
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => { void refreshMe(); }, [refreshMe]);

  useEffect(() => {
    const onUnauthorized = () => { setUser(null); };
    window.addEventListener('dl:unauthorized', onUnauthorized);
    return () => window.removeEventListener('dl:unauthorized', onUnauthorized);
  }, []);

  const refreshProjects = useCallback(async () => {
    if (!user) { setProjects([]); return []; }
    setProjectsLoading(true);
    try {
      const res = await api<{ projects: Project[] }>('/api/projects');
      setProjects(res.projects);
      setProjectIdState(prev => {
        const stored = prev || localStorage.getItem('dl.project') || '';
        if (stored && res.projects.some(p => p.id === stored)) return stored;
        const first = res.projects[0]?.id ?? '';
        if (first) localStorage.setItem('dl.project', first);
        return first;
      });
      return res.projects;
    } catch (e: any) {
      toast('error', e?.message ?? 'Failed to load projects');
      return [];
    } finally {
      setProjectsLoading(false);
    }
  }, [user, toast]);

  useEffect(() => { if (user) void refreshProjects(); else setProjects([]); }, [user, refreshProjects]);

  const setProjectId = useCallback((id: string) => {
    setProjectIdState(id);
    if (id) localStorage.setItem('dl.project', id); else localStorage.removeItem('dl.project');
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const res = await api<{ user: User }>('/api/auth/login', { body: { email, password } });
    setUser(res.user); setNeedsSetup(false);
  }, []);

  const setup = useCallback(async (email: string, name: string, password: string) => {
    const res = await api<{ user: User }>('/api/auth/setup', { body: { email, name: name || undefined, password } });
    setUser(res.user); setNeedsSetup(false);
  }, []);

  const logout = useCallback(async () => {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
    setUser(null); setProjects([]); setProjectIdState('');
  }, []);

  const project = useMemo(() => projects.find(p => p.id === projectId) ?? null, [projects, projectId]);

  const value: AppState = {
    user, needsSetup, authLoading, login, setup, logout, refreshMe,
    projects, projectsLoading, refreshProjects, projectId, setProjectId, project, toast,
    theme, setTheme, toggleTheme, sidebarCollapsed, setSidebarCollapsed,
  };

  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="toast-stack" aria-live="polite">
        {toasts.map(t => (
          <div key={t.id} className={`toast toast-${t.kind}`} role="status">
            <span className="toast-icon" aria-hidden="true">
              {t.kind === 'ok' ? <CheckCircle2 size={16} /> : t.kind === 'error' ? <AlertTriangle size={16} /> : <Info size={16} />}
            </span>
            <span className="toast-text">{t.text}</span>
            <button type="button" className="toast-x" onClick={() => setToasts(x => x.filter(i => i.id !== t.id))} aria-label="Dismiss notification"><X size={14} /></button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

/** Small data-loading hook with polling support. */
export function useLoad<T>(loader: () => Promise<T>, deps: unknown[], opts: { pollMs?: number; enabled?: boolean } = {}) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const enabled = opts.enabled !== false;

  const reload = useCallback(async (quiet = false) => {
    if (!enabled) return;
    if (!quiet) setLoading(true);
    try {
      const res = await loaderRef.current();
      setData(res);
      setError(null);
    } catch (e: any) {
      if (!(e instanceof ApiError) || e.status !== 401) setError(e?.message ?? 'Request failed');
    } finally {
      if (!quiet) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  useEffect(() => {
    void reload(false);
    if (!opts.pollMs || !enabled) return;
    const t = setInterval(() => { void reload(true); }, opts.pollMs);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, enabled, opts.pollMs]);

  return { data, setData, error, loading, reload: () => reload(true), reloadFull: () => reload(false) };
}
