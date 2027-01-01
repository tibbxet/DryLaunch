import { relayCommand, relayPendingCount, resetRelayEventBuffer, setRelayEventHandler, type RelayEvent } from '../../relay.ts';
import { redact } from '../../util.ts';

/**
 * Playwright-compatible page adapter backed by the DryLaunch Relay Chrome extension.
 *
 * The Ghost engine is written against a small subset of the Playwright `Page` API. `RelayPage`
 * implements exactly that subset by sending commands to the paired extension over the relay
 * (relayCommand) and translating captured browser events into the same signal lists that the
 * Playwright path fills from `page.on(...)`.
 */

export interface RelaySignals {
  console: { type: string; text: string; url: string }[];
  pageErrors: { message: string; url: string }[];
  failedRequests: { url: string; method: string; resourceType: string; failure: string }[];
  httpErrors: { url: string; status: number; method: string; resourceType: string }[];
  blocked: { url: string; resourceType: string }[];
  dialogs: string[];
}

/** Apply a batch of extension events to the engine's signal collectors, with redaction and caps. */
export function applyRelayEvents(signals: RelaySignals, events: RelayEvent[]): void {
  if (!Array.isArray(events)) return;
  for (const e of events) {
    if (!e || typeof e !== 'object') continue;
    const type = String(e.type ?? '');
    const url = redact(String(e.url ?? '')).slice(0, 500);
    if (type === 'console') {
      const level = String(e.level ?? 'log').toLowerCase();
      if ((level === 'error' || level === 'warning') && signals.console.length < 200) {
        signals.console.push({ type: level, text: redact(String(e.text ?? '')).slice(0, 500), url });
      }
    } else if (type === 'pageerror') {
      if (signals.pageErrors.length < 60) signals.pageErrors.push({ message: redact(String(e.message ?? 'Unknown error')).slice(0, 500), url });
    } else if (type === 'requestfailed') {
      if (signals.failedRequests.length < 100) {
        signals.failedRequests.push({
          url, method: String(e.method ?? 'GET').slice(0, 12), resourceType: String(e.resourceType ?? 'other').slice(0, 30),
          failure: redact(String(e.failure ?? 'failed')).slice(0, 200),
        });
      }
    } else if (type === 'response') {
      const status = Number(e.status ?? 0);
      if (status >= 400 && signals.httpErrors.length < 120) {
        signals.httpErrors.push({ url, status, method: String(e.method ?? 'GET').slice(0, 12), resourceType: String(e.resourceType ?? 'other').slice(0, 30) });
      }
    } else if (type === 'blocked') {
      if (signals.blocked.length < 60) signals.blocked.push({ url, resourceType: String(e.resourceType ?? 'other').slice(0, 30) });
    } else if (type === 'dialog') {
      if (signals.dialogs.length < 30) signals.dialogs.push(`${String(e.dialogType ?? 'alert').slice(0, 20)}: ${redact(String(e.message ?? '')).slice(0, 240)}`);
    }
  }
}

interface RelayPageOptions {
  sessionId: string;
  allowedDomains: string[];
  onEvent: (ev: RelayEvent) => void;
}

class RelayLocator {
  constructor(private page: RelayPage, private selector: string) {}
  first(): RelayLocator { return this; }

  private async countVisible(): Promise<number> {
    const n = await this.page.evaluate((sel: string) => {
      const visibleSuffix = sel.endsWith(':visible');
      const base = visibleSuffix ? sel.slice(0, -':visible'.length) : sel;
      const list = Array.from(document.querySelectorAll(base));
      if (!visibleSuffix) return list.length;
      return list.filter(el => {
        const h = el as HTMLElement;
        const style = window.getComputedStyle(h);
        const rect = h.getBoundingClientRect();
        return style.display !== 'none' && style.visibility !== 'hidden' && (rect.width > 0 || rect.height > 0);
      }).length;
    }, this.selector);
    return Number(n) || 0;
  }
  count(): Promise<number> { return this.countVisible(); }

  click(opts: { timeout?: number } = {}): Promise<void> {
    return this.page.runCommand('click', { selector: this.selector, timeout: opts.timeout ?? 6000 }, (opts.timeout ?? 6000) + 6000).then(() => undefined);
  }
  fill(value: string): Promise<void> {
    return this.page.runCommand('fill', { selector: this.selector, value: String(value ?? '') }, 15000).then(() => undefined);
  }
  press(key: string): Promise<void> {
    return this.page.runCommand('press', { selector: this.selector, key: String(key) }, 15000).then(() => undefined);
  }
  selectOption(option: string | { label?: string; value?: string }): Promise<void> {
    return this.page.runCommand('selectOption', { selector: this.selector, option }, 15000).then(() => undefined);
  }
}

