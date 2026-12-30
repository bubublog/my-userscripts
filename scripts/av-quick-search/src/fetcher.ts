import type { AvCodeKind } from './matcher';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { toSafeHttpUrl } from './engines.ts';

export interface AvDetail {
  code: string;
  title: string;
  coverUrl: string | null;
  date: string | null;
  actors: string[];
  tags: string[];
  detailUrl: string | null;
  source: 'javbus' | 'javdb' | 'fc2hub';
}

/* -------------------------------------------------------------------------- */
/* Minimal dependency-free HTML tree parser (pure function, Node & browser)    */
/* -------------------------------------------------------------------------- */

interface HtmlNode {
  tag: string; // lowercase tag name; '#text' for text nodes; '' for root
  attrs: Record<string, string>;
  children: HtmlNode[];
  parent: HtmlNode | null;
  text: string;
}

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta',
  'param', 'source', 'track', 'wbr',
]);
const RAW_TEXT_TAGS = new Set(['script', 'style', 'title', 'textarea']);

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
          try {
            const cp = b.startsWith('#x')
              ? Number.parseInt(b.slice(2), 16)
              : Number.parseInt(b.slice(1), 10);
            if (!Number.isFinite(cp) || cp < 0 || cp > 0x10ffff) return full;
            return String.fromCodePoint(cp);
          } catch {
            return full;
          }
        }
      }
    },
  );
}

function parseHtml(input: string): HtmlNode {
  const root: HtmlNode = { tag: '', attrs: {}, children: [], parent: null, text: '' };
  const stack: HtmlNode[] = [root];
  let pos = 0;
  const len = input.length;

  const pushText = (raw: string, decode = true) => {
    if (!raw) return;
    const node: HtmlNode = {
      tag: '#text',
      attrs: {},
      children: [],
      parent: stack[stack.length - 1],
      text: decode ? decodeEntities(raw) : raw,
    };
    node.parent?.children.push(node);
  };

  while (pos < len) {
    const lt = input.indexOf('<', pos);
    if (lt === -1) {
      pushText(input.slice(pos));
      break;
    }
    if (lt > pos) pushText(input.slice(pos, lt));

    if (input.startsWith('<!--', lt)) {
      const endComment = input.indexOf('-->', lt + 4);
      pos = endComment === -1 ? len : endComment + 3;
      continue;
    }
    if (input.startsWith('<!', lt) || input.startsWith('<?', lt)) {
      const endDecl = input.indexOf('>', lt + 2);
      pos = endDecl === -1 ? len : endDecl + 1;
      continue;
    }
    if (input.startsWith('</', lt)) {
      const closeMatch = /^<\/\s*([A-Za-z][A-Za-z0-9:-]*)/.exec(input.slice(lt, lt + 80));
      const closeGt = input.indexOf('>', lt + 2);
      pos = closeGt === -1 ? len : closeGt + 1;
      if (closeMatch) {
        const name = closeMatch[1].toLowerCase();
        for (let i = stack.length - 1; i >= 1; i--) {
          if (stack[i].tag === name) {
            stack.length = i;
            break;
          }
        }
      }
      continue;
    }

    const openMatch = /^<([A-Za-z][A-Za-z0-9:-]*)/.exec(input.slice(lt, lt + 40));
    if (!openMatch) {
      pushText('<', false);
      pos = lt + 1;
      continue;
    }
    const tag = openMatch[1].toLowerCase();
    const attrStart = lt + openMatch[0].length;
    let gt = attrStart;
    let quote: string | null = null;
    while (gt < len) {
      const ch = input[gt];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      gt++;
    }
    if (gt >= len) break;

    let attrChunk = input.slice(attrStart, gt);
    const selfClosing = /\/\s*$/.test(attrChunk) || VOID_TAGS.has(tag);
    attrChunk = attrChunk.replace(/\/\s*$/, '');
    const attrs: Record<string, string> = {};
    const attrRe = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*)))?/g;
    for (const m of attrChunk.matchAll(attrRe)) {
      const key = m[1].toLowerCase();
      if (!(key in attrs)) attrs[key] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
    }

    const node: HtmlNode = {
      tag,
      attrs,
      children: [],
      parent: stack[stack.length - 1],
      text: '',
    };
    node.parent?.children.push(node);
    pos = gt + 1;

    if (RAW_TEXT_TAGS.has(tag)) {
      const closeRe = new RegExp(`</${tag}\\b`, 'i');
      const rest = input.slice(pos);
      const cm = closeRe.exec(rest);
      const rawEnd = cm ? pos + cm.index : len;
      const innerText = input.slice(pos, rawEnd);
      node.children.push({
        tag: '#text',
        attrs: {},
        children: [],
        parent: node,
        text: tag === 'title' || tag === 'textarea' ? decodeEntities(innerText) : innerText,
      });
      pos = rawEnd;
      continue; // closing tag handled by next loop iteration
    }

    if (!selfClosing) stack.push(node);
  }
  return root;
}

