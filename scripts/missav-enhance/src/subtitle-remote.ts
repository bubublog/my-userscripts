// @ts-expect-error -- bundled by esbuild; .ts extension keeps Node TS resolution consistent
import { SUBTITLE_FILE_MAX_BYTES } from './subtitle.ts';
// @ts-expect-error -- bundled by esbuild
import { gmRequest, type GmResponse, type GmTransport } from './net.ts';
// @ts-expect-error -- bundled by esbuild
import { extractBestSubtitleFromZip } from './zip.ts';

export type RemoteSubtitleSource = 'subtitlecat' | 'avsubtitles';

export interface RemoteSubtitleCandidate {
  source: RemoteSubtitleSource;
  title: string;
  lang: string;
  fileName: string;
  detailUrl: string;
  downloadUrl: string;
  subid?: string;
  revid?: string;
}

export interface RemoteSubtitleDownload {
  fileName: string;
  content: string;
  lang: string;
}

export interface RemoteSearchResult {
  candidates: RemoteSubtitleCandidate[];
  errors: string[];
}

export interface HtmlNodeLike {
  getAttribute(name: string): string | null;
  textContent?: string | null;
}
export interface HtmlDocumentLike {
  querySelectorAll(selectors: string): ArrayLike<HtmlNodeLike>;
}
export type HtmlParser = (html: string) => HtmlDocumentLike;

export interface SubtitleRemoteOptions {
  signal?: AbortSignal;
  transport?: GmTransport;
  parseHtml?: HtmlParser;
  maxResults?: number;
}

export const SUBTITLECAT_HOST = 'www.subtitlecat.com';
export const AVSUBTITLES_HOST = 'www.avsubtitles.com';
const SUBTITLECAT_ORIGIN = 'https://www.subtitlecat.com';
const AVSUBTITLES_ORIGIN = 'https://www.avsubtitles.com';

function defaultParseHtml(html: string): HtmlDocumentLike {
  if (typeof DOMParser !== 'function') throw new Error('当前环境不支持 DOMParser');
  return new DOMParser().parseFromString(html, 'text/html');
}

