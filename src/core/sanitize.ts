/** Reduces email content to safe plain text. Works on untrusted input, so it is regex-bounded and never renders. */
import { MAX_SCAN_CHARS } from './filter.js';

const TRACKING_PARAMS = /^(utm_\w+|fbclid|gclid|dclid|gbraid|wbraid|msclkid|mc_cid|mc_eid|mkt_tok|yclid|igshid|_hsenc|_hsmi|vero_id|oly_enc_id|oly_anon_id|ck_subscriber_id|trk|trkid|tracking_id|email_id|mailing_id|ml_subscriber|ml_subscriber_hash)$/i;

const VOID_ELEMENTS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const DROPPED_ELEMENTS = new Set(['script', 'style', 'head', 'title', 'noscript', 'template', 'svg', 'iframe', 'object', 'embed', 'form', 'button', 'select', 'textarea', 'canvas', 'audio', 'video', 'picture']);
const BLOCK_ELEMENTS = new Set(['address', 'article', 'aside', 'blockquote', 'div', 'dl', 'dt', 'dd', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'tr', 'ul']);
const HIDDEN_STYLE = new RegExp(
  [
    String.raw`display\s*:\s*none`,
    String.raw`visibility\s*:\s*(?:hidden|collapse)`,
    String.raw`opacity\s*:\s*0*(?:\.0+)?\s*(?:;|!|$)`,
    String.raw`font-size\s*:\s*(?:0(?:\.0+)?(?:px|pt|em|rem|%)?|1px|0?\.[0-4]\d*(?:em|rem))\s*(?:;|!|$)`,
    String.raw`(?<![\w-])(?:max-height|height|max-width|width)\s*:\s*0(?![.\d])`,
    String.raw`(?<![\w-])(?:left|right|top|text-indent)\s*:\s*-\d`,
    String.raw`clip\s*:\s*rect\(\s*0`,
    String.raw`clip-path\s*:\s*inset\(\s*100`,
    String.raw`mso-hide\s*:\s*all`,
  ].join('|'),
  'i',
);
const WHITE = String.raw`(?:white|#fff(?:fff)?|rgba?\(\s*255\s*,\s*255\s*,\s*255\s*(?:,\s*1(?:\.0+)?\s*)?\))`;
const WHITE_VALUE = new RegExp(String.raw`^\s*${WHITE}(?:\s|;|!|$)`, 'i');
const WHITE_TEXT = new RegExp(String.raw`(?<![\w-])color\s*:\s*${WHITE}(?:\s|;|!|$)`, 'i');
const BACKGROUND = /(?<![\w-])background(?:-color)?\s*:\s*([^;]{1,200})/i;

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '-', mdash: '-', hellip: '...',
  copy: '(c)', reg: '(r)', trade: '(tm)', rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', bull: '*', middot: '*',
  zwnj: '', zwj: '', shy: '',
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z]+);/gi, (whole, entity: string) => {
    if (entity.startsWith('#')) {
      const hex = entity[1] === 'x' || entity[1] === 'X';
      const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    const name = entity.toLowerCase();
    return Object.hasOwn(NAMED_ENTITIES, name) ? (NAMED_ENTITIES[name] as string) : whole;
  });
}

/**
 * C0/C1 controls (keeping tab and newlines), then everything Unicode defines as
 * default-ignorable, format characters, variation selectors, and the blank
 * lookalikes that are visually empty but not classed as ignorable.
 */
// eslint-disable-next-line no-control-regex -- control characters are the point
const INVISIBLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]|[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Variation_Selector}ᅟᅠ⠀ㅤﾠ]/gu;

/** Removes characters used to hide text from humans while a model still reads it. */
export function stripInvisible(text: string): string {
  return text.normalize('NFC').replace(INVISIBLE, '');
}

const MAX_URL_CHARS = 2048;

/** Rebuilds the query in one pass: URLSearchParams.delete rescans for every call. */
function stripTracking(search: string): string {
  const kept = search
    .slice(1)
    .split('&')
    .filter((pair) => {
      if (!pair) return false;
      const name = pair.split('=', 1)[0] as string;
      try {
        return !TRACKING_PARAMS.test(decodeURIComponent(name));
      } catch {
        return !TRACKING_PARAMS.test(name);
      }
    });
  return kept.length > 0 ? `?${kept.join('&')}` : '';
}

function parseCleanUrl(raw: string): URL | null {
  if (raw.length > MAX_URL_CHARS) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  url.search = stripTracking(url.search);
  url.username = '';
  url.password = '';
  return url;
}

export function cleanUrl(raw: string): string | null {
  return parseCleanUrl(raw)?.toString() ?? null;
}