function hasClass(node: HtmlNode, cls: string): boolean {
  return (node.attrs.class ?? '').split(/\s+/).includes(cls);
}

function walkElements(node: HtmlNode, visit: (n: HtmlNode) => void): void {
  if (node.tag && node.tag !== '#text') visit(node);
  for (const child of node.children) walkElements(child, visit);
}

function findAll(root: HtmlNode, pred: (n: HtmlNode) => boolean): HtmlNode[] {
  const out: HtmlNode[] = [];
  walkElements(root, (n) => {
    if (pred(n)) out.push(n);
  });
  return out;
}

function findFirst(root: HtmlNode, pred: (n: HtmlNode) => boolean): HtmlNode | null {
  return findAll(root, pred)[0] ?? null;
}

function rawText(node: HtmlNode): string {
  if (node.tag === '#text') return node.text;
  if (node.tag === 'script' || node.tag === 'style') return '';
  return node.children.map(rawText).join('');
}

function textOf(node: HtmlNode | null | undefined): string {
  if (!node) return '';
  return rawText(node).replace(/\s+/g, ' ').trim();
}

function findDescendant(root: HtmlNode | null, pred: (n: HtmlNode) => boolean): HtmlNode | null {
  if (!root) return null;
  for (const child of root.children) {
    if (child.tag && child.tag !== '#text') {
      if (pred(child)) return child;
      const nested = findDescendant(child, pred);
      if (nested) return nested;
    }
  }
  return null;
}

function findMetaContent(root: HtmlNode, key: 'property' | 'name', value: string): string | null {
  const meta = findFirst(
    root,
    (n) => n.tag === 'meta' && (n.attrs[key] ?? '').toLowerCase() === value.toLowerCase(),
  );
  return meta?.attrs.content?.trim() || null;
}

function toDocumentHtml(input: string | Document): string {
  if (typeof input === 'string') return input;
  return input.documentElement?.outerHTML ?? '';
}

function formatDate(raw: string | null): string | null {
  if (!raw) return null;
  const m = /(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(raw);
  if (!m) return null;
  return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
}

function uniqueStrings(items: string[], limit = 50): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const cleaned = item.replace(/\s+/g, ' ').trim();
    if (!cleaned || cleaned.length > 120 || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= limit) break;
  }
  return out;
}

function resolveCover(rawCandidate: string | null, baseUrl: string): string | null {
  if (!rawCandidate) return null;
  return toSafeHttpUrl(rawCandidate, baseUrl);
}

/* -------------------------------------------------------------------------- */
/* Pure parsers                                                               */
/* -------------------------------------------------------------------------- */

