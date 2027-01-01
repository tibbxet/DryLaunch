import type { FastifyRequest } from 'fastify';
import { audit, get } from '../db.ts';

export function httpError(message: string, statusCode = 400, code?: string, details?: unknown) {
  // `expose` marks deliberately authored HTTP errors whose message is safe to return to clients,
  // even for 5xx codes such as 502 from an upstream provider or GitHub.
  return Object.assign(new Error(message), { statusCode, code: code ?? 'request_error', details, expose: true });
}

export function requireProjectRow(projectId: string): any {
  const p = get<any>('SELECT * FROM projects WHERE id=?', projectId);
  if (!p) throw httpError('Project not found', 404, 'project_not_found');
  return p;
}

export function recordAudit(request: FastifyRequest, action: string, entityType?: string, entityId?: string | null, projectId?: string | null, metadata?: unknown) {
  audit({
    userId: request.user?.id ?? null, projectId: projectId ?? null, action, entityType, entityId: entityId ?? undefined,
    metadata, ip: request.ip,
  });
}

/** Escape text for safe HTML export. */
export function escapeHtml(s: string): string {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * Small, dependency-free Markdown → HTML renderer for report exports. Handles headings, fenced
 * code, simple tables, unordered/ordered lists, blockquotes, horizontal rules, bold/italic and
 * inline code. Everything is HTML-escaped first, so reports can never inject markup.
 */
export function markdownToHtml(md: string): string {
  const lines = String(md ?? '').replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let inCode = false; let list: 'ul' | 'ol' | null = null; let tableRows: string[][] = []; let para: string[] = [];
  const inline = (s: string) => escapeHtml(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" rel="noopener noreferrer">$1</a>');
  const flushList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } };
  const flushTable = () => {
    if (!tableRows.length) return;
    const rows = tableRows; tableRows = [];
    if (rows.length >= 2 && rows[1].every(c => /^:?-{2,}:?$/.test(c.trim()))) {
      out.push('<table><thead><tr>' + rows[0].map(c => `<th>${inline(c.trim())}</th>`).join('') + '</tr></thead><tbody>');
      for (const r of rows.slice(2)) out.push('<tr>' + r.map(c => `<td>${inline(c.trim())}</td>`).join('') + '</tr>');
      out.push('</tbody></table>');
    } else {
      for (const r of rows) out.push(`<p>${inline(r.join(' | '))}</p>`);
    }
  };
  for (const rawLine of lines) {
    const line = rawLine;
    if (inCode) {
      if (/^```/.test(line.trim())) { out.push('</code></pre>'); inCode = false; } else out.push(escapeHtml(line));
      continue;
    }
    if (/^```/.test(line.trim())) { flushPara(); flushList(); flushTable(); inCode = true; out.push('<pre><code>'); continue; }
    if (/^\s*$/.test(line)) { flushPara(); flushList(); flushTable(); continue; }
    if (line.includes('|') && /^\s*\|.*\|\s*$/.test(line)) {
      flushPara(); flushList();
      tableRows.push(line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|'));
      continue;
    }
    flushTable();
    const hm = line.match(/^(#{1,6})\s+(.*)$/);
    if (hm) { flushPara(); flushList(); const lvl = hm[1].length; out.push(`<h${lvl}>${inline(hm[2])}</h${lvl}>`); continue; }
    if (/^\s*([-*_])\s*\1\s*\1[-*_\s]*$/.test(line)) { flushPara(); flushList(); out.push('<hr />'); continue; }
    const bq = line.match(/^>\s?(.*)$/);
    if (bq) { flushPara(); flushList(); out.push(`<blockquote>${inline(bq[1])}</blockquote>`); continue; }
    const ul = line.match(/^\s*[-*+]\s+(.*)$/);
    if (ul) { flushPara(); if (list !== 'ul') { flushList(); out.push('<ul>'); list = 'ul'; } out.push(`<li>${inline(ul[1])}</li>`); continue; }
    const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (ol) { flushPara(); if (list !== 'ol') { flushList(); out.push('<ol>'); list = 'ol'; } out.push(`<li>${inline(ol[1])}</li>`); continue; }
    flushList(); para.push(line.trim());
  }
  if (inCode) out.push('</code></pre>');
  flushPara(); flushList(); flushTable();
  return out.join('\n');
}

export function reportHtmlDocument(title: string, markdown: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: light; }
  body { font: 15px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #172033; background: #f5f7fb; margin: 0; padding: 32px 16px; }
  article { max-width: 880px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f2; border-radius: 14px; padding: 36px 44px; box-shadow: 0 10px 30px rgba(20, 35, 80, .06); }
  h1 { font-size: 28px; line-height: 1.25; margin: 0 0 18px; }
  h2 { font-size: 21px; margin-top: 34px; padding-bottom: 6px; border-bottom: 1px solid #e7ecf5; }
  h3 { font-size: 17px; margin-top: 24px; }
  p, li { color: #24304a; }
  code { background: #eef2f9; padding: 1px 5px; border-radius: 5px; font-size: 0.9em; }
  pre { background: #0f172a; color: #e6edf7; padding: 14px 16px; border-radius: 10px; overflow-x: auto; }
  pre code { background: transparent; padding: 0; color: inherit; }
  table { border-collapse: collapse; width: 100%; margin: 14px 0; font-size: 13.5px; display: block; overflow-x: auto; }
  th, td { border: 1px solid #dde5f0; padding: 7px 10px; text-align: left; vertical-align: top; }
  th { background: #f2f6fc; font-weight: 600; }
  blockquote { margin: 12px 0; padding: 8px 14px; border-left: 4px solid #9db4e8; background: #f6f9ff; color: #36435f; }
  hr { border: 0; border-top: 1px solid #e2e8f2; margin: 26px 0; }
  a { color: #2456c9; }
  header { max-width: 880px; margin: 0 auto 14px; color: #66738f; font-size: 12.5px; display: flex; justify-content: space-between; }
  footer { max-width: 880px; margin: 18px auto 0; color: #7a869f; font-size: 12px; }
  @media print { body { background: #fff; padding: 0; } article { border: 0; box-shadow: none; padding: 0; } }
</style></head>
<body>
<header><span>DryLaunch report</span><span>${escapeHtml(new Date().toISOString())}</span></header>
<article>
${markdownToHtml(markdown)}
</article>
<footer>Generated by DryLaunch. Findings marked “potential” or “likely” are not confirmed until verified.</footer>
</body></html>`;
}