function attributePattern(name: string): RegExp {
  return new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
}

const STYLE_ATTR = attributePattern('style');
const HREF_ATTR = attributePattern('href');
const BGCOLOR_ATTR = attributePattern('bgcolor');

function attribute(attrs: string, pattern: RegExp): string | undefined {
  const match = pattern.exec(attrs);
  return match ? decodeEntities(match[1] ?? match[2] ?? match[3] ?? '') : undefined;
}

/** The element's own inline background, if it declares one. */
function backgroundOf(style: string | undefined, attrs: string): string | undefined {
  return (style === undefined ? undefined : BACKGROUND.exec(style)?.[1]) ?? attribute(attrs, BGCOLOR_ATTR);
}

/**
 * White text is only hidden on white. Without a declared background anywhere up
 * the tree the page default applies, which is white in almost every client.
 */
function isWhiteOnWhite(style: string | undefined, background: string | undefined, onColour: boolean): boolean {
  if (style === undefined || !WHITE_TEXT.test(style)) return false;
  return background === undefined ? !onColour : WHITE_VALUE.test(background);
}

/** Skipped elements, with per-tag counts so an unmatched closer costs O(1), not a stack scan. */
class SkipStack {
  private readonly stack: string[] = [];
  private readonly counts = new Map<string, number>();

  get active(): boolean {
    return this.stack.length > 0;
  }

  push(tag: string): void {
    this.stack.push(tag);
    this.counts.set(tag, (this.counts.get(tag) ?? 0) + 1);
  }

  /** Closes `tag` and everything opened inside it. Each entry is popped at most once. */
  close(tag: string): void {
    if (!this.counts.get(tag)) return;
    for (;;) {
      const top = this.stack.pop() as string;
      this.counts.set(top, (this.counts.get(top) as number) - 1);
      if (top === tag) return;
    }
  }
}

/** Index of the `>` closing the tag at `start`, honouring quotes, or -1 if the input ends first. */
function findTagEnd(source: string, start: number): number {
  let quote = '';
  for (let i = start; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return i;
    }
  }
  return -1;
}

/**
 * Linear-time tag scanner. A regex would be quadratic on crafted input such as
 * a long run of `<a "`, and email is attacker-controlled. Anything left in an
 * unterminated tag is dropped, which is also what stops the scan going quadratic.
 */
export function htmlToText(html: string): string {
  const out: string[] = [];
  // Open elements being skipped: dropped entirely, or hidden with CSS.
  const skipStack = new SkipStack();
  const links: (string | null)[] = [];
  // Open elements declaring a background, which makes white text inside them visible.
  const coloured = new Map<string, number>();
  let colouredOpen = 0;
  const emit = (text: string): void => {
    if (!skipStack.active && text) out.push(decodeEntities(text).replace(/\s+/g, ' '));
  };
  let cursor = 0;
  while (cursor < html.length) {
    const open = html.indexOf('<', cursor);
    if (open === -1) {
      emit(html.slice(cursor));
      break;
    }
    emit(html.slice(cursor, open));
    if (html.startsWith('<!--', open)) {
      const end = html.indexOf('-->', open + 4);
      if (end === -1) break;
      cursor = end + 3;
      continue;
    }
    if (html.startsWith('<![CDATA[', open)) {
      const end = html.indexOf(']]>', open + 9);
      if (end === -1) break;
      cursor = end + 3;
      continue;
    }
    if (html[open + 1] === '!' || html[open + 1] === '?') {
      const end = html.indexOf('>', open);
      if (end === -1) break;
      cursor = end + 1;
      continue;
    }
    const name = /^<(\/?)([a-zA-Z][a-zA-Z0-9-]{0,63})/.exec(html.slice(open, open + 66));
    if (!name) {
      // A bare "<" in text, e.g. "a < b".
      emit('<');
      cursor = open + 1;
      continue;
    }
    const end = findTagEnd(html, open + name[0].length);
    if (end === -1) break;
    cursor = end + 1;
    const closing = name[1] === '/';
    const tag = (name[2] as string).toLowerCase();
    const attrs = html.slice(open + name[0].length, end);
    // HTML has no self-closing form for ordinary elements: `<div hidden/>` opens a div.
    const isVoid = VOID_ELEMENTS.has(tag);

    if (skipStack.active) {
      if (closing) skipStack.close(tag);
      else if (!isVoid) skipStack.push(tag);
      continue;
    }
    if (closing) {
      const open = coloured.get(tag);
      if (open) {
        coloured.set(tag, open - 1);
        colouredOpen -= 1;
      }
      if (tag === 'a') {
        const href = links.pop();
        if (href) out.push(` (${href})`);
      } else if (BLOCK_ELEMENTS.has(tag)) {
        out.push('\n');
      }
      continue;
    }
    const style = attribute(attrs, STYLE_ATTR);
    const background = backgroundOf(style, attrs);
    const hidden =
      /(?:^|\s)hidden(?:[\s=/]|$)/i.test(attrs) ||
      (style !== undefined && HIDDEN_STYLE.test(style)) ||
      isWhiteOnWhite(style, background, colouredOpen > 0);
    if ((DROPPED_ELEMENTS.has(tag) || hidden) && !isVoid) {
      skipStack.push(tag);
      continue;
    }
    if (tag === 'img' || (isVoid && DROPPED_ELEMENTS.has(tag))) continue;
    if (background !== undefined && !isVoid && !WHITE_VALUE.test(background)) {
      coloured.set(tag, (coloured.get(tag) ?? 0) + 1);
      colouredOpen += 1;
    }
    if (tag === 'br') out.push('\n');
    else if (tag === 'td' || tag === 'th') out.push(' ');
    else if (tag === 'li') out.push('\n- ');
    else if (tag === 'a') {
      const href = attribute(attrs, HREF_ATTR);
      links.push(href ? cleanUrl(href) : null);
    } else if (BLOCK_ELEMENTS.has(tag)) out.push('\n');
  }
  return out.join('');
}