export function parseJavBusHtml(
  input: string | Document,
  code = '',
  baseUrl = 'https://www.javbus.com/',
): AvDetail | null {
  const root = parseHtml(toDocumentHtml(input));
  const safeBase = toSafeHttpUrl(baseUrl) ?? 'https://www.javbus.com/';

  const bigImageContainer = findFirst(root, (n) => hasClass(n, 'bigImage'));
  const coverImg = findDescendant(bigImageContainer, (n) => n.tag === 'img');
  const rawCover =
    coverImg?.attrs.src?.trim() ||
    coverImg?.attrs['data-src']?.trim() ||
    findMetaContent(root, 'property', 'og:image');
  const coverUrl = resolveCover(rawCover, safeBase);

  const h3 = findFirst(root, (n) => n.tag === 'h3' && textOf(n).length > 3);
  const rawDocTitle = textOf(findFirst(root, (n) => n.tag === 'title'));
  if (/404|not found|頁面不存在|ページが見つかりません/i.test(rawDocTitle)) return null;
  const title = h3
    ? textOf(h3)
    : rawDocTitle.replace(/\s*[-–|]\s*JavBus.*$/i, '').trim();

  let date: string | null = null;
  for (const header of findAll(root, (n) => hasClass(n, 'header'))) {
    const label = textOf(header);
    if (/發行日期|发行日期|発売日|上映日期|Release Date/i.test(label)) {
      const parent = header.parent;
      date = formatDate(textOf(parent)) ?? formatDate(label);
      if (date) break;
    }
  }

  const actorNames: string[] = [];
  for (const box of findAll(root, (n) => hasClass(n, 'star-name'))) {
    const a = box.tag === 'a' ? box : findDescendant(box, (n) => n.tag === 'a');
    const name = textOf(a ?? box);
    if (name && name !== '♀' && name !== '♂') actorNames.push(name);
  }

  const tagNames: string[] = [];
  const inputs = findAll(root, (n) => n.tag === 'input' && n.attrs.name === 'gr_sel');
  for (const inputNode of inputs) {
    const labelText = textOf(inputNode.parent);
    if (labelText) tagNames.push(labelText);
  }
  if (tagNames.length === 0) {
    for (const a of findAll(root, (n) => n.tag === 'a' && hasClass(n, 'genre'))) {
      tagNames.push(textOf(a));
    }
  }

  const detailUrl = code ? toSafeHttpUrl(encodeURIComponent(code), safeBase) : null;
  const hasDetailSignal = coverUrl !== null || date !== null || actorNames.length > 0 || h3 !== null;
  if (!hasDetailSignal || (!title && !coverUrl)) return null;

  return {
    code,
    title: title || code,
    coverUrl,
    date,
    actors: uniqueStrings(actorNames, 30),
    tags: uniqueStrings(tagNames, 40),
    detailUrl: detailUrl ?? 'https://www.javbus.com/',
    source: 'javbus',
  };
}

export function parseJavDbHtml(
  input: string | Document,
  code = '',
  baseUrl = 'https://javdb.com/',
): AvDetail | null {
  const root = parseHtml(toDocumentHtml(input));
  const safeBase = toSafeHttpUrl(baseUrl) ?? 'https://javdb.com/';

  const metaPanel = findFirst(root, (n) => hasClass(n, 'video-meta-panel'));
  const panels = findAll(root, (n) => hasClass(n, 'panel-block'));
  if (!metaPanel && panels.length === 0) return null;

  const coverImg =
    findDescendant(metaPanel, (n) => n.tag === 'img') ??
    findFirst(root, (n) => n.tag === 'img' && (hasClass(n, 'video-cover') || hasClass(n.parent ?? n, 'video-cover')));
  const rawCover =
    coverImg?.attrs.src?.trim() ||
    coverImg?.attrs['data-src']?.trim() ||
    findMetaContent(root, 'property', 'og:image');
  const coverUrl = resolveCover(rawCover, safeBase);

  const titleEl = findFirst(root, (n) => hasClass(n, 'current-title'));
  const rawDocTitle = textOf(findFirst(root, (n) => n.tag === 'title'));
  if (/404|not found|頁面不存在|ページが見つかりません/i.test(rawDocTitle)) return null;
  const title = titleEl
    ? textOf(titleEl)
    : rawDocTitle.replace(/\s*[-–|]\s*JavDB.*$/i, '').trim();

  let date: string | null = null;
  const actorNames: string[] = [];
  const tagNames: string[] = [];

  for (const panel of panels) {
    const pText = textOf(panel);
    if (!date && /日期|発売日|发行日|發行日/i.test(pText)) {
      date = formatDate(pText);
    }
    if (/演員|演员|出演者/.test(pText)) {
      for (const a of findAll(panel, (n) => n.tag === 'a')) {
        const name = textOf(a);
        if (name && name !== '♀' && name !== '♂') actorNames.push(name);
      }
    }
    if (/類別|类别|ジャンル|标签/.test(pText)) {
      const links = findAll(panel, (n) => n.tag === 'a').map((a) => textOf(a));
      if (links.length > 0) tagNames.push(...links);
      else {
        const afterColon = pText.split(/[:：]/).slice(1).join(':');
        tagNames.push(...afterColon.split(/[,，、]/));
      }
    }
  }

  if (!title && !coverUrl) return null;
  return {
    code,
    title: title || code,
    coverUrl,
    date,
    actors: uniqueStrings(actorNames, 30),
    tags: uniqueStrings(tagNames, 40),
    detailUrl: safeBase,
    source: 'javdb',
  };
}

