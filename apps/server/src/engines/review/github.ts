import crypto from 'node:crypto';

const API = 'https://api.github.com';
export class GitHubError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; this.name = 'GitHubError'; }
}

export class GitHubClient {
  constructor(private token: string) {}
  async request<T = any>(method: string, path: string, body?: unknown, opts: { accept?: string; raw?: boolean } = {}): Promise<T> {
    const res = await fetch(path.startsWith('http') ? path : `${API}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.token}`, accept: opts.accept ?? 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28', 'user-agent': 'DryLaunch/0.1', ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      let msg = txt.slice(0, 400);
      try { msg = JSON.parse(txt).message ?? msg; } catch {}
      throw new GitHubError(res.status, `GitHub API ${res.status}: ${msg}`);
    }
    if (opts.raw) return (await res.text()) as unknown as T;
    const ct = res.headers.get('content-type') ?? '';
    return (ct.includes('json') ? await res.json() : await res.text()) as T;
  }
  getRepo(owner: string, repo: string) { return this.request('GET', `/repos/${owner}/${repo}`); }
  getPull(owner: string, repo: string, number: number) { return this.request('GET', `/repos/${owner}/${repo}/pulls/${number}`); }
  async listPullFiles(owner: string, repo: string, number: number) {
    const out: any[] = [];
    for (let page = 1; page <= 10; page++) {
      const batch = await this.request<any[]>('GET', `/repos/${owner}/${repo}/pulls/${number}/files?per_page=100&page=${page}`);
      out.push(...batch);
      if (batch.length < 100) break;
    }
    return out;
  }
  async getFile(owner: string, repo: string, path: string, ref: string): Promise<string | null> {
    try {
      const data: any = await this.request('GET', `/repos/${owner}/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(ref)}`);
      if (!data || data.type !== 'file') return null;
      if (data.size > 200_000) return null;
      const content = String(data.content ?? '').replace(/\n/g, '');
      return Buffer.from(content, data.encoding === 'base64' ? 'base64' : 'utf8').toString('utf8');
    } catch { return null; }
  }
  async createReview(owner: string, repo: string, number: number, body: string, comments: { path: string; line: number; body: string }[], event: 'COMMENT' | 'REQUEST_CHANGES' | 'APPROVE' = 'COMMENT') {
    const payload = { commit_id: undefined as string | undefined, body, event, comments: comments.slice(0, 40).map(c => ({ path: c.path, line: c.line, side: 'RIGHT', body: c.body })) };
    try {
      const data: any = await this.request('POST', `/repos/${owner}/${repo}/pulls/${number}/reviews`, payload);
      return { id: String(data.id), url: data.html_url, inlineCount: payload.comments.length, fallback: false };
    } catch (e) {
      if (comments.length && e instanceof GitHubError && (e.status === 422 || e.status === 403)) {
        const data: any = await this.request('POST', `/repos/${owner}/${repo}/pulls/${number}/reviews`, { body, event });
        return { id: String(data.id), url: data.html_url, inlineCount: 0, fallback: true, note: e.message };
      }
      throw e;
    }
  }
  createIssueComment(owner: string, repo: string, number: number, body: string) {
    return this.request('POST', `/repos/${owner}/${repo}/issues/${number}/comments`, { body });
  }
}

export function verifyWebhookSignature(secret: string, rawBody: string | Buffer, signatureHeader: string | undefined): boolean {
  if (!secret || !signatureHeader?.startsWith('sha256=')) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(expected); const b = Buffer.from(signatureHeader);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function splitRepo(full: string): { owner: string; repo: string } {
  const [owner, repo] = full.split('/');
  if (!owner || !repo) throw new Error('Repository must be in owner/name format');
  return { owner, repo };
}