function cleanLabel(text: string | null | undefined, maxLen = 160): string {
  return (text ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function chineseScore(text: string): number {
  const s = text.toLowerCase();
  if (/zh[-_]?cn|zh[-_]?hans|chs|简体中文|简中/.test(s)) return 100;
  if (/zh[-_]?tw|zh[-_]?hk|zh[-_]?hant|cht|繁体中文|繁中/.test(s)) return 90;
  if (/(?:^|[/._\-\s\[(])(zh|zho|chi)(?:$|[/._\-\s\])])/.test(s) || /中文|中字/.test(s)) return 80;
  if (/chinese/.test(s)) return 70;
  return 0;
}

function inferLang(text: string): string {
  const score = chineseScore(text);
  if (score >= 95) return 'zh-CN';
  if (score >= 85) return 'zh-TW';
  if (score >= 65) return 'zh';
  const s = text.toLowerCase();
  if (/ja|jp|jpn|日/.test(s)) return 'ja';
  if (/en|eng|英/.test(s)) return 'en';
  return score > 0 ? 'zh' : 'zh';
}

function safeUrlOnHost(href: string, baseUrl: string, host: string): URL | null {
  if (!href || /^(?:javascript|data|vbscript):/i.test(href.trim())) return null;
  try {
    const u = new URL(href, baseUrl);
    if (u.protocol !== 'https:' || u.hostname.toLowerCase() !== host || u.username || u.password) return null;
    u.hash = '';
    return u;
  } catch { return null; }
}

function forEachAnchor(doc: HtmlDocumentLike, visit: (href: string, text: string) => void): void {
  const nodes = doc.querySelectorAll('a[href]');
  for (let i = 0; i < nodes.length && i < 3000; i++) {
    const n = nodes[i];
    if (!n || typeof n.getAttribute !== 'function') continue;
    visit(n.getAttribute('href') ?? '', cleanLabel(n.textContent, 200));
  }
}

function fileNameFromUrl(u: URL, fallback: string): string {
  const last = u.pathname.split('/').filter(Boolean).pop() ?? '';
  try { return decodeURIComponent(last) || fallback; } catch { return last || fallback; }
}

export function parseSubtitleCatSearchLinks(doc: HtmlDocumentLike, searchUrl: string): { detailUrls: string[]; directSrtUrls: string[] } {
  const details: string[] = [], srtUrls: string[] = [];
  const seenD = new Set<string>(), seenS = new Set<string>();
  forEachAnchor(doc, (href) => {
    const u = safeUrlOnHost(href, searchUrl, SUBTITLECAT_HOST);
    if (!u || !u.pathname.startsWith('/subs/')) return;
    if (/\.srt$/i.test(u.pathname)) {
      if (!seenS.has(u.href) && srtUrls.length < 40) { seenS.add(u.href); srtUrls.push(u.href); }
    } else if (!seenD.has(u.href) && details.length < 12) {
      seenD.add(u.href); details.push(u.href);
    }
  });
  return { detailUrls: details, directSrtUrls: srtUrls };
}

export function parseSubtitleCatSrtLinks(doc: HtmlDocumentLike, detailUrl: string): RemoteSubtitleCandidate[] {
  const rows: Array<{ c: RemoteSubtitleCandidate; score: number }> = [];
  const seen = new Set<string>();
  forEachAnchor(doc, (href, text) => {
    const u = safeUrlOnHost(href, detailUrl, SUBTITLECAT_HOST);
    if (!u || !u.pathname.startsWith('/subs/') || !/\.srt$/i.test(u.pathname) || seen.has(u.href)) return;
    seen.add(u.href);
    const fileName = fileNameFromUrl(u, 'subtitle.srt');
    rows.push({
      c: { source: 'subtitlecat', title: text || fileName, lang: inferLang(`${fileName} ${text}`), fileName,
        detailUrl, downloadUrl: u.href },
      score: chineseScore(`${fileName} ${text}`),
    });
  });
  rows.sort((a, b) => b.score - a.score || a.c.fileName.localeCompare(b.c.fileName));
  return rows.slice(0, 20).map((r) => r.c);
}

export function parseAvSubtitlesMovieLinks(doc: HtmlDocumentLike, baseUrl: string): string[] {
  const out: string[] = [], seen = new Set<string>();
  forEachAnchor(doc, (href) => {
    const u = safeUrlOnHost(href, baseUrl, AVSUBTITLES_HOST);
    if (!u || !u.pathname.startsWith('/movie') || seen.has(u.href)) return;
    seen.add(u.href); out.push(u.href);
  });
  return out.slice(0, 6);
}

export function parseAvSubtitlesSubtitleLinks(doc: HtmlDocumentLike, movieUrl: string): RemoteSubtitleCandidate[] {
  const rows: Array<{ c: RemoteSubtitleCandidate; score: number }> = [];
  const seen = new Set<string>();
  forEachAnchor(doc, (href, text) => {
    const u = safeUrlOnHost(href, movieUrl, AVSUBTITLES_HOST);
    if (!u || !u.pathname.startsWith('/subtitles/')) return;
    const segs = u.pathname.split('/').filter(Boolean);
    // ['subtitles', '<lang>', '<subid>']
    if (segs.length < 3) return;
    const langSeg = segs[1] ?? '', subid = segs[2] ?? '';
    if (!subid || seen.has(u.href)) return;
    seen.add(u.href);
    const label = text || `${subid} (${langSeg})`;
    rows.push({
      c: { source: 'avsubtitles', title: label, lang: inferLang(`${langSeg} ${label}`),
        fileName: `${subid}-${langSeg}.zip`, detailUrl: movieUrl, downloadUrl: `${u.origin}${u.pathname}`, subid },
      score: chineseScore(`${langSeg} ${label}`),
    });
  });
  rows.sort((a, b) => b.score - a.score || a.c.title.localeCompare(b.c.title));
  return rows.slice(0, 12).map((r) => r.c);
}

async function getText(url: string, host: string, opts: SubtitleRemoteOptions): Promise<string> {
  const res = await gmRequest({
    url, method: 'GET', responseType: 'text', allowedHosts: [host],
    transport: opts.transport, signal: opts.signal,
  });
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
  const text = res.responseText || (typeof res.response === 'string' ? res.response : '');
  if (new TextEncoder().encode(text).byteLength > SUBTITLE_FILE_MAX_BYTES * 4) throw new Error('页面响应过大');
  return text;
}

export async function searchSubtitleCat(movieId: string, opts: SubtitleRemoteOptions = {}): Promise<RemoteSubtitleCandidate[]> {
  const searchUrl = `${SUBTITLECAT_ORIGIN}/index.php?search=${encodeURIComponent(movieId)}`;
  const parse = opts.parseHtml ?? defaultParseHtml;
  const html = await getText(searchUrl, SUBTITLECAT_HOST, opts);
  const { detailUrls, directSrtUrls } = parseSubtitleCatSearchLinks(parse(html), searchUrl);
  const found: RemoteSubtitleCandidate[] = directSrtUrls.slice(0, 10).map((u) => ({
    source: 'subtitlecat', title: fileNameFromUrl(new URL(u), 'subtitle.srt'), lang: inferLang(u),
    fileName: fileNameFromUrl(new URL(u), 'subtitle.srt'), detailUrl: searchUrl, downloadUrl: u,
  }));

  for (const detailUrl of detailUrls.slice(0, 4)) {
    if (opts.signal?.aborted) throw new Error('请求已取消');
    try {
      const detailHtml = await getText(detailUrl, SUBTITLECAT_HOST, opts);
      found.push(...parseSubtitleCatSrtLinks(parse(detailHtml), detailUrl));
    } catch (err) {
      if (isAbortError(err, opts.signal)) throw err;
      /* single detail page failure does not block others */
    }
  }
  const seen = new Set<string>(), deduped: RemoteSubtitleCandidate[] = [];
  for (const c of found) { if (!seen.has(c.downloadUrl)) { seen.add(c.downloadUrl); deduped.push(c); } }
  const cap = Math.max(1, Math.min(40, opts.maxResults ?? 24));
  return deduped.slice(0, cap);
}

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  return Boolean(signal?.aborted) || (err instanceof Error && err.name === 'AbortError');
}

export async function searchAvSubtitles(movieId: string, opts: SubtitleRemoteOptions = {}): Promise<RemoteSubtitleCandidate[]> {
  const searchUrl = `${AVSUBTITLES_ORIGIN}/search_results.php?search=${encodeURIComponent(movieId)}`;
  const parse = opts.parseHtml ?? defaultParseHtml;
  const html = await getText(searchUrl, AVSUBTITLES_HOST, opts);
  const movieUrls = parseAvSubtitlesMovieLinks(parse(html), searchUrl).slice(0, 5);
  const nested = await Promise.all(movieUrls.map(async (movieUrl) => {
    if (opts.signal?.aborted) throw new DOMException('已取消搜索', 'AbortError');
    try {
      const detailHtml = await getText(movieUrl, AVSUBTITLES_HOST, opts);
      return parseAvSubtitlesSubtitleLinks(parse(detailHtml), movieUrl);
    } catch (err) {
      if (isAbortError(err, opts.signal)) throw err;
      return [];
    }
  }));
  const seen = new Set<string>(), out: RemoteSubtitleCandidate[] = [];
  for (const c of nested.flat()) {
    if (!seen.has(c.downloadUrl)) { seen.add(c.downloadUrl); out.push(c); }
  }
  const cap = Math.max(1, Math.min(50, opts.maxResults ?? 30));
  return out.slice(0, cap);
}

export async function searchRemoteSubtitles(movieId: string, opts: SubtitleRemoteOptions = {}): Promise<RemoteSearchResult> {
  const id = movieId.trim().slice(0, 80);
  if (!id) throw new Error('请输入要搜索的番号');
  if (opts.signal?.aborted) throw new DOMException('已取消搜索', 'AbortError');
  const settled = await Promise.allSettled([searchSubtitleCat(id, opts), searchAvSubtitles(id, opts)]);
  if (opts.signal?.aborted) throw new DOMException('已取消搜索', 'AbortError');
  const candidates: RemoteSubtitleCandidate[] = [], errors: string[] = [];
  const labels = ['SubtitleCat', 'AVSubtitles'];
  settled.forEach((res, i) => {
    if (res.status === 'fulfilled') candidates.push(...res.value);
    else if (isAbortError(res.reason, opts.signal)) throw res.reason;
    else errors.push(`${labels[i]} 搜索失败：${res.reason instanceof Error ? res.reason.message : String(res.reason)}`);
  });
  return { candidates, errors };
}

function isSafeParamKey(k: string): boolean { return /^[a-zA-Z0-9_.-]{1,40}$/.test(k); }

function extractHiddenFields(doc: HtmlDocumentLike, html: string): Record<string, string> {
  const fields: Record<string, string> = {};
  const nodes = doc.querySelectorAll('input');
  for (let i = 0; i < nodes.length && i < 500; i++) {
    const n = nodes[i];
    if (!n || typeof n.getAttribute !== 'function') continue;
    const key = n.getAttribute('name') || n.getAttribute('id') || '';
    if (!isSafeParamKey(key)) continue;
    const val = n.getAttribute('value') ?? '';
    if (key === 'subid' || key === 'revid' || (n.getAttribute('type') ?? '').toLowerCase() === 'hidden' || !fields[key]) {
      if (val || !(key in fields)) fields[key] = val;
    }
  }
  for (const key of ['subid', 'revid']) {
    if (fields[key]) continue;
    const re = new RegExp(`name=["']?${key}["']?[^>]*value=["']([^"']*)["']`, 'i');
    const m = re.exec(html);
    if (m?.[1]) fields[key] = m[1].slice(0, 200);
  }
  return fields;
}

function encodeForm(fields: Record<string, string>): string {
  return Object.entries(fields).filter(([k]) => isSafeParamKey(k))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
}

function asArrayBuffer(res: GmResponse): ArrayBuffer {
  if (res.response instanceof ArrayBuffer) return res.response;
  if (ArrayBuffer.isView(res.response)) {
    const v = res.response;
    return v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) as ArrayBuffer;
  }
  const text = res.responseText || (typeof res.response === 'string' ? res.response : '');
  return new TextEncoder().encode(text).buffer as ArrayBuffer;
}