export function extractJavDbResultUrl(
  html: string,
  code: string,
  baseUrl = 'https://javdb.com/',
): string | null {
  const root = parseHtml(html);
  const safeBase = toSafeHttpUrl(baseUrl) ?? 'https://javdb.com/';
  const codeKey = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const items = findAll(root, (n) => hasClass(n, 'item'));

  const pickHref = (container: HtmlNode): string | null => {
    const a =
      container.tag === 'a' && (container.attrs.href ?? '').includes('/v/')
        ? container
        : findDescendant(container, (n) => n.tag === 'a' && (n.attrs.href ?? '').includes('/v/'));
    const href = a?.attrs.href;
    if (!href) return null;
    try {
      const url = new URL(href, safeBase);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
      if (url.hostname !== 'javdb.com') return null;
      if (!url.pathname.includes('/v/')) return null;
      return url.href;
    } catch {
      return null;
    }
  };

  for (const item of items) {
    const itemKey = textOf(item).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!codeKey || itemKey.includes(codeKey)) {
      const found = pickHref(item);
      if (found) return found;
    }
  }
  return null;
}

export function parseFc2HubHtml(
  input: string | Document,
  code = '',
  baseUrl = 'https://fc2hub.com/',
): AvDetail | null {
  const root = parseHtml(toDocumentHtml(input));
  const safeBase = toSafeHttpUrl(baseUrl) ?? 'https://fc2hub.com/';

  const titleEl = findFirst(root, (n) => hasClass(n, 'fc2-title'));
  const title = titleEl ? textOf(titleEl) : '';
  if (!title) return null;

  const col = findFirst(root, (n) => hasClass(n, 'col-xl-4'));
  const cardBody = findDescendant(col, (n) => hasClass(n, 'card-body')) ?? col;
  const row = findDescendant(cardBody, (n) => hasClass(n, 'row')) ?? cardBody;
  const coverAnchor = findDescendant(row, (n) => n.tag === 'a' && !!n.attrs.href);
  const colImg = findDescendant(col, (n) => n.tag === 'img');
  const rawCover =
    coverAnchor?.attrs.href?.trim() ||
    colImg?.attrs.src?.trim() ||
    colImg?.attrs['data-src']?.trim() ||
    findMetaContent(root, 'property', 'og:image');
  const coverUrl = resolveCover(rawCover, safeBase);

  const published = findMetaContent(root, 'property', 'videos:published_time');
  const date = formatDate(published);

  const keywords = findMetaContent(root, 'name', 'keywords');
  const tagNames = keywords ? keywords.split(/[,，、]/) : [];

  return {
    code,
    title,
    coverUrl,
    date,
    actors: [],
    tags: uniqueStrings(tagNames, 40),
    detailUrl: safeBase,
    source: 'fc2hub',
  };
}

/* -------------------------------------------------------------------------- */
/* TTL + LRU cache                                                            */
/* -------------------------------------------------------------------------- */

export const CACHE_STORAGE_KEY = 'avqs_detail_cache_v1';
export const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const CACHE_MAX_ENTRIES = 200;
export const CACHE_FLUSH_DELAY_MS = 2000; // coalesce cache-hit timestamp writes within 2s

