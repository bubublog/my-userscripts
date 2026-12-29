export interface TopicPost {
  id: number;
  postNumber: number;
  username: string;
  name?: string;
  cooked: string;
  raw?: string;
  createdAt?: string;
}

export interface TopicFetchResult {
  topicId: number;
  title: string;
  posts: TopicPost[];
  totalStreamCount: number;
  requestedMax: number;
  truncated: boolean;
  usedRawCount: number;
  convertedCount: number;
}

export interface FetchResponseLike {
  ok?: boolean;
  status: number;
  headers?: { get?: (name: string) => string | null } | Record<string, string | undefined>;
  json(): Promise<unknown>;
  text?(): Promise<string>;
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<FetchResponseLike>;

export interface FetchTopicOptions {
  maxPosts?: number;
  signal?: AbortSignal;
  onProgress?: (loaded: number, total: number) => void;
  fetchImpl?: FetchLike;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  cache?: TopicPostCache;
}

/** Bounded per-topic memory cache for post JSON/raw payloads. */
export class TopicPostCache {
  private topics = new Map<number, { byId: Map<number, TopicPost>; byNumber: Map<number, number> }>();
  private readonly maxTopics: number;
  private readonly maxPostsPerTopic: number;
  constructor(maxTopics = 8, maxPostsPerTopic = 500) {
    this.maxTopics = maxTopics;
    this.maxPostsPerTopic = maxPostsPerTopic;
  }

  private bucket(topicId: number, create = false) {
    let entry = this.topics.get(topicId);
    if (!entry && create) {
      while (this.topics.size >= this.maxTopics) {
        const oldest = this.topics.keys().next().value;
        if (oldest === undefined) break;
        this.topics.delete(oldest);
      }
      entry = { byId: new Map(), byNumber: new Map() };
      this.topics.set(topicId, entry);
    } else if (entry) {
      // Refresh LRU order.
      this.topics.delete(topicId);
      this.topics.set(topicId, entry);
    }
    return entry;
  }

  get(topicId: number, postId: number): TopicPost | undefined {
    return this.bucket(topicId)?.byId.get(postId);
  }

  getByNumber(topicId: number, postNumber: number): TopicPost | undefined {
    const entry = this.bucket(topicId);
    const id = entry?.byNumber.get(postNumber);
    return id === undefined ? undefined : entry?.byId.get(id);
  }

  putMany(topicId: number, posts: TopicPost[]): void {
    const entry = this.bucket(topicId, true)!;
    for (const p of posts) {
      entry.byId.set(p.id, p);
      entry.byNumber.set(p.postNumber, p.id);
    }
    while (entry.byId.size > this.maxPostsPerTopic) {
      const oldestId = entry.byId.keys().next().value;
      if (oldestId === undefined) break;
      const old = entry.byId.get(oldestId);
      if (old && entry.byNumber.get(old.postNumber) === oldestId) entry.byNumber.delete(old.postNumber);
      entry.byId.delete(oldestId);
    }
  }

  clear(): void {
    this.topics.clear();
  }
}

export const defaultPostCache = new TopicPostCache();

export class TopicFetchError extends Error {
  code: 'RATE_LIMITED' | 'HTTP_ERROR' | 'BAD_PAYLOAD';
  constructor(code: 'RATE_LIMITED' | 'HTTP_ERROR' | 'BAD_PAYLOAD', message: string) {
    super(message);
    this.name = 'TopicFetchError';
    this.code = code;
  }
}

export function createAbortError(): Error {
  try {
    return new DOMException('The operation was aborted.', 'AbortError');
  } catch {
    const err = new Error('The operation was aborted.');
    err.name = 'AbortError';
    return err;
  }
}

export function isAbortError(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { name?: unknown }).name === 'AbortError');
}

export function toSafeHttpUrl(value: string | null | undefined, base = 'https://linux.do/'): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim(), base);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.href;
  } catch {
    return null;
  }
}

