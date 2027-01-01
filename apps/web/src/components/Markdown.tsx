import React from 'react';

function inline(text: string, keyPrefix: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\)|\*[^*\n]+\*)/g;
  let last = 0; let m: RegExpExecArray | null; let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    const key = `${keyPrefix}-${i++}`;
    if (tok.startsWith('`')) out.push(<code key={key}>{tok.slice(1, -1)}</code>);
    else if (tok.startsWith('**')) out.push(<strong key={key}>{tok.slice(2, -2)}</strong>);
    else if (tok.startsWith('[')) {
      const mm = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(tok);
      if (mm) {
        const href = mm[2];
        const safe = /^(https?:|mailto:|\/|#)/i.test(href);
        out.push(safe
          ? <a key={key} href={href} target={href.startsWith('http') ? '_blank' : undefined} rel="noreferrer noopener">{mm[1]}</a>
          : <span key={key}>{mm[1]}</span>);
      } else out.push(tok);
    } else if (tok.startsWith('*')) out.push(<em key={key}>{tok.slice(1, -1)}</em>);
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function splitRow(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
}

export function Markdown({ text }: { text: string }) {
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0; let k = 0;
  const key = (p: string) => `${p}-${k++}`;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (/^```/.test(line)) {
      const buf: string[] = []; i++;
      while (i < lines.length && !/^```/.test(lines[i])) { buf.push(lines[i]); i++; }
      i++;
      blocks.push(<pre key={key('code')} className="md-code"><code>{buf.join('\n')}</code></pre>);
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      const level = Math.min(6, h[1].length);
      const Tag = (`h${Math.min(level + 1, 6)}`) as any;
      blocks.push(<Tag key={key('h')} className={`md-h md-h${level}`}>{inline(h[2], key('hi'))}</Tag>);
      i++; continue;
    }
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) { blocks.push(<hr key={key('hr')} />); i++; continue; }
    if (/^\s*\|/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      const head = splitRow(line); i += 2;
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) { rows.push(splitRow(lines[i])); i++; }
      blocks.push(
        <div key={key('table')} className="md-table-wrap">
          <table className="md-table">
            <thead><tr>{head.map((c, ci) => <th key={ci}>{inline(c, key('th'))}</th>)}</tr></thead>
            <tbody>{rows.map((r, ri) => <tr key={ri}>{r.map((c, ci) => <td key={ci}>{inline(c, key('td'))}</td>)}</tr>)}</tbody>
          </table>
        </div>
      );
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      const buf: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) { buf.push(lines[i].replace(/^\s*>\s?/, '')); i++; }
      blocks.push(<blockquote key={key('bq')}>{inline(buf.join(' '), key('bqi'))}</blockquote>);
      continue;
    }
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: { text: string; depth: number }[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const depth = Math.floor((/^\s*/.exec(lines[i])?.[0].length ?? 0) / 2);
        let txt = lines[i].replace(/^\s*[-*+]\s+/, ''); i++;
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*[-*+]\s+/.test(lines[i])) { txt += ' ' + lines[i].trim(); i++; }
        items.push({ text: txt, depth });
      }
      blocks.push(
        <ul key={key('ul')} className="md-list">
          {items.map((it, idx) => {
            const task = /^\[( |x|X)\]\s*/.exec(it.text);
            const body = task ? it.text.replace(/^\[( |x|X)\]\s*/, '') : it.text;
            return (
              <li key={idx} style={{ marginLeft: it.depth * 18 }} className={task ? 'md-task' : undefined}>
                {task ? <span className={`md-check ${task[1].toLowerCase() === 'x' ? 'on' : ''}`} aria-hidden="true" /> : null}
                {inline(body, key('li'))}
              </li>
            );
          })}
        </ul>
      );
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) { items.push(lines[i].replace(/^\s*\d+[.)]\s+/, '')); i++; }
      blocks.push(<ol key={key('ol')} className="md-list">{items.map((it, idx) => <li key={idx}>{inline(it, key('oli'))}</li>)}</ol>);
      continue;
    }
    const para: string[] = [line]; i++;
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|\s*[-*+]\s|\s*\d+[.)]\s|\s*>|\s*\|)/.test(lines[i])) { para.push(lines[i]); i++; }
    blocks.push(<p key={key('p')}>{inline(para.join(' '), key('pi'))}</p>);
  }
  return <div className="md">{blocks}</div>;
}