export interface CacheEntry {
  /** Last access timestamp (ms). Updated on cache hits for LRU semantics. */
  ts: number;
  detail: AvDetail;
}

export type CacheData = Record<string, CacheEntry>;

function isValidDetail(value: unknown): value is AvDetail {
  if (!value || typeof value !== 'object') return false;
  const d = value as Partial<AvDetail>;
  return (
    typeof d.title === 'string' &&
    (d.coverUrl === null || typeof d.coverUrl === 'string') &&
    Array.isArray(d.actors) &&
    Array.isArray(d.tags)
  );
}

/**
 * Pure cache pruning: drops expired/invalid entries and keeps at most `maxEntries`
 * most-recently-used entries.
 */
export function pruneCache(
  raw: unknown,
  now: number,
  maxEntries: number = CACHE_MAX_ENTRIES,
  ttlMs: number = CACHE_TTL_MS,
): CacheData {
  const out: CacheData = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;

  const freshKeys: Array<[string, CacheEntry]> = [];
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const entry = value as Partial<CacheEntry>;
    if (typeof entry.ts !== 'number' || !Number.isFinite(entry.ts)) continue;
    if (now - entry.ts >= ttlMs) continue;
    if (!isValidDetail(entry.detail)) continue;
    freshKeys.push([key, { ts: entry.ts, detail: entry.detail }]);
  }

  freshKeys.sort((a, b) => b[1].ts - a[1].ts);
  for (const [key, entry] of freshKeys.slice(0, Math.max(0, maxEntries))) {
    out[key] = entry;
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Fetch orchestration with in-flight dedup & fallback                        */
/* -------------------------------------------------------------------------- */

export interface FetchResponse {
  status: number;
  responseText: string;
  finalUrl?: string;
}

export type RequestFn = (url: string, timeoutMs: number) => Promise<FetchResponse>;

export interface FetcherDeps {
  request?: RequestFn;
  loadCache?: () => unknown;
  saveCache?: (data: CacheData) => void;
  now?: () => number;
  timeoutMs?: number;
  cacheFlushDelayMs?: number;
}

const DEFAULT_TIMEOUT_MS = 8000;
const ALLOWED_FETCH_HOSTS = new Set([
  'javbus.com',
  'www.javbus.com',
  'javdb.com',
  'fc2hub.com',
]);

export function createGmRequest(): RequestFn {
  return (url, timeoutMs) =>
    new Promise<FetchResponse>((resolve, reject) => {
      const safeUrl = toSafeHttpUrl(url);
      if (!safeUrl) {
        reject(new Error('Unsafe URL'));
        return;
      }
      const host = new URL(safeUrl).hostname.toLowerCase();
      if (!ALLOWED_FETCH_HOSTS.has(host)) {
        reject(new Error(`Host not allowed: ${host}`));
        return;
      }
      if (typeof GM_xmlhttpRequest !== 'function') {
        reject(new Error('GM_xmlhttpRequest unavailable'));
        return;
      }
      try {
        GM_xmlhttpRequest({
          method: 'GET',
          url: safeUrl,
          timeout: timeoutMs,
          headers: { Accept: 'text/html,application/xhtml+xml' },
          onload: (res) => {
            resolve({
              status: res.status,
              responseText: typeof res.responseText === 'string' ? res.responseText : '',
              finalUrl: res.finalUrl,
            });
          },
          onerror: () => reject(new Error('Network error')),
          ontimeout: () => reject(new Error('Request timeout')),
          onabort: () => reject(new Error('Request aborted')),
        });
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
}

function isOkResponse(res: FetchResponse): boolean {
  return res.status >= 200 && res.status < 300 && typeof res.responseText === 'string' && res.responseText.length > 0;
}

function safeBaseUrl(candidate: string | undefined, fallback: string): string {
  const safe = candidate ? toSafeHttpUrl(candidate) : null;
  if (!safe) return fallback;
  const host = new URL(safe).hostname.toLowerCase();
  return ALLOWED_FETCH_HOSTS.has(host) ? safe : fallback;
}

function responseMatchesCode(responseText: string, code: string): boolean {
  const codeCompact = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!codeCompact) return false;
  const pageCompact = responseText.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (pageCompact.includes(codeCompact)) return true;
  // FC2 pages may display only the numeric ID (e.g. FC2-PPV-1234567 -> 1234567).
  const fc2Match = /^FC2(?:PPV)?(\d{5,8})$/.exec(codeCompact);
  if (fc2Match) {
    return pageCompact.includes(fc2Match[1]);
  }
  return false;
}

async function fetchFromJavBus(
  code: string,
  request: RequestFn,
  timeoutMs: number,
): Promise<AvDetail | null> {
  const url = toSafeHttpUrl(`https://www.javbus.com/${encodeURIComponent(code)}`);
  if (!url) return null;
  try {
    const res = await request(url, timeoutMs);
    if (!isOkResponse(res)) return null;
    const base = safeBaseUrl(res.finalUrl, url);
    const detail = parseJavBusHtml(res.responseText, code, base);
    if (!detail) return null;
    if (!responseMatchesCode(res.responseText, code)) return null;
    return { ...detail, detailUrl: base, code };
  } catch {
    return null;
  }
}

async function fetchFromJavDb(
  code: string,
  request: RequestFn,
  timeoutMs: number,
): Promise<AvDetail | null> {
  try {
    const searchUrl = `https://javdb.com/search?q=${encodeURIComponent(code)}&f=all`;
    const res = await request(searchUrl, timeoutMs);
    if (!isOkResponse(res)) return null;
    const base = safeBaseUrl(res.finalUrl, 'https://javdb.com/');
    const direct = parseJavDbHtml(res.responseText, code, base);
    if (direct && responseMatchesCode(res.responseText, code)) {
      return { ...direct, detailUrl: base, code };
    }

    const detailUrl = extractJavDbResultUrl(res.responseText, code, base);
    if (!detailUrl || !ALLOWED_FETCH_HOSTS.has(new URL(detailUrl).hostname.toLowerCase())) return null;
    const detailRes = await request(detailUrl, timeoutMs);
    if (!isOkResponse(detailRes)) return null;
    if (!responseMatchesCode(detailRes.responseText, code)) return null;
    const detail = parseJavDbHtml(detailRes.responseText, code, detailUrl);
    return detail ? { ...detail, detailUrl, code } : null;
  } catch {
    return null;
  }
}

async function fetchFromFc2Hub(
  code: string,
  request: RequestFn,
  timeoutMs: number,
): Promise<AvDetail | null> {
  try {
    const searchUrl = `https://fc2hub.com/search?kw=${encodeURIComponent(code)}`;
    const res = await request(searchUrl, timeoutMs);
    if (!isOkResponse(res)) return null;
    const base = safeBaseUrl(res.finalUrl, searchUrl);
    if (!responseMatchesCode(res.responseText, code)) return null;
    const detail = parseFc2HubHtml(res.responseText, code, base);
    return detail ? { ...detail, detailUrl: base, code } : null;
  } catch {
    return null;
  }
}

export interface DetailFetcher {
  fetchDetail(code: string, kind: AvCodeKind): Promise<AvDetail | null>;
  clearCache(): void;
  /** Immediately persist pending cache-hit timestamps (if any) and cancel their timer. */
  flushCache(): void;
  /** Cancel the pending write timer and flush pending hit timestamps once. Idempotent. */
  dispose(): void;
}

export function createDetailFetcher(deps: FetcherDeps = {}): DetailFetcher {
  const request = deps.request ?? createGmRequest();
  const now = deps.now ?? (() => Date.now());
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const inFlight = new Map<string, Promise<AvDetail | null>>();

  const cacheFlushDelayMs = Math.max(0, deps.cacheFlushDelayMs ?? CACHE_FLUSH_DELAY_MS);
  const pendingHits = new Map<string, number>();
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  let memoryFallback: CacheData = {};
  const loadCache: () => unknown = deps.loadCache ?? (() => {
    try {
      if (typeof GM_getValue === 'function') return GM_getValue(CACHE_STORAGE_KEY, memoryFallback);
    } catch {
      // Storage access denied or unavailable: fall back to memory cache.
    }
    return memoryFallback;
  });
  const saveCache: (data: CacheData) => void = deps.saveCache ?? ((data) => {
    memoryFallback = data;
    try {
      if (typeof GM_setValue === 'function') GM_setValue(CACHE_STORAGE_KEY, data);
    } catch {
      // Ignore persistence failures; memory copy already updated.
    }
  });

  const clearFlushTimer = (): void => {
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
  };

  /**
   * Overlay pending hit timestamps onto entries that exist in `raw` (never re-adding missing keys).
   * Applying before pruneCache keeps sliding TTL and LRU ordering accurate before hits reach disk.
   */
  const overlayPendingHits = (raw: unknown): { data: unknown; applied: boolean } => {
    if (pendingHits.size === 0 || !raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { data: raw, applied: false };
    }
    const merged: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
    let applied = false;
    for (const [key, ts] of pendingHits) {
      const entry = merged[key];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const prevTs = (entry as Partial<CacheEntry>).ts;
      const nextTs = typeof prevTs === 'number' ? Math.max(prevTs, ts) : ts;
      merged[key] = { ...(entry as Record<string, unknown>), ts: nextTs };
      if (nextTs !== prevTs) applied = true;
    }
    return { data: merged, applied };
  };

  const flushPendingHits = (): void => {
    clearFlushTimer();
    if (pendingHits.size === 0) return;
    try {
      // Re-read the latest cache table so concurrent additions are preserved and evictions win.
      const { data, applied } = overlayPendingHits(loadCache());
      if (applied) saveCache(pruneCache(data, now()));
      pendingHits.clear();
    } catch {
      // Keep pending timestamps in memory for a future flush if storage read/write failed.
    }
  };

  const scheduleFlush = (): void => {
    if (flushTimer !== null || pendingHits.size === 0) return;
    flushTimer = setTimeout(flushPendingHits, cacheFlushDelayMs);
  };

  async function fetchDetail(codeInput: string, kind: AvCodeKind): Promise<AvDetail | null> {
    const code = String(codeInput ?? '').trim().toUpperCase();
    if (!code || code.length > 40) return null;

    try {
      const { data } = overlayPendingHits(loadCache());
      const current = pruneCache(data, now());
      const hit = current[code];
      if (hit) {
        pendingHits.set(code, Math.max(hit.ts, now()));
        scheduleFlush();
        return hit.detail;
      }
    } catch {
      // Corrupted cache must never block network fallback.
    }

    const existing = inFlight.get(code);
    if (existing) return existing;

    const work = (async (): Promise<AvDetail | null> => {
      let detail: AvDetail | null = null;
      try {
        if (kind === 'fc2') {
          detail = (await fetchFromFc2Hub(code, request, timeoutMs)) ??
            (await fetchFromJavDb(code, request, timeoutMs));
        } else {
          detail = (await fetchFromJavBus(code, request, timeoutMs)) ??
            (await fetchFromJavDb(code, request, timeoutMs));
        }
      } catch {
        detail = null;
      }

      if (detail) {
        try {
          const { data } = overlayPendingHits(loadCache());
          const latest = pruneCache(data, now());
          latest[code] = { ts: now(), detail };
          saveCache(pruneCache(latest, now()));
          // The immediate write above already persisted pending timestamps for surviving entries.
          pendingHits.clear();
          clearFlushTimer();
        } catch {
          // Ignore cache write errors.
        }
      }
      return detail;
    })();

    const tracked = work.finally(() => {
      inFlight.delete(code);
    });
    // Ensure neither branch can ever produce an unhandled rejection.
    const safePromise = tracked.catch(() => null);
    inFlight.set(code, safePromise);
    return safePromise;
  }

  return {
    fetchDetail,
    clearCache(): void {
      clearFlushTimer();
      pendingHits.clear();
      memoryFallback = {};
      try {
        saveCache({});
      } catch {
        // ignore
      }
    },
    flushCache(): void {
      flushPendingHits();
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      flushPendingHits();
    },
  };
}