/** Pure link decision helper. Only plain left-clicks on same-origin topic title URLs qualify. */
export function shouldInterceptTopicLink(
  href: string | null | undefined,
  currentHref: string,
  flags: {
    defaultPrevented?: boolean;
    button?: number;
    metaKey?: boolean;
    ctrlKey?: boolean;
    shiftKey?: boolean;
    altKey?: boolean;
  } = {},
): boolean {
  if (!href || typeof href !== 'string') return false;
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith('#') || trimmed.includes('#')) return false;
  if (flags.defaultPrevented) return false;
  if (flags.button !== undefined && flags.button !== 0) return false;
  if (flags.metaKey || flags.ctrlKey || flags.shiftKey || flags.altKey) return false;

  let base: URL;
  let url: URL;
  try {
    base = new URL(currentHref);
    url = new URL(trimmed, base.href);
  } catch {
    return false;
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.origin !== base.origin) return false;
  // Discourse topic route: /t/<id> or /t/<slug>/<id> with optional /postNumber. Never /c/, /u/, etc.
  return /^\/t\/(?:[^/?#]+\/)?\d+(?:\/\d+)?\/?$/.test(url.pathname);
}

export function extractTopicId(urlOrPath: string, base = 'https://linux.do/'): number | null {
  try {
    const url = new URL(urlOrPath, base);
    const match = /^\/t\/(?:[^/]+\/)?(\d+)(?:\/\d+)?\/?$/.exec(url.pathname);
    if (!match) return null;
    const id = Number.parseInt(match[1], 10);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

export function isTopicTitleAnchor(anchor: HTMLAnchorElement): boolean {
  if (!anchor || typeof anchor.closest !== 'function') return false;
  if (
    anchor.closest(
      '.cooked, .topic-post, .topic-body, .post-controls, .badge-category, .category, .tag, .discourse-tag, .user-card, .names',
    )
  ) {
    return false;
  }
  if (typeof anchor.matches === 'function' && anchor.matches('a.username, a[data-user-card], a.badge-category, a.tag, a.discourse-tag')) {
    return false;
  }

  const inClassicList = Boolean(anchor.closest('.topic-list, .topic-list-body, .topic-list-item'));
  const inExtendedList = Boolean(anchor.closest('.latest-topic-list-item, .search-link, .topic-card'));
  const isRawTopicLink = anchor.classList.contains('raw-topic-link');
  const inMainLink = Boolean(anchor.closest('.main-link'));
  if (!inClassicList && !inExtendedList && !isRawTopicLink && !inMainLink) return false;

  return Boolean(
    anchor.classList.contains('title') ||
      isRawTopicLink ||
      anchor.closest('.main-link, .link-top-line, .latest-topic-list-item, .search-link, .topic-card'),
  );
}

/**
 * Capture-phase click interceptor for topic title links.
 * Runs before Ember/Discourse bubble handlers can preventDefault() and hijack SPA navigation.
 * Stops immediate propagation and opens a same-origin /t/ URL in a new tab on plain left-click.
 */
export function interceptTopicLinkClick(
  event: {
    target: unknown;
    defaultPrevented?: boolean;
    button?: number;
    metaKey?: boolean;
    ctrlKey?: boolean;
    shiftKey?: boolean;
    altKey?: boolean;
    preventDefault(): void;
    stopPropagation(): void;
    stopImmediatePropagation(): void;
  },
  options: {
    currentHref: string;
    openWindow?: (url: string, target: string, features: string) => unknown;
  },
): boolean {
  if (event.button !== undefined && event.button !== 0) return false;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.defaultPrevented) return false;

  const target = event.target as { closest?: (selector: string) => Element | null } | null;
  if (!target || typeof target.closest !== 'function') return false;
  const anchor = target.closest('a[href]') as HTMLAnchorElement | null;
  if (!anchor || !isTopicTitleAnchor(anchor)) return false;

  const rawHref = anchor.getAttribute('href');
  if (
    !shouldInterceptTopicLink(rawHref, options.currentHref, {
      defaultPrevented: Boolean(event.defaultPrevented),
      button: event.button ?? 0,
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
    })
  ) {
    return false;
  }

  const safeUrl = rawHref ? new URL(rawHref, options.currentHref) : null;
  if (!safeUrl || (safeUrl.protocol !== 'http:' && safeUrl.protocol !== 'https:')) return false;

  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation();
  const openWindow =
    options.openWindow ?? ((url: string, targetName: string, features: string) => window.open(url, targetName, features));
  openWindow(safeUrl.href, '_blank', 'noopener,noreferrer');
  return true;
}

/** Extract existing creation-date text from title/datetime attributes only. Never fetches. */
export function extractCreatedTimeText(
  source: string | { title?: string | null; datetime?: string | null } | null | undefined,
): string | null {
  if (source === null || source === undefined) return null;
  const text =
    typeof source === 'string'
      ? source
      : [source.title, source.datetime].filter((v): v is string => typeof v === 'string').join(' ');
  if (!text) return null;
  const m = /(\d{4})\s*[-/年.]\s*(\d{1,2})\s*[-/月.]\s*(\d{1,2})/.exec(text);
  if (!m) return null;
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const datePart = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  const after = text.slice((m.index ?? 0) + m[0].length);
  const tm = /^\s*日?\s*(?:[Tt]\s*)?(\d{1,2}):(\d{2})(?::\d{2})?/.exec(after);
  return tm ? `${datePart} ${tm[1].padStart(2, '0')}:${tm[2]}` : datePart;
}

export function parsePostNumberFromAttrs(
  dataPostNumber?: string | null,
  id?: string | null,
): number | null {
  if (dataPostNumber) {
    const n = Number.parseInt(dataPostNumber, 10);
    if (/^\d+$/.test(dataPostNumber.trim()) && Number.isSafeInteger(n) && n > 0) return n;
  }
  if (id) {
    const m = /(?:^|_)post_(\d+)$/.exec(id) ?? /^post_(\d+)$/i.exec(id);
    if (m) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isSafeInteger(n) && n > 0) return n;
    }
  }
  return null;
}

