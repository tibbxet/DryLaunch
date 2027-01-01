import type { Confidence, Severity } from '@drylaunch/shared';

export interface ReviewFinding {
  title: string; severity: Severity; confidence: Confidence; category: string; filePath: string;
  line: number | null; description: string; impact: string; remediation: string; source: 'static' | 'ai';
  evidenceSnippet?: string;
}

export interface ReviewFile {
  path: string; status: string; patch: string; content?: string; additions: number; deletions: number; changes: number;
}

export interface AddedLine { line: number; text: string }

export const DEFAULT_EXCLUDED_PATHS = [
  'node_modules/**', 'dist/**', 'build/**', 'coverage/**', 'vendor/**', '.git/**', '*.lock', 'package-lock.json',
  'pnpm-lock.yaml', 'yarn.lock', '*.min.js', '*.min.css', '*.map', '*.snap',
];
export const DEFAULT_IGNORED_EXTENSIONS = [
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.svg', '.pdf', '.zip', '.gz', '.woff', '.woff2', '.ttf', '.mp4', '.mp3', '.wasm', '.lock',
];

export interface ReviewConfig {
  strictness: 'lenient' | 'balanced' | 'strict';
  tone: 'constructive' | 'direct' | 'formal';
  severityThreshold: Severity;
  excludedPaths: string[];
  ignoredExtensions: string[];
  customRules: string[];
  instructions: string;
  maxFiles: number;
  maxDiffChars: number;
  maxContextChars: number;
  maxReviewSize: number;
  chunkChars: number;
  useAI: boolean;
  postComments: boolean;
  concurrency: number;
}

export function defaultReviewConfig(overrides: Partial<ReviewConfig> = {}): ReviewConfig {
  return {
    strictness: 'balanced', tone: 'constructive', severityThreshold: 'low',
    excludedPaths: [...DEFAULT_EXCLUDED_PATHS], ignoredExtensions: [...DEFAULT_IGNORED_EXTENSIONS],
    customRules: [], instructions: '', maxFiles: 120, maxDiffChars: 180000, maxContextChars: 14000,
    maxReviewSize: 180000, chunkChars: 24000, useAI: true, postComments: true, concurrency: 3, ...overrides,
  };
}

export function globToRegex(glob: string): RegExp {
  let g = glob.trim();
  if (!g) return /^$/;
  g = g.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  g = g.replace(/\*\*/g, '§§').replace(/\*/g, '[^/]*').replace(/§§/g, '.*').replace(/\?/g, '[^/]');
  return new RegExp(`^${g}$`);
}

export function isExcluded(filePath: string, config: ReviewConfig): boolean {
  const ext = filePath.includes('.') ? '.' + filePath.split('.').pop()!.toLowerCase() : '';
  if (config.ignoredExtensions.map(e => e.toLowerCase()).includes(ext)) return true;
  return config.excludedPaths.some(p => globToRegex(p).test(filePath) || (p.endsWith('/**') && filePath.startsWith(p.slice(0, -2) + '/')));
}

/** Parse unified diff into per-file patches. */
export function parseUnifiedDiff(diff: string): { path: string; oldPath?: string; patch: string; status: string; additions: number; deletions: number }[] {
  const out: { path: string; oldPath?: string; patch: string; status: string; additions: number; deletions: number }[] = [];
  const lines = diff.replace(/\r\n/g, '\n').split('\n');
  let cur: { path: string; oldPath?: string; lines: string[]; status: string; additions: number; deletions: number } | null = null;
  const flush = () => {
    if (!cur) return;
    let patch = cur.lines.join('\n');
    const plus = patch.indexOf('@@');
    if (!cur.path.startsWith('/dev/null') && plus >= 0) {
      patch = patch.slice(plus);
      cur.status = cur.lines.some(l => l.startsWith('new file mode')) ? 'added' : cur.lines.some(l => l.startsWith('deleted file mode')) ? 'removed' : cur.lines.some(l => l.startsWith('rename from')) ? 'renamed' : 'modified';
      out.push({ path: cur.path, oldPath: cur.oldPath, patch, status: cur.status, additions: cur.additions, deletions: cur.deletions });
    }
    cur = null;
  };
  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      flush();
      const m = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
      cur = { path: m?.[2] ?? 'unknown', oldPath: m?.[1], lines: [line], status: 'modified', additions: 0, deletions: 0 };
    } else if (cur) {
      cur.lines.push(line);
      if (line.startsWith('+++ b/')) cur.path = line.slice(6);
      else if (line.startsWith('--- a/')) cur.oldPath = line.slice(6);
      else if (line.startsWith('+') && !line.startsWith('+++')) cur.additions++;
      else if (line.startsWith('-') && !line.startsWith('---')) cur.deletions++;
    }
  }
  flush();
  return out;
}

