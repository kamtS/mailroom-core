import { readFileSync } from 'node:fs';
import { styles } from './view.js';

export const HELP_PAGES = [
  { slug: '', file: 'README.md', title: 'Help' },
  { slug: 'install', file: 'install.md', title: 'Install' },
  { slug: 'getting-started', file: 'getting-started.md', title: 'Getting started' },
  { slug: 'user-guide', file: 'user-guide.md', title: 'Using Mailroom' },
  { slug: 'assistant-setup', file: 'assistant-setup.md', title: 'Assistant setup' },
  { slug: 'troubleshooting', file: 'troubleshooting.md', title: 'Troubleshooting' },
  { slug: 'operations', file: 'operations.md', title: 'Operations' },
  { slug: 'chat', file: 'chat.md', title: 'Google Chat (experimental)' },
  { slug: 'calendar', file: 'calendar.md', title: 'Google Calendar (experimental)' },
  { slug: 'providers', file: 'providers.md', title: 'Mailbox providers' },
  { slug: 'reference', file: 'reference.md', title: 'Tool and CLI reference' },
  { slug: 'security-model', file: 'security-model.md', title: 'Security model' },
] as const;
const escape = (value: string): string => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const helpPath = (slug: string): string => '/owner/help' + (slug ? '/' + slug : '');
export function safeHelpLink(target: string): string | undefined {
  if (/^#[a-z0-9_-]+$/.test(target)) return target;
  const [file, anchor] = target.split('#');
  const page = HELP_PAGES.find((item) => item.file === file?.replace(/^\.\//, ''));
  if (page && (!anchor || /^[a-z0-9_-]+$/.test(anchor))) return helpPath(page.slug) + (anchor ? '#' + anchor : '');
  if (HELP_PAGES.some((item) => helpPath(item.slug) === target) || target === '/') return target;
  try { const url = new URL(target); if (url.protocol === 'https:' && !url.username && !url.password && !/[\s\\]/.test(target)) return url.href; } catch { /* Unrecognised links remain plain text. */ }
  return undefined;
}
function inline(source: string): string {
  const pattern = /`([^`\n]{1,2048})`|\[([^\]\n]{1,500})\]\(([^)\n]{1,2048})\)|\*\*([^*\n]{1,2048})\*\*/g;
  let output = ''; let cursor = 0;
  for (const match of source.matchAll(pattern)) {
    output += escape(source.slice(cursor, match.index));
    if (match[1] !== undefined) output += '<code>' + escape(match[1]) + '</code>';
    else if (match[2] !== undefined) { const href = safeHelpLink(match[3]!); output += href ? '<a href="' + escape(href) + '" rel="noreferrer">' + escape(match[2]) + '</a>' : escape(match[2]); }
    else output += '<strong>' + escape(match[4]!) + '</strong>';
    cursor = match.index + match[0].length;
  }
  return output + escape(source.slice(cursor));
}

/** Small, deliberately limited Markdown subset. Raw HTML and unsafe links never become markup. */
export function renderHelpMarkdown(source: string): string {
  if (Buffer.byteLength(source) > 131_072) throw new Error('Guide exceeds size limit.');
  const lines = source.replace(/\r\n/g, '\n').split('\n'); const output: string[] = []; const ids = new Map<string, number>();
  for (let i = 0; i < lines.length;) {
    const line = lines[i]!;
    if (!line.trim()) { i++; continue; }
    if (line.startsWith('```')) { const code: string[] = []; i++; while (i < lines.length && !lines[i]!.startsWith('```')) code.push(lines[i++]!); i++; output.push('<pre><code>' + escape(code.join('\n')) + '</code></pre>'); continue; }
    const heading = /^(#{1,4})\s+(.+)$/.exec(line);
    if (heading) { const base = heading[2]!.toLowerCase().replace(/[^a-z0-9\s-]/g, '').trim().replace(/\s+/g, '-'); const count = ids.get(base) ?? 0; ids.set(base, count + 1); const id = base + (count ? '-' + count : ''); output.push('<h' + heading[1]!.length + ' id="' + escape(id) + '">' + inline(heading[2]!) + '</h' + heading[1]!.length + '>'); i++; continue; }
    if (line.startsWith('|') && /^\|[\s:|-]+\|\s*$/.test(lines[i + 1] ?? '')) {
      const cells = (row: string, tag: string): string => row.trim().replace(/^\||\|$/g, '').split('|').map((cell) => '<' + tag + '>' + inline(cell.trim()) + '</' + tag + '>').join('');
      output.push('<div class="table-scroll"><table><thead><tr>' + cells(line, 'th') + '</tr></thead><tbody>'); i += 2;
      while (i < lines.length && lines[i]!.startsWith('|')) output.push('<tr>' + cells(lines[i++]!, 'td') + '</tr>'); output.push('</tbody></table></div>'); continue;
    }
    const list = /^(?:([-*])|(\d+)\.)\s+(.+)$/.exec(line);
    if (list) { const ordered = Boolean(list[2]); const tag = ordered ? 'ol' : 'ul'; output.push('<' + tag + '>'); while (i < lines.length) { const item = /^(?:([-*])|(\d+)\.)\s+(.+)$/.exec(lines[i]!); if (!item || Boolean(item[2]) !== ordered) break; output.push('<li>' + inline(item[3]!) + '</li>'); i++; } output.push('</' + tag + '>'); continue; }
    const paragraph = [line]; i++;
    while (i < lines.length && lines[i]!.trim() && !/^(#{1,4}\s|```|[-*]\s|\d+\.\s|\|)/.test(lines[i]!)) paragraph.push(lines[i++]!);
    output.push('<p>' + inline(paragraph.join(' ')) + '</p>');
  }
  return output.join('\n');
}