function isZipBytes(buf: ArrayBuffer): boolean {
  if (buf.byteLength < 4) return false;
  const b = new Uint8Array(buf, 0, 4);
  return b[0] === 0x50 && b[1] === 0x4b && (b[2] === 0x03 || b[2] === 0x05 || b[2] === 0x07);
}

function findDownloadSubUrl(doc: HtmlDocumentLike): string | null {
  let found: string | null = null;
  const collect = (sel: string, attr: string): void => {
    if (found) return;
    const nodes = doc.querySelectorAll(sel);
    for (let i = 0; i < nodes.length; i++) {
      const href = nodes[i]?.getAttribute(attr) ?? '';
      if (href.includes('download_sub.php')) {
        const u = safeUrlOnHost(href, `${AVSUBTITLES_ORIGIN}/`, AVSUBTITLES_HOST);
        if (u) { found = u.href; return; }
      }
    }
  };
  collect('form[action]', 'action');
  collect('a[href]', 'href');
  return found;
}

async function postAvZip(url: string, fields: Record<string, string>, opts: SubtitleRemoteOptions): Promise<ArrayBuffer> {
  const res = await gmRequest({
    method: 'POST', url, headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    data: encodeForm(fields), responseType: 'arraybuffer', allowedHosts: [AVSUBTITLES_HOST],
    transport: opts.transport, signal: opts.signal,
  });
  if (res.status !== 200) throw new Error(`下载字幕失败（HTTP ${res.status}）`);
  const buf = asArrayBuffer(res);
  if (buf.byteLength > 8 * 1024 * 1024) throw new Error('字幕压缩包超过 8 MiB 上限');
  return buf;
}