export class RelayPage {
  private currentUrl = 'about:blank';
  private currentTitle = '';
  private defaultTimeout = 7000;
  private prepared = false;
  private constructor(private sessionId: string, private allowedDomains: string[], private onEvent: (ev: RelayEvent) => void) {}

  /**
   * Connect to the relay and put the extension tab into a clean, scope-locked state. Transient
   * event subscriptions are attached first so nothing the navigate/scope commands emit is lost.
   */
  static async connect(opts: RelayPageOptions): Promise<RelayPage> {
    const page = new RelayPage(opts.sessionId, opts.allowedDomains, opts.onEvent);
    resetRelayEventBuffer(opts.sessionId);
    setRelayEventHandler(opts.sessionId, opts.onEvent);
    // Reset clears accumulated events and returns the dedicated tab to about:blank.
    await page.runCommand('reset', {}, 15000).catch(async (e) => { throw e; });
    await page.runCommand('setScope', { allowedDomains: opts.allowedDomains }, 15000);
    page.prepared = true;
    return page;
  }

  /** Issue a relay command and keep the cached URL/title in sync with returned state. */
  async runCommand(type: string, params: Record<string, unknown>, timeoutMs = 20000): Promise<any> {
    const res = await relayCommand(this.sessionId, { type, ...params }, timeoutMs);
    if (res && typeof res === 'object') {
      if (typeof (res as any).url === 'string' && (res as any).url) this.currentUrl = (res as any).url;
      if (typeof (res as any).title === 'string') this.currentTitle = (res as any).title;
    }
    return res ?? {};
  }

  setDefaultTimeout(ms: number): void { this.defaultTimeout = ms; }
  url(): string { return this.currentUrl; }

  async title(): Promise<string> {
    const r = await this.runCommand('title', {}, Math.max(this.defaultTimeout, 10000));
    return String(r?.title ?? this.currentTitle ?? '');
  }

  async evaluate(fn: unknown, arg?: unknown): Promise<any> {
    const expression = typeof fn === 'function'
      ? `(${fn.toString()})(${arg === undefined ? '' : JSON.stringify(arg)})`
      : String(fn);
    const r = await this.runCommand('evaluate', { expression, awaitPromise: true }, Math.max(this.defaultTimeout, 15000));
    if (r && typeof r === 'object' && 'value' in r) {
      const value = (r as any).value;
      if (value && typeof value === 'object') {
        if (typeof value.url === 'string' && value.url) this.currentUrl = value.url;
        if (typeof value.title === 'string') this.currentTitle = value.title;
      }
      return value;
    }
    return r;
  }

  async goto(url: string, opts: { waitUntil?: string; timeout?: number } = {}): Promise<{ status: () => number }> {
    const timeout = opts.timeout ?? 30000;
    const r = await this.runCommand('navigate', { url, timeout }, timeout + 8000);
    if (typeof r?.url === 'string' && r.url) this.currentUrl = r.url;
    if (typeof r?.title === 'string') this.currentTitle = r.title;
    return { status: () => Number(r?.status ?? 200) };
  }

  locator(selector: string): RelayLocator { return new RelayLocator(this, selector); }

  readonly mouse = {
    wheel: async (deltaX: number, deltaY: number): Promise<void> => {
      await this.runCommand('wheel', { deltaX, deltaY }, 12000);
    },
  };

  async waitForTimeout(ms: number): Promise<void> {
    await new Promise(resolve => setTimeout(resolve, Math.max(0, Math.min(Number(ms) || 0, 15000))));
  }

  async waitForLoadState(_state: 'load' | 'domcontentloaded' | 'networkidle' = 'domcontentloaded', opts: { timeout?: number } = {}): Promise<void> {
    const timeout = Math.min(Number(opts.timeout ?? 5000) || 5000, 12000);
    await this.runCommand('waitReady', { timeout }, timeout + 3000).catch(() => ({}));
  }

  async screenshot(opts: { type?: 'png' | 'jpeg' } = {}): Promise<Buffer | null> {
    try {
      const format = opts.type === 'jpeg' ? 'jpeg' : 'png';
      const r = await this.runCommand('screenshot', { format }, 20000);
      if (typeof r?.data === 'string' && r.data.length > 0) return Buffer.from(r.data, 'base64');
      return null;
    } catch { return null; }
  }

  video(): null { return null; }

  /** Ask the extension to deliver every queued event before the job persists evidence. */
  async flush(): Promise<void> {
    if (!this.prepared) return;
    await this.runCommand('flushEvents', {}, 8000);
  }

  /** Clear per-run state on the extension tab without disconnecting the relay session. */
  async release(): Promise<void> {
    if (!this.prepared) return;
    this.prepared = false;
    await this.runCommand('release', {}, 8000).catch(() => ({}));
  }

  async close(): Promise<void> { /* The extension owns the tab; the relay session stays connected. */ }

  pendingCommands(): number { return relayPendingCount(this.sessionId); }
}