const IMAGE_URL = /\.(?:png|gif|jpe?g|webp|svg|bmp|ico)$/i;
/** Bounded so a long run of "![" cannot make these quadratic. */
const MARKDOWN_IMAGE = /!\[[^\]\n]{0,500}\]\([^)\n]{0,2000}\)/g;
const BRACKET_IMAGE = /\[image:[^\]\n]{0,500}\]/gi;
const LOADING_TAGS = 'img|image|iframe|frame|embed|object|video|audio|source|svg|link|script|style|base|meta';
const LOADING_TAG = new RegExp(String.raw`<\s{0,8}/?(?:${LOADING_TAGS})\b[^>]{0,4000}>?`, 'gi');
const LOADING_TAG_OPEN = new RegExp(String.raw`<(?=\s{0,8}/?(?:${LOADING_TAGS})\b)`, 'gi');
const LINK_REFERENCE = /^( {0,3}\[[^\]\n]{1,200}\]):/gm;
const REMOVED_URL = '[link removed]';
const MAX_INPUT_CHARS = MAX_SCAN_CHARS * 2;
const MAX_INLINE_CHARS = 2000;

function cleanTextUrls(text: string): string {
  return text.replace(/https?:\/\/[^\s<>"')\]]+/gi, (raw) => {
    const url = parseCleanUrl(raw);
    if (!url) return REMOVED_URL;
    // A bare image URL is a remote image once any client renders it.
    return IMAGE_URL.test(url.pathname) ? '' : url.toString();
  });
}

function removeRemoteContent(text: string): string {
  return text.replace(MARKDOWN_IMAGE, '').replace(BRACKET_IMAGE, '').replace(LOADING_TAG, '');
}

/**
 * The last step, because every removal can join its neighbours: taking `<img>`
 * out of `!<img>[a](b)` or `<im<img>g` builds the very thing being removed.
 * Rewriting rather than removing cannot itself form a new match.
 */
function neutralise(text: string): string {
  return text.replace(LOADING_TAG_OPEN, '[removed] ').replace(/!\[/g, '! [');
}

function trimLines(text: string): string {
  return text
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n');
}

/** Final pass for every body, plain or HTML-derived. */
export function sanitizeText(text: string): string {
  // A reference definition without its colon cannot back a `![a][1]` image.
  const cleaned = removeRemoteContent(stripInvisible(text)).replace(LINK_REFERENCE, '$1');
  return neutralise(trimLines(cleanTextUrls(cleaned)).replace(/\n{3,}/g, '\n\n')).trim();
}

/** Plain text is preferred; HTML is only reduced when no usable plain part exists. */
export function bodyToText(plain: string | undefined, html: string | undefined): string {
  const text = plain?.slice(0, MAX_INPUT_CHARS);
  if (text?.trim()) return sanitizeText(text);
  if (html) return sanitizeText(htmlToText(html.slice(0, MAX_INPUT_CHARS)));
  return '';
}

/** For one-line fields: subject, display names, filenames. */
export function sanitizeInline(text: string): string {
  return neutralise(removeRemoteContent(stripInvisible(text.slice(0, MAX_INLINE_CHARS))).replace(/\s+/g, ' ')).trim();
}