/** Return added/changed lines with their line numbers in the new file. */
export function addedLines(file: ReviewFile): AddedLine[] {
  const res: AddedLine[] = [];
  if (file.patch && file.patch.includes('@@')) {
    let newLine = 0; let inHunk = false;
    for (const raw of file.patch.split('\n')) {
      const m = raw.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (m) { newLine = Number(m[1]); inHunk = true; continue; }
      if (!inHunk) continue;
      if (raw.startsWith('+') && !raw.startsWith('+++')) { res.push({ line: newLine, text: raw.slice(1) }); newLine++; }
      else if (raw.startsWith('-') && !raw.startsWith('---')) { /* old line only */ }
      else if (raw.startsWith(' ')) { newLine++; }
      else if (raw.startsWith('\\')) { /* no newline marker */ }
    }
    return res;
  }
  if (file.content) {
    return file.content.split('\n').map((text, i) => ({ line: i + 1, text }));
  }
  return res;
}

interface Rule {
  id: string; category: string; test: RegExp; severity: Severity; confidence: Confidence; languages?: string[];
  title: (m: RegExpMatchArray, line: string) => string;
  description: (line: string, path: string) => string;
  impact: string; remediation: string;
  exclude?: (line: string) => boolean;
}

const isPlaceholder = (v: string) => /^(?:x{3,}|\*{3,}|\.{3,}|changeme|change-me|your[_-]|example|placeholder|dummy|test|secret|password|token|null|undefined|process\.env|os\.environ|import\.meta\.env)/i.test(v.trim());