export function helpPage(path: string, nonce: string): string | undefined {
  const selected = HELP_PAGES.find((item) => helpPath(item.slug) === path);
  if (!selected) return undefined;
  // Only filenames from the fixed allowlist reach the filesystem.
  const markdown = readFileSync(new URL('../../docs/' + selected.file, import.meta.url), 'utf8');
  const navigation = HELP_PAGES.map((item) => '<a href="' + helpPath(item.slug) + '"' + (item === selected ? ' aria-current="page"' : '') + '>' + escape(item.title) + '</a>').join('');
  return '<!doctype html><html lang="en-AU"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + escape(selected.title) + ' · Mailroom Help</title><style nonce="' + nonce + '">' + styles + '\n.help-layout{display:grid;grid-template-columns:190px minmax(0,1fr);gap:42px;margin:36px 0 70px}.help-nav a{display:block;padding:8px 0;text-decoration:none}.help-nav [aria-current]{font-weight:700}.guide{max-width:780px;overflow-wrap:anywhere}.guide h1{font-size:42px;margin:0 0 24px}.guide h2{margin:34px 0 14px}.guide h3,.guide h4{margin:24px 0 10px}.guide p{margin:14px 0}.guide ul,.guide ol{padding-left:24px}.guide code{font-family:ui-monospace,monospace;font-size:.88em}.guide pre{overflow:auto;white-space:pre;overflow-wrap:normal}.table-scroll{overflow:auto}table{border-collapse:collapse;width:100%;font-size:14px}th,td{text-align:left;vertical-align:top;padding:12px;border-bottom:1px solid var(--line)}th{background:var(--panel-hi)}.back{font-size:14px}@media(max-width:700px){.help-layout{grid-template-columns:1fr;gap:24px}.help-nav{display:flex;gap:8px 18px;flex-wrap:wrap}.guide h1{font-size:35px}}</style></head><body><header><div class="wrap top"><span class="brand">Mailroom</span><a class="back" href="/">Back to dashboard</a></div></header><main class="wrap help-layout"><nav class="help-nav" aria-label="Help guides">' + navigation + '</nav><article class="guide">' + renderHelpMarkdown(markdown) + '</article></main></body></html>';
}