export function readPostNumber(el: Element): number | null {
  const direct = parsePostNumberFromAttrs(el.getAttribute('data-post-number'), el.id);
  if (direct !== null) return direct;
  const inner = el.querySelector('[data-post-number], [id^="post_"]');
  if (!inner) return null;
  return parsePostNumberFromAttrs(inner.getAttribute('data-post-number'), inner.id);
}

export function readPostId(el: Element | null): number | null {
  if (!el) return null;
  const raw = el.getAttribute('data-post-id') ?? el.querySelector('[data-post-id]')?.getAttribute('data-post-id');
  if (!raw) return null;
  const n = Number.parseInt(raw, 10);
  return /^\d+$/.test(raw.trim()) && Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Per-topic AbortController holder: reset() aborts in-flight tasks and opens a fresh scope. */
export class TopicTaskScope {
  private controller = new AbortController();
  get signal(): AbortSignal {
    return this.controller.signal;
  }
  reset(): AbortSignal {
    this.controller.abort();
    this.controller = new AbortController();
    return this.controller.signal;
  }
  dispose(): void {
    this.controller.abort();
  }
}

/** Wrap history.pushState/replaceState + popstate/hashchange and restore everything on cleanup. */
export function installHistoryRouter(
  historyObj: History,
  eventTarget: Pick<Window, 'addEventListener' | 'removeEventListener'> | null,
  onNavigate: () => void,
): () => void {
  const rawPush = historyObj.pushState;
  const rawReplace = historyObj.replaceState;
  const wrappedPush: History['pushState'] = function (this: History, ...args) {
    rawPush.apply(historyObj, args);
    onNavigate();
  };
  const wrappedReplace: History['replaceState'] = function (this: History, ...args) {
    rawReplace.apply(historyObj, args);
    onNavigate();
  };
  historyObj.pushState = wrappedPush;
  historyObj.replaceState = wrappedReplace;
  const listener = () => onNavigate();
  eventTarget?.addEventListener('popstate', listener);
  eventTarget?.addEventListener('hashchange', listener);
  let cleaned = false;
  return () => {
    if (cleaned) return;
    cleaned = true;
    if (historyObj.pushState === wrappedPush) historyObj.pushState = rawPush;
    if (historyObj.replaceState === wrappedReplace) historyObj.replaceState = rawReplace;
    eventTarget?.removeEventListener('popstate', listener);
    eventTarget?.removeEventListener('hashchange', listener);
  };
}

/* -------------------------------------------------------------------------- */
/* Dependency-free HTML -> Markdown (no DOMParser needed in Node or browser)    */
/* -------------------------------------------------------------------------- */

interface HtmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: HtmlNode[];
  parent: HtmlNode | null;
  text: string;
}

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta',
  'param', 'source', 'track', 'wbr',
]);
const SKIP_TAGS = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'object']);

function decodeEntities(input: string): string {
  return input.replace(
    /&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,
    (full: string, body: string) => {
      const b = body.toLowerCase();
      switch (b) {
        case 'amp': return '&';
        case 'lt': return '<';
        case 'gt': return '>';
        case 'quot': return '"';
        case 'apos': return "'";
        case 'nbsp': return ' ';
        default: {
          const cp = b.startsWith('#x') || b.startsWith('#X')
            ? Number.parseInt(b.slice(2), 16)
            : Number.parseInt(b.slice(1), 10);
          if (!Number.isFinite(cp) || cp < 0 || cp > 0x10ffff) return full;
          try {
            return String.fromCodePoint(cp);
          } catch {
            return full;
          }
        }
      }
    },
  );
}