const RULES: Rule[] = [
  {
    id: 'hardcoded-secret', category: 'security', severity: 'high', confidence: 'likely',
    test: /\b(?:api[_-]?key|apikey|secret[_-]?key|client[_-]?secret|access[_-]?token|auth[_-]?token|private[_-]?key|db[_-]?password|database[_-]?password)\b\s*[:=]\s*["'`]([^"'`\n]{10,})["'`]/i,
    title: () => 'Hardcoded credential in source', exclude: (line) => { const m = line.match(/["'`]([^"'`\n]{10,})["'`]/); return !m || isPlaceholder(m[1]); },
    description: (_l, p) => `A credential-like value is assigned as a string literal in ${p}. Committed secrets remain in version history even after removal.`,
    impact: 'Anyone with repository access (or anyone if the repository becomes public) can reuse the credential to access the associated service.',
    remediation: 'Revoke and rotate the exposed credential immediately, then load it from a secret manager or environment variable that is not committed.',
  },
  {
    id: 'reject-unauthorized-false', category: 'security', severity: 'high', confidence: 'confirmed',
    test: /\brejectUnauthorized\s*:\s*false\b|\bNODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0/,
    title: () => 'TLS certificate verification disabled',
    description: () => 'TLS certificate validation is explicitly disabled. Every connection made through this client can be intercepted by a machine-in-the-middle.',
    impact: 'Credentials and response data can be read or modified by an attacker on the network path.',
    remediation: 'Remove the option, trust the correct CA bundle, and restrict development overrides to local test tooling that never ships.',
  },
  {
    id: 'sql-interpolation', category: 'database', severity: 'high', confidence: 'likely',
    test: /\b(?:query|execute|exec|raw|prepare)\s*\(\s*(?:`[^`]*\$\{[^}]+\}[^`]*`|["'][^"']*(?:SELECT|INSERT|UPDATE|DELETE|WHERE)[^"']*["']\s*\+)/i,
    title: () => 'SQL statement built with string interpolation',
    description: () => 'A SQL statement is assembled from a template literal or concatenation, so external input can change the query structure.',
    impact: 'User-controlled values may alter query logic, enabling SQL injection, data disclosure or modification.',
    remediation: 'Use parameterized queries or the query builder’s binding syntax (for example `WHERE id = ?` with `[id]`) instead of embedding values in SQL text.',
    exclude: (line) => /\$\{\s*(?:Number|parseInt|parseFloat)\(/.test(line),
  },
  {
    id: 'command-injection', category: 'security', severity: 'high', confidence: 'likely',
    test: /\b(?:exec|execSync|spawnSync|execFileSync)\s*\(\s*(?:`[^`]*\$\{[^}]+\}|["'][^"']*["']\s*\+)|os\.system\s*\(\s*(?:f?["'][^"']*\{|\w+\s*\+)/,
    title: () => 'Shell command includes dynamic values',
    description: () => 'A command is passed to a shell with interpolated or concatenated data, which can be interpreted as shell syntax.',
    impact: 'Untrusted input could execute arbitrary commands with the process’s privileges.',
    remediation: 'Use an argument-array API (execFile/spawn without `shell: true`) and validate every dynamic argument with an allowlist.',
  },
  {
    id: 'dynamic-code-exec', category: 'security', severity: 'high', confidence: 'likely',
    test: /\beval\s*\(|\bnew\s+Function\s*\(|(?<!\.)\bexec\s*\(\s*(?:code|source|input|request\.)/,
    title: () => 'Dynamic code execution',
    description: () => 'Code is constructed and executed at runtime from a string. If any part is influenced by users, this becomes a direct code-execution path.',
    impact: 'An attacker who controls the evaluated string can run arbitrary code in the application process.',
    remediation: 'Replace eval/new Function with explicit parsing or a lookup table of allowed operations. If absolutely required, isolate it and strictly validate input.',
    exclude: (line) => /(?:test|spec)\.(?:[jt]sx?)$/.test(line) || /\bnew RegExp\(/.test(line),
  },
  {
    id: 'xss-sink', category: 'security', severity: 'medium', confidence: 'likely',
    test: /\.innerHTML\s*=\s*(?!["'`][^"'`$]*["'`]\s*;?$)|dangerouslySetInnerHTML\s*=\s*\{\s*\{\s*__html\s*:\s*(?!["'`])|document\.write\s*\(|v-html\s*=\s*["'](?!["'])/,
    title: () => 'Untrusted content written to an HTML sink',
    description: () => 'Dynamic content is assigned to an HTML interpretation sink. Without sanitization this enables cross-site scripting.',
    impact: 'Script injected through the data can act as the signed-in user, read page data and perform actions on their behalf.',
    remediation: 'Prefer textContent or framework-native escaping. If HTML is required, sanitize it with a maintained sanitizer such as DOMPurify before rendering.',
  },
  {
    id: 'python-shell-true', category: 'security', severity: 'high', confidence: 'likely',
    test: /\bsubprocess\.(?:run|Popen|call|check_output|check_call)\s*\([^)]*shell\s*=\s*True/,
    title: () => 'subprocess invoked with shell=True',
    description: () => 'A subprocess is launched through a system shell. Interpolated arguments can be interpreted as shell commands.',
    impact: 'Command injection is possible if any argument derives from user input.',
    remediation: 'Pass an argument list with `shell=False` and validate dynamic values.',
  },
  {
    id: 'python-unsafe-deserialize', category: 'security', severity: 'high', confidence: 'likely',
    test: /\b(?:pickle|dill|cMarshal|marshal)\.loads?\s*\(|\byaml\.load\s*\((?!.*Loader\s*=\s*(?:yaml\.)?SafeLoader)/,
    title: () => 'Unsafe deserialization',
    description: () => 'A deserializer capable of constructing arbitrary objects is used on data that may be untrusted.',
    impact: 'Crafted payloads can execute arbitrary code or corrupt application state.',
    remediation: 'Use JSON for data exchange, or `yaml.safe_load` / an explicit safe loader. Never deserialize untrusted bytes with pickle.',
  },
  {
    id: 'tls-verify-off-python', category: 'security', severity: 'high', confidence: 'confirmed',
    test: /\bverify\s*=\s*False\b/,
    title: () => 'TLS certificate verification disabled',
    description: () => 'An HTTP client call sets `verify=False`, disabling certificate validation.',
    impact: 'Traffic can be intercepted and modified without detection.',
    remediation: 'Remove `verify=False` and configure the correct CA bundle where needed.',
  },
  {
    id: 'jwt-decode-without-verify', category: 'security', severity: 'high', confidence: 'likely',
    test: /\bjwt\.decode\s*\(/,
    title: () => 'JWT decoded without signature verification',
    description: () => '`jwt.decode` reads token claims without checking the signature. Claims from such a token must not be trusted for authorization.',
    impact: 'Attackers can forge arbitrary claims and impersonate other users if this value drives access decisions.',
    remediation: 'Use `jwt.verify(token, key, { algorithms: [...] })` before trusting any claim.',
  },
  {
    id: 'weak-hash', category: 'security', severity: 'medium', confidence: 'likely',
    test: /createHash\s*\(\s*["'](?:md5|sha1)["']\s*\)|hashlib\.(?:md5|sha1)\s*\(/i,
    title: () => 'Weak cryptographic hash (MD5/SHA-1)',
    description: () => 'MD5 or SHA-1 is used. Both are unsuitable for password storage or signatures.',
    impact: 'If used for passwords or integrity checks, collisions and fast offline cracking weaken security.',
    remediation: 'Use scrypt/argon2/bcrypt for passwords and SHA-256 or better for non-password digests.',
    exclude: (line) => /cache|etag|checksum|fingerprint|gravatar|non[-_ ]?security/i.test(line),
  },
  {
    id: 'empty-catch', category: 'error-handling', severity: 'low', confidence: 'confirmed',
    test: /catch\s*(?:\([^)]*\))?\s*\{\s*\}\s*;?$|catch\s*\{\s*\/\/[^}]*\}\s*$/,
    title: () => 'Empty catch block silently swallows errors',
    description: () => 'Errors raised in the try block are discarded without logging, recovery or rethrowing.',
    impact: 'Failures become invisible, leaving operations partially applied and making production incidents hard to diagnose.',
    remediation: 'Handle the failure explicitly, log it with context, or rethrow after cleanup. If ignoring is intentional, document why in the catch block.',
  },
  {
    id: 'bare-except-python', category: 'error-handling', severity: 'low', confidence: 'likely',
    test: /^\s*except\s*(?:Exception\s*)?:\s*(?:pass)?\s*$/,
    title: () => 'Broad or silent exception handler',
    description: () => 'A bare or broad `except` hides unexpected failures and can mask cancellation or programming errors.',
    impact: 'Bugs are swallowed and the program continues in an invalid state.',
    remediation: 'Catch the specific exception types you can handle; log unexpected failures and re-raise them.',
  },
  {
    id: 'open-redirect', category: 'security', severity: 'medium', confidence: 'potential',
    test: /\b(?:res\.)?redirect\s*\(\s*(?:req\.(?:query|params|body)\.\w+|request\.(?:args|form)\.get\()/,
    title: () => 'Redirect target taken from request input',
    description: () => 'A redirect destination is read from user-controlled parameters without an obvious allowlist check on this line.',
    impact: 'If unvalidated, attackers can use the trusted domain to redirect users to phishing or malware sites.',
    remediation: 'Allow only relative paths or validate against an explicit allowlist of hosts/paths before redirecting.',
  },
  {
    id: 'debug-console', category: 'maintainability', severity: 'info', confidence: 'confirmed',
    test: /(?<![\w.])console\.(?:log|debug)\s*\(/,
    title: () => 'Debug logging left in production path',
    description: () => 'A console debug statement was added. Debug logs can leak data and add noise in production.',
    impact: 'Low direct impact; may expose request context and clutter logs.',
    remediation: 'Use the project logger at an appropriate level, or remove the statement.',
  },
];

function lineLooksLikeCommentOrImport(line: string): boolean {
  return /^\s*(?:\/\/|#(?!\s*include)|\*|\/\*)\s/.test(line);
}

/** Deterministic static analysis over added lines. No AI required; findings are evidence-based pattern matches. */
export function staticAnalyzeFile(file: ReviewFile, config: ReviewConfig): ReviewFinding[] {
  const findings: ReviewFinding[] = [];
  const pathLower = file.path.toLowerCase();
  const isTest = /(?:^|\/)(?:__tests__|tests?|spec)\/|\.(?:test|spec)\.[jt]sx?$/.test(pathLower);
  for (const { line, text } of addedLines(file)) {
    if (text.length > 2000) continue;
    if (lineLooksLikeCommentOrImport(text) && !/^\s*#\s*(?:os\.system|eval)/.test(text)) continue;
    for (const rule of RULES) {
      if (rule.languages && !rule.languages.some(l => pathLower.endsWith(l))) continue;
      if (rule.exclude?.(text)) continue;
      if (rule.id === 'debug-console' && (isTest || config.strictness !== 'strict')) continue;
      if (rule.id === 'xss-sink' && /dompurify|sanitize|sanitizeHtml/i.test(text)) continue;
      const m = text.match(rule.test);
      if (!m) continue;
      findings.push({
        title: rule.title(m, text), severity: rule.severity, confidence: rule.confidence, category: rule.category,
        filePath: file.path, line, description: rule.description(text, file.path), impact: rule.impact, remediation: rule.remediation,
        source: 'static', evidenceSnippet: text.trim().slice(0, 240),
      });
    }
  }
  // Dependency changes (informational, not a defect)
  if (/(?:^|\/)package\.json$/.test(file.path)) {
    for (const { line, text } of addedLines(file)) {
      const m = text.match(/^\s*"(@?[a-z0-9][\w./-]*)"\s*:\s*"([~^<>=]*\d[^"]*)"/);
      if (m && !['name', 'version'].includes(m[1])) {
        findings.push({
          title: `Dependency changed: ${m[1]} ${m[2]}`, severity: 'info', confidence: 'confirmed', category: 'dependencies',
          filePath: file.path, line, source: 'static', evidenceSnippet: text.trim().slice(0, 200),
          description: `This change adds or updates the dependency \`${m[1]}\` at version range \`${m[2]}\`. Review its maintenance status, license and transitive footprint.`,
          impact: 'New or changed dependencies expand the supply-chain and maintenance surface.',
          remediation: 'Confirm the dependency is necessary, actively maintained and license-compatible; run the full test suite and dependency audit after the update.',
        });
      }
    }
  }
  return findings;
}

export function staticAnalyze(files: ReviewFile[], config: ReviewConfig, onFile?: (path: string, findings: ReviewFinding[]) => void): ReviewFinding[] {
  const all: ReviewFinding[] = [];
  for (const file of files) {
    const fs = staticAnalyzeFile(file, config);
    onFile?.(file.path, fs);
    all.push(...fs);
  }
  const seen = new Set<string>();
  return all.filter(f => {
    const k = `${f.filePath}:${f.line}:${f.category}:${f.title.toLowerCase()}`;
    if (seen.has(k)) return false; seen.add(k); return true;
  });
}