async function downloadSubtitleCat(candidate: RemoteSubtitleCandidate, opts: SubtitleRemoteOptions): Promise<RemoteSubtitleDownload> {
  const u = safeUrlOnHost(candidate.downloadUrl, SUBTITLECAT_ORIGIN, SUBTITLECAT_HOST);
  if (!u || !u.pathname.startsWith('/subs/') || !/\.srt$/i.test(u.pathname)) throw new Error('SubtitleCat 下载地址不合法');
  const content = await getText(u.href, SUBTITLECAT_HOST, opts);
  if (!content.trim()) throw new Error('下载到的字幕内容为空');
  if (new TextEncoder().encode(content).byteLength > SUBTITLE_FILE_MAX_BYTES) throw new Error('字幕文件超过 2 MiB 上限');
  const fileName = /\.srt$/i.test(candidate.fileName) ? candidate.fileName : (fileNameFromUrl(u, candidate.fileName || 'subtitle.srt'));
  return { fileName, content, lang: candidate.lang || 'zh' };
}

async function downloadAvSubtitles(candidate: RemoteSubtitleCandidate, opts: SubtitleRemoteOptions): Promise<RemoteSubtitleDownload> {
  const pageUrl = safeUrlOnHost(candidate.downloadUrl, AVSUBTITLES_ORIGIN, AVSUBTITLES_HOST);
  if (!pageUrl || !pageUrl.pathname.startsWith('/subtitles/')) throw new Error('AVSubtitles 字幕页地址不合法');
  const parse = opts.parseHtml ?? defaultParseHtml;

  const pageHtml = await getText(pageUrl.href, AVSUBTITLES_HOST, opts);
  const fields = extractHiddenFields(parse(pageHtml), pageHtml);
  if (!fields.subid && candidate.subid) fields.subid = candidate.subid;
  if (candidate.revid && !fields.revid) fields.revid = candidate.revid;
  if (!fields.subid) throw new Error('未能从字幕页提取隐藏字段 subid');

  let zipBuffer: ArrayBuffer | null = null;
  const pageDlUrl = `${AVSUBTITLES_ORIGIN}/download_page.php`;
  try {
    const first = await postAvZip(pageDlUrl, fields, opts);
    if (isZipBytes(first)) zipBuffer = first;
    else {
      const htmlText = new TextDecoder('utf-8').decode(first);
      const midDoc = parse(htmlText);
      const midFields = extractHiddenFields(midDoc, htmlText);
      const merged: Record<string, string> = { ...fields, ...midFields };
      if (!midFields.subid) merged.subid = fields.subid;
      if (midFields.revid || fields.revid) merged.revid = midFields.revid || fields.revid || '';
      const subUrl = findDownloadSubUrl(midDoc) ?? `${AVSUBTITLES_ORIGIN}/download_sub.php`;
      const second = await postAvZip(subUrl, merged, opts);
      if (isZipBytes(second)) zipBuffer = second;
    }
  } catch { /* fall back to direct download_sub.php below */ }

  if (!zipBuffer) {
    const direct = await postAvZip(`${AVSUBTITLES_ORIGIN}/download_sub.php`, fields, opts);
    if (!isZipBytes(direct)) throw new Error('AVSubtitles 返回内容不是有效 ZIP 压缩包');
    zipBuffer = direct;
  }

  const extracted = await extractBestSubtitleFromZip(zipBuffer);
  if (!extracted) throw new Error('字幕压缩包内未找到可用的中/日/英字幕文件');
  return { fileName: extracted.fileName, content: extracted.content, lang: extracted.lang || candidate.lang || 'zh' };
}

export async function downloadRemoteSubtitle(candidate: RemoteSubtitleCandidate, opts: SubtitleRemoteOptions = {}): Promise<RemoteSubtitleDownload> {
  if (candidate.source === 'subtitlecat') return downloadSubtitleCat(candidate, opts);
  if (candidate.source === 'avsubtitles') return downloadAvSubtitles(candidate, opts);
  throw new Error('未知的字幕来源');
}