function parseHtmlFragment(input: string): HtmlNode {
  const root: HtmlNode = { tag: '', attrs: {}, children: [], parent: null, text: '' };
  const stack: HtmlNode[] = [root];
  let pos = 0;
  while (pos < input.length) {
    const lt = input.indexOf('<', pos);
    if (lt === -1) {
      const text = decodeEntities(input.slice(pos));
      if (text) stack[stack.length - 1].children.push({ tag: '#text', attrs: {}, children: [], parent: stack[stack.length - 1], text });
      break;
    }
    if (lt > pos) {
      const text = decodeEntities(input.slice(pos, lt));
      if (text) stack[stack.length - 1].children.push({ tag: '#text', attrs: {}, children: [], parent: stack[stack.length - 1], text });
    }
    if (input.startsWith('<!--', lt)) {
      const end = input.indexOf('-->', lt + 4);
      pos = end === -1 ? input.length : end + 3;
      continue;
    }
    if (input.startsWith('<!', lt) || input.startsWith('<?', lt)) {
      const end = input.indexOf('>', lt + 2);
      pos = end === -1 ? input.length : end + 1;
      continue;
    }
    if (input.startsWith('</', lt)) {
      const m = /^<\/\s*([A-Za-z][A-Za-z0-9:-]*)/.exec(input.slice(lt, lt + 80));
      const gt = input.indexOf('>', lt + 2);
      pos = gt === -1 ? input.length : gt + 1;
      if (m) {
        const name = m[1].toLowerCase();
        for (let i = stack.length - 1; i >= 1; i--) {
          if (stack[i].tag === name) {
            stack.length = i;
            break;
          }
        }
      }
      continue;
    }
    const open = /^<([A-Za-z][A-Za-z0-9:-]*)/.exec(input.slice(lt, lt + 40));
    if (!open) {
      stack[stack.length - 1].children.push({ tag: '#text', attrs: {}, children: [], parent: stack[stack.length - 1], text: '<' });
      pos = lt + 1;
      continue;
    }
    const tag = open[1].toLowerCase();
    let gt = lt + open[0].length;
    let quote: string | null = null;
    while (gt < input.length) {
      const ch = input[gt];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '>') break;
      gt++;
    }
    if (gt >= input.length) break;
    let attrChunk = input.slice(lt + open[0].length, gt).replace(/\/\s*$/, '');
    const selfClosing = /\/\s*$/.test(input.slice(lt + open[0].length, gt)) || VOID_TAGS.has(tag);
    const attrs: Record<string, string> = {};
    const attrRe = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*)))?/g;
    for (const m of attrChunk.matchAll(attrRe)) {
      const key = m[1].toLowerCase();
      if (!(key in attrs)) attrs[key] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
    }
    const node: HtmlNode = { tag, attrs, children: [], parent: stack[stack.length - 1], text: '' };
    node.parent?.children.push(node);
    pos = gt + 1;
    if (tag === 'script' || tag === 'style') {
      const closeRe = new RegExp(`</${tag}\\s*>`, 'i');
      const cm = closeRe.exec(input.slice(pos));
      pos = cm ? pos + cm.index + cm[0].length : input.length;
      continue;
    }
    if (!selfClosing) stack.push(node);
  }
  return root;
}

function rawTextOf(node: HtmlNode): string {
  if (node.tag === '#text') return node.text;
  if (SKIP_TAGS.has(node.tag)) return '';
  return node.children.map(rawTextOf).join('');
}

function escapeLinkDestination(url: string): string {
  return url.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\s/g, '%20');
}

function renderInline(node: HtmlNode): string {
  if (node.tag === '#text') return node.text.replace(/[ \t\r\n]+/g, ' ');
  if (SKIP_TAGS.has(node.tag)) return '';
  switch (node.tag) {
    case 'br':
      return '\n';
    case 'code':
      if (node.parent?.tag === 'pre') return node.children.map(renderInline).join('');
      else {
        const code = node.children.map(renderInline).join('').trim();
        if (!code) return '';
        const fence = code.includes('`') ? '``' : '`';
        return `${fence}${code}${fence}`;
      }
    case 'strong':
    case 'b': {
      const inner = node.children.map(renderInline).join('').trim();
      return inner ? `**${inner}**` : '';
    }
    case 'em':
    case 'i': {
      const inner = node.children.map(renderInline).join('').trim();
      return inner ? `*${inner}*` : '';
    }
    case 'del':
    case 's': {
      const inner = node.children.map(renderInline).join('').trim();
      return inner ? `~~${inner}~~` : '';
    }
    case 'a': {
      const label = node.children.map(renderInline).join('').trim();
      const safe = toSafeHttpUrl(node.attrs.href, 'https://linux.do/');
      if (safe && label) return `[${label}](${escapeLinkDestination(safe)})`;
      return label;
    }
    case 'img': {
      const safe = toSafeHttpUrl(node.attrs.src, 'https://linux.do/');
      if (!safe) return '';
      const alt = (node.attrs.alt ?? '').replace(/[[\]]/g, '').trim();
      return `![${alt}](${escapeLinkDestination(safe)})`;
    }
    default:
      return node.children.map(renderInline).join('');
  }
}

