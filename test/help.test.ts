import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { HELP_PAGES, helpPage, renderHelpMarkdown, safeHelpLink } from '../src/dashboard/help.js';

describe('packaged owner Help', () => {
  it('escapes raw markup and refuses active or arbitrary local links', () => {
    const html = renderHelpMarkdown('# Test\n\n<script>alert(1)</script>\n\n[bad](javascript:alert) [bad](data:text/html,x) [bad](//evil.example) [bad](../../config.json)\n\n```html\n<img src=x onerror=alert(1)>\n```');
    expect(html).not.toContain('<script>'); expect(html).not.toContain('<img'); expect(html).not.toContain('href='); expect(html).toContain('&lt;script&gt;'); expect(html).toContain('<pre><code>');
    expect(safeHelpLink('https://example.com/')).toBe('https://example.com/');
    expect(safeHelpLink('https://user:password@example.com/')).toBeUndefined();
    expect(safeHelpLink('file:///etc/passwd')).toBeUndefined();
    expect(safeHelpLink('user-guide.md#change-assistant-access')).toBe('/owner/help/user-guide#change-assistant-access');
  });
  it('renders guides with headings, lists, tables and code without third-party assets', () => {
    const html = renderHelpMarkdown('# Guide\n\n1. First\n2. Second\n\n- Item\n\n| Name | Use |\n| --- | --- |\n| `key` | **Private** |\n\n```json\n{"key":"<secret>"}\n```');
    expect(html.replace(/\n/g, '')).toContain('<ol><li>First</li><li>Second</li></ol>'); expect(html.replace(/\n/g, '')).toContain('<ul><li>Item</li></ul>'); expect(html).toContain('<table>'); expect(html).toContain('&lt;secret&gt;');
    const page = helpPage('/owner/help', 'fixture-nonce')!; expect(page).toContain('nonce="fixture-nonce"'); expect(page).not.toContain('<script'); expect(page).not.toContain('fonts.googleapis');
  });
  it('serves only fixed filenames and keeps every guide link resolvable', () => {
    expect(helpPage('/owner/help/../../config.json', 'n')).toBeUndefined(); expect(helpPage('/owner/help/%2e%2e/README.md', 'n')).toBeUndefined();
    for (const guide of HELP_PAGES) {
      const source = readFileSync(new URL('../docs/' + guide.file, import.meta.url), 'utf8');
      expect(helpPage('/owner/help' + (guide.slug ? '/' + guide.slug : ''), 'n')).toContain('<article');
      for (const link of source.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) expect(safeHelpLink(link[1]!)).toBeDefined();
    }
  });
  it('includes docs in npm and Docker runtime packages', () => {
    const root = new URL('../', import.meta.url);
    expect(JSON.parse(readFileSync(new URL('package.json', root), 'utf8')).files).toContain('docs');
    expect(readFileSync(new URL('Dockerfile', root), 'utf8')).toContain('COPY docs ./docs');
    expect(readFileSync(new URL('.dockerignore', root), 'utf8')).toContain('!docs/*.md');
  });
  it('bounds renderer input and handles hostile-looking text without unbounded work', () => {
    expect(() => renderHelpMarkdown('x'.repeat(131_073))).toThrow();
    const start = performance.now(); renderHelpMarkdown('['.repeat(65_536)); expect(performance.now() - start).toBeLessThan(2000);
  });
});