function renderBlock(node: HtmlNode, listDepth = 0): string {
  if (node.tag === '#text') {
    const t = node.text.replace(/\s+/g, ' ').trim();
    return t;
  }
  if (SKIP_TAGS.has(node.tag)) return '';
  switch (node.tag) {
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6': {
      const level = Number(node.tag.slice(1));
      const text = node.children.map((c) => renderBlock(c, listDepth) || renderInline(c)).join('').replace(/\s+/g, ' ').trim();
      return text ? `\n\n${'#'.repeat(level)} ${text}\n\n` : '';
    }
    case 'hr':
      return '\n\n---\n\n';
    case 'pre': {
      const code = node.children.map(rawTextOf).join('').replace(/\n$/, '');
      const maxTicks = Math.max(0, ...Array.from(code.matchAll(/`+/g), (m) => m[0].length));
      const fence = '`'.repeat(Math.max(3, maxTicks + 1));
      return `\n\n${fence}\n${code}\n${fence}\n\n`;
    }
    case 'blockquote': {
      const inner = node.children.map((c) => renderBlock(c, listDepth)).join('').trim();
      return inner
        ? `\n\n${inner.split('\n').map((line) => `> ${line}`.trimEnd()).join('\n')}\n\n`
        : '';
    }
    case 'ul':
    case 'ol': {
      const items: string[] = [];
      let idx = 1;
      for (const child of node.children) {
        if (child.tag !== 'li') continue;
        const content = renderChildren(child, listDepth + 1).replace(/\n{3,}/g, '\n\n').trim();
        const marker = node.tag === 'ul' ? '-' : `${idx++}.`;
        const indented = content.replace(/\n/g, `\n${' '.repeat(marker.length + 1)}`);
        items.push(`${'  '.repeat(Math.min(listDepth, 6))}${marker} ${indented}`);
      }
      return items.length ? `\n\n${items.join('\n')}\n\n` : '';
    }
    case 'p':
    case 'div':
    case 'section':
    case 'article':
    case 'aside':
      return `\n\n${renderChildren(node, listDepth).trim()}\n\n`;
    default:
      return renderChildren(node, listDepth);
  }
}

function renderChildren(node: HtmlNode, listDepth: number): string {
  const pieces: string[] = [];
  for (const child of node.children) {
    if (child.tag === '#text' || ['a', 'span', 'strong', 'b', 'em', 'i', 'code', 's', 'del', 'img', 'br'].includes(child.tag)) {
      pieces.push(renderInline(child));
    } else {
      pieces.push(renderBlock(child, listDepth));
    }
  }
  return pieces.join('');
}

/** Safely convert cooked HTML into Markdown. Dangerous javascript:/data: links/images are stripped to text/nothing. */
export function cookedToMarkdown(cookedHtml: string): string {
  if (!cookedHtml || typeof cookedHtml !== 'string') return '';
  const root = parseHtmlFragment(cookedHtml);
  const md = root.children.map((c) => renderBlock(c, 0) || renderInline(c)).join('');
  return md
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/* -------------------------------------------------------------------------- */
/* Shared topic post fetcher                                                   */
/* -------------------------------------------------------------------------- */

function getHeader(headers: FetchResponseLike['headers'], name: string): string | null {
  if (!headers) return null;
  if (typeof (headers as { get?: unknown }).get === 'function') {
    const value = (headers as { get: (n: string) => string | null }).get(name);
    if (value !== null && value !== undefined) return value;
    return (headers as { get: (n: string) => string | null }).get(name.toLowerCase());
  }
  const record = headers as Record<string, string | undefined>;
  const lower = name.toLowerCase();
  for (const key of Object.keys(record)) {
    if (key.toLowerCase() === lower && typeof record[key] === 'string') return record[key]!;
  }
  return null;
}

export function parseRetryAfterMs(value: string | null, nowMs = Date.now()): number {
  if (!value) return 1000;
  const seconds = Number(value.trim());
  if (Number.isFinite(seconds)) return Math.min(5000, Math.max(0, Math.round(seconds * 1000)));
  const when = Date.parse(value);
  if (Number.isFinite(when)) return Math.min(5000, Math.max(0, when - nowMs));
  return 1000;
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    return signal?.aborted ? Promise.reject(createAbortError()) : Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(createAbortError());
    };
    const cleanup = () => signal?.removeEventListener('abort', onAbort);
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        reject(createAbortError());
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw createAbortError();
}

function isResponseOk(resp: FetchResponseLike): boolean {
  return resp.ok !== undefined ? resp.ok : resp.status >= 200 && resp.status < 300;
}

async function fetchJsonWithRateLimit(
  url: string,
  signal: AbortSignal | undefined,
  fetchImpl: FetchLike,
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>,
): Promise<unknown> {
  for (let attempt = 0; attempt < 2; attempt++) {
    throwIfAborted(signal);
    let resp: FetchResponseLike;
    try {
      resp = await fetchImpl(url, {
        credentials: 'same-origin',
        signal,
        headers: { Accept: 'application/json' },
      });
    } catch (err) {
      if (signal?.aborted || isAbortError(err)) throw createAbortError();
      throw new TopicFetchError('HTTP_ERROR', '网络请求失败，请检查网络连接或稍后重试');
    }
    throwIfAborted(signal);
    if (resp.status === 429) {
      if (attempt === 1) {
        throw new TopicFetchError('RATE_LIMITED', '触发论坛限流（HTTP 429），退避后仍被限流，请稍后重试');
      }
      const waitMs = parseRetryAfterMs(getHeader(resp.headers, 'Retry-After'));
      await sleep(waitMs, signal);
      throwIfAborted(signal);
      continue;
    }
    if (!isResponseOk(resp)) {
      throw new TopicFetchError('HTTP_ERROR', `请求失败（HTTP ${resp.status}）`);
    }
    try {
      return await resp.json();
    } catch (err) {
      if (signal?.aborted || isAbortError(err)) throw createAbortError();
      throw new TopicFetchError('BAD_PAYLOAD', '论坛接口返回了无法解析的数据');
    }
  }
  throw new TopicFetchError('RATE_LIMITED', '触发论坛限流（HTTP 429），请稍后重试');
}

function normalizePost(raw: unknown): TopicPost | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'number' ? r.id : Number(r.id);
  const postNumberRaw = r.post_number ?? r.postNumber;
  const postNumber = typeof postNumberRaw === 'number' ? postNumberRaw : Number(postNumberRaw);
  if (!Number.isFinite(id) || !Number.isFinite(postNumber) || postNumber <= 0) return null;
  const rawBody = typeof r.raw === 'string' ? r.raw : undefined;
  return {
    id,
    postNumber,
    username: typeof r.username === 'string' ? r.username : 'unknown',
    name: typeof r.name === 'string' ? r.name : undefined,
    cooked: typeof r.cooked === 'string' ? r.cooked : '',
    raw: rawBody,
    createdAt: typeof r.created_at === 'string' ? r.created_at : typeof r.createdAt === 'string' ? r.createdAt : undefined,
  };
}

function extractPostsFromPayload(payload: unknown): TopicPost[] {
  if (!payload || typeof payload !== 'object') return [];
  const root = payload as Record<string, unknown>;
  const ps = root.post_stream && typeof root.post_stream === 'object'
    ? (root.post_stream as Record<string, unknown>)
    : null;
  const list = Array.isArray(ps?.posts) ? ps.posts : Array.isArray(root.posts) ? root.posts : [];
  const out: TopicPost[] = [];
  for (const item of list) {
    const p = normalizePost(item);
    if (p) out.push(p);
  }
  return out;
}

interface BatchFetchContext {
  signal?: AbortSignal;
  fetchImpl: FetchLike;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  cache: TopicPostCache;
}

/** Unified posts.json batch endpoint (shared 429 Retry-After, Abort, and include_raw=true). */
async function fetchPostsBatchByIds(
  topicId: number,
  ids: number[],
  ctx: BatchFetchContext,
): Promise<TopicPost[]> {
  if (!ids.length) return [];
  throwIfAborted(ctx.signal);
  const params = [`include_raw=true`, ...ids.map((id) => `post_ids[]=${encodeURIComponent(String(id))}`)].join('&');
  const batchUrl = `/t/${encodeURIComponent(String(topicId))}/posts.json?${params}`;
  const payload = await fetchJsonWithRateLimit(batchUrl, ctx.signal, ctx.fetchImpl, ctx.sleep);
  throwIfAborted(ctx.signal);
  const posts = extractPostsFromPayload(payload);
  ctx.cache.putMany(topicId, posts);
  return posts;
}

/**
 * Fetch up to maxPosts from a Discourse topic via same-origin JSON endpoints.
 * Missing posts are fetched serially in batches of 20 IDs. Never sends per-post /raw requests.
 */
export async function fetchTopicPosts(
  topicId: number,
  options: FetchTopicOptions = {},
): Promise<TopicFetchResult> {
  const signal = options.signal;
  const fetchImpl: FetchLike = options.fetchImpl ?? ((url, init) => fetch(url, init));
  const sleep = options.sleep ?? defaultSleep;
  const cache = options.cache ?? defaultPostCache;
  const maxPosts = Number.isFinite(options.maxPosts) && (options.maxPosts ?? 0) > 0
    ? Math.floor(options.maxPosts!)
    : 100;

  throwIfAborted(signal);
  const initialUrl = `/t/${encodeURIComponent(String(topicId))}.json?include_raw=true`;
  const initial = await fetchJsonWithRateLimit(initialUrl, signal, fetchImpl, sleep);

  const root = (initial && typeof initial === 'object' ? initial : {}) as Record<string, unknown>;
  const title = typeof root.title === 'string' && root.title.trim() ? root.title.trim() : `Topic ${topicId}`;
  const ps = root.post_stream && typeof root.post_stream === 'object'
    ? (root.post_stream as Record<string, unknown>)
    : {};
  const rawStream = Array.isArray(ps.stream) ? ps.stream : [];
  const streamIds = rawStream
    .map((v) => (typeof v === 'number' ? v : Number(v)))
    .filter((n) => Number.isSafeInteger(n) && n > 0);

  const initialPosts = extractPostsFromPayload(initial);
  cache.putMany(topicId, initialPosts);
  const byId = new Map<number, TopicPost>();
  for (const p of initialPosts) byId.set(p.id, p);

  const targetIds = streamIds.length
    ? streamIds.slice(0, maxPosts)
    : initialPosts
        .sort((a, b) => a.postNumber - b.postNumber)
        .slice(0, maxPosts)
        .map((p) => p.id);

  const totalStreamCount = streamIds.length || initialPosts.length || targetIds.length;
  const targetTotal = targetIds.length;
  const countLoaded = () => targetIds.reduce((sum, id) => sum + (byId.has(id) ? 1 : 0), 0);
  options.onProgress?.(Math.min(targetTotal, countLoaded()), targetTotal);

  const missingIds = targetIds.filter((id) => !byId.has(id));
  const BATCH_SIZE = 20;
  for (let i = 0; i < missingIds.length; i += BATCH_SIZE) {
    throwIfAborted(signal);
    const batch = missingIds.slice(i, i + BATCH_SIZE);
    const batchPosts = await fetchPostsBatchByIds(topicId, batch, {
      signal,
      fetchImpl,
      sleep,
      cache,
    });
    throwIfAborted(signal);
    for (const p of batchPosts) {
      if (targetIds.includes(p.id)) byId.set(p.id, p);
    }
    options.onProgress?.(Math.min(targetTotal, countLoaded()), targetTotal);
  }

  throwIfAborted(signal);
  const posts: TopicPost[] = [];
  for (const id of targetIds) {
    const p = byId.get(id);
    if (p) posts.push(p);
  }
  posts.sort((a, b) => a.postNumber - b.postNumber);

  const usedRawCount = posts.filter((p) => typeof p.raw === 'string' && p.raw.trim().length > 0).length;
  const convertedCount = posts.length - usedRawCount;

  return {
    topicId,
    title,
    posts,
    totalStreamCount,
    requestedMax: maxPosts,
    truncated: totalStreamCount > posts.length || posts.length < targetTotal,
    usedRawCount,
    convertedCount,
  };
}

export interface FetchSinglePostOptions {
  signal?: AbortSignal;
  fetchImpl?: FetchLike;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  cache?: TopicPostCache;
}

/**
 * Fetch a single post via memory cache -> posts.json?post_ids[]=. When postId is unknown,
 * locate it through /t/{topicId}.json first. Never calls the legacy /raw endpoint.
 */
export async function fetchSinglePost(
  topicId: number,
  postNumber: number,
  postId?: number | null,
  options: FetchSinglePostOptions = {},
): Promise<TopicPost> {
  if (!Number.isSafeInteger(postNumber) || postNumber <= 0) {
    throw new TopicFetchError('BAD_PAYLOAD', `无效楼层号：${postNumber}`);
  }
  const signal = options.signal;
  const fetchImpl: FetchLike = options.fetchImpl ?? ((url, init) => fetch(url, init));
  const sleep = options.sleep ?? defaultSleep;
  const cache = options.cache ?? defaultPostCache;
  const ctx: BatchFetchContext = { signal, fetchImpl, sleep, cache };

  throwIfAborted(signal);
  const hasPostId = postId !== null && postId !== undefined && Number.isSafeInteger(postId) && postId > 0;
  if (hasPostId) {
    const hit = cache.get(topicId, postId!);
    if (hit) return hit;
  } else {
    const byNum = cache.getByNumber(topicId, postNumber);
    if (byNum) return byNum;
  }

  let resolvedId = hasPostId ? postId! : null;
  if (!resolvedId) {
    const initialUrl = `/t/${encodeURIComponent(String(topicId))}.json?include_raw=true`;
    const initial = await fetchJsonWithRateLimit(initialUrl, signal, fetchImpl, sleep);
    throwIfAborted(signal);
    const initialPosts = extractPostsFromPayload(initial);
    cache.putMany(topicId, initialPosts);

    // If the topic JSON already carried this floor (with raw), reuse it immediately.
    const loaded = cache.getByNumber(topicId, postNumber);
    if (loaded) return loaded;

    const root = (initial && typeof initial === 'object' ? initial : {}) as Record<string, unknown>;
    const ps = root.post_stream && typeof root.post_stream === 'object'
      ? (root.post_stream as Record<string, unknown>)
      : {};
    const streamIds = (Array.isArray(ps.stream) ? ps.stream : [])
      .map((v) => (typeof v === 'number' ? v : Number(v)))
      .filter((n) => Number.isSafeInteger(n) && n > 0);
    const fromList = initialPosts.find((p) => p.postNumber === postNumber)?.id;
    resolvedId = fromList ?? streamIds[postNumber - 1] ?? null;
    if (!resolvedId) {
      throw new TopicFetchError('BAD_PAYLOAD', `未能在主题流中定位第 ${postNumber} 楼`);
    }
  }

  const batchPosts = await fetchPostsBatchByIds(topicId, [resolvedId], ctx);
  throwIfAborted(signal);
  const found = batchPosts.find((p) => p.id === resolvedId) ?? null;
  if (!found) {
    throw new TopicFetchError('BAD_PAYLOAD', `未获取到第 ${postNumber} 楼内容`);
  }
  if (!hasPostId && found.postNumber !== postNumber) {
    throw new TopicFetchError(
      'BAD_PAYLOAD',
      `该帖存在已删除楼层导致定位偏移（目标 #${postNumber}，命中 #${found.postNumber}），请改用顶部整帖导出`,
    );
  }
  return found;
}

export function postBodyForMarkdown(post: TopicPost): { body: string; source: 'raw' | 'cooked' } {
  if (typeof post.raw === 'string' && post.raw.trim()) return { body: post.raw.trim(), source: 'raw' };
  return { body: cookedToMarkdown(post.cooked) || '（空楼或无法转换的正文）', source: 'cooked' };
}

export function buildTopicMarkdown(result: TopicFetchResult, sourceUrl: string): string {
  const first = result.posts[0]?.postNumber ?? 0;
  const last = result.posts[result.posts.length - 1]?.postNumber ?? 0;
  const safeUrl = toSafeHttpUrl(sourceUrl, 'https://linux.do/') ?? 'https://linux.do/';
  const lines: string[] = [
    `# ${result.title}`,
    '',
    `- 来源：${safeUrl}`,
    `- 导出时间：${new Date().toISOString()}`,
    `- 覆盖范围：第 ${first}~${last} 楼 / 共 ${result.totalStreamCount} 楼（本次导出 ${result.posts.length} 楼，请求上限 ${result.requestedMax} 楼${result.truncated ? '，已截断' : ''}）`,
    `- 正文来源：${result.usedRawCount} 楼使用 raw 原文，${result.convertedCount} 楼由 cooked HTML 转换（未逐楼请求 /raw）`,
    '',
  ];
  for (const post of result.posts) {
    const { body, source } = postBodyForMarkdown(post);
    lines.push(`## 第 ${post.postNumber} 楼 · @${post.username}`, '');
    if (source === 'cooked') {
      lines.push('> 注：本楼未含 raw 原文，以下内容安全转换自 cooked HTML。', '');
    }
    lines.push(body, '', '---', '');
  }
  return lines.join('\n');
}
