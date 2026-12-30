import type { ActressRef, MovieMeta, ResumeEntry } from './types';

export const MOVIE_SLUG_RE = /^[a-z0-9][a-z0-9_-]*-[a-z0-9_-]*\d[a-z0-9_-]*$/i;

export const EXCLUDED_LIST_SEGMENTS = new Set([
  'search', 'genres', 'actresses', 'makers', 'series', 'new', 'dm18', 'fc2',
  'tags', 'labels', 'trending', 'random', 'login', 'register', 'history',
]);

export const LANGUAGE_PREFIXES = new Set([
  'en', 'ja', 'zh', 'ko', 'zh-cn', 'zh-tw', 'zh-hans', 'zh-hant', 'cn', 'tw', 'jp',
]);

const CODE_LABEL_RE = /^(?:code|番号|番號|品番)$/i;

// Ordered longest-first is handled by the loop until no suffix matches.
const ID_SUFFIX_RES: readonly RegExp[] = [
  /[-_\s]+chinese[-_\s]*subtitles?$/i,
  /[-_\s]+uncensored[-_\s]*leak$/i,
  /[-_\s]+uncensored$/i,
  /[-_\s]+leak$/i,
  /[-_\s]+ch$/i,
  /[-_\s]+hd$/i,
  /[-_\s]+4k$/i,
  /[\s_-]*中文字幕$/i,
  /[\s_-]*中字$/i,
];

export interface MoviePathInfo {
  isMovie: boolean;
  slug: string;
  resumeKey: string;
  language: string | null;
}

function pathSegments(pathname: string): { segments: string[]; language: string | null } {
  const clean = (pathname || '').split(/[?#]/, 1)[0] ?? '';
  const raw = clean.split('/').map((s) => s.trim()).filter(Boolean);
  let language: string | null = null;
  let segments = raw;
  if (segments.length >= 2 && LANGUAGE_PREFIXES.has(segments[0].toLowerCase())) {
    language = segments[0].toLowerCase();
    segments = segments.slice(1);
  }
  return { segments, language };
}

export function parseMoviePath(pathname: string): MoviePathInfo {
  const { segments, language } = pathSegments(pathname);
  const slug = (segments[segments.length - 1] ?? '').toLowerCase();
  const first = (segments[0] ?? '').toLowerCase();
  const excluded = EXCLUDED_LIST_SEGMENTS.has(first);
  return {
    isMovie: segments.length === 1 && !excluded && MOVIE_SLUG_RE.test(slug),
    slug,
    resumeKey: slug,
    language,
  };
}

export function isMoviePage(pathname: string): boolean {
  return parseMoviePath(pathname).isMovie;
}

/** Language-stripped version-preserving resume key; distinct variants do not overwrite each other. */
export function buildResumeKey(pathname: string): string {
  const { segments } = pathSegments(pathname);
  return (segments[segments.length - 1] ?? '').toLowerCase();
}

export function normalizeMovieId(raw: string): string {
  let value = (raw ?? '').trim();
  if (!value) return '';
  value = value.replace(/\s+/g, ' ');
  let changed = true;
  while (changed) {
    changed = false;
    for (const re of ID_SUFFIX_RES) {
      const next = value.replace(re, '').replace(/[\s_-]+$/g, '');
      if (next !== value) {
        value = next;
        changed = true;
      }
    }
  }
  return value.replace(/_/g, '-').replace(/\s+/g, '-').replace(/-+/g, '-').toUpperCase();
}

function isCodeLabel(text: string): boolean {
  const cleaned = (text ?? '').replace(/[:：]\s*$/u, '').trim();
  return CODE_LABEL_RE.test(cleaned);
}

export function extractCodeFromDom(doc: Document): string | null {
  const blocks = doc.querySelectorAll<HTMLElement>('.text-secondary');
  for (const block of blocks) {
    const firstSpan = block.querySelector('span');
    if (!firstSpan || !isCodeLabel(firstSpan.textContent ?? '')) continue;
    const value = block.querySelector<HTMLElement>('.font-medium')?.textContent?.trim();
    if (value) return value;
  }
  return null;
}

function cleanTitle(text: string): string {
  return (text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
}

function attrOf(el: unknown, name: string): string {
  try { return el && typeof (el as Element).getAttribute === 'function' ? ((el as Element).getAttribute(name) ?? '') : ''; } catch { return ''; }
}
function queryAll(root: unknown, sel: string): unknown[] {
  try { return root && typeof (root as ParentNode).querySelectorAll === 'function' ? Array.from((root as ParentNode).querySelectorAll(sel)) : []; } catch { return []; }
}
function queryOne(root: unknown, sel: string): unknown {
  try { return root && typeof (root as ParentNode).querySelector === 'function' ? (root as ParentNode).querySelector(sel) : null; } catch { return null; }
}
function textOf(node: unknown): string { return (node as { textContent?: string } | null)?.textContent ?? ''; }
function safeHttpPath(href: string): string | null {
  if (!href || /^(?:javascript|data|vbscript):/i.test(href.trim())) return null;
  try { const u = new URL(href, 'https://missav.local'); return u.protocol === 'http:' || u.protocol === 'https:' ? u.pathname : null; } catch { return null; }
}
export function extractActressSlugFromHref(href: string): string | null {
  const path = safeHttpPath(href);
  const m = path ? /(?:^|\/)actresses\/([^/?#]+)/i.exec(path) : null;
  if (!m?.[1]) return null;
  let slug = m[1].toLowerCase();
  try { slug = decodeURIComponent(slug); } catch { /* keep */ }
  return slug && slug !== 'actresses' && slug.length <= 100 && !/[\s\\/]/.test(slug) ? slug : null;
}
const GENERIC_ACTRESS = new Set(['actress', 'actresses', '女優', '女优', '演员', '演員', '更多', 'more']);
const GENERIC_TAG = new Set(['genre', 'genres', 'tag', 'tags', '類型', '类型', 'ジャンル', '标签']);
const MAKER_LABEL_RE = /^(?:maker|studio|片商|廠商|厂商|製作商|制作商|メーカー|メーカ)/i;
const stripColon = (s: string): string => s.replace(/[:：]\s*$/u, '').trim();

function extractMetadataExtras(doc: Document): { actresses: ActressRef[]; tags: string[]; maker: string } {
  const actresses: ActressRef[] = [];
  const aSeen = new Set<string>();
  const addActress = (nameRaw: string, href: string): void => {
    const slug = extractActressSlugFromHref(href);
    const name = cleanTitle(nameRaw).slice(0, 60);
    if (!slug || !name || GENERIC_ACTRESS.has(name.toLowerCase()) || aSeen.has(slug) || actresses.length >= 20) return;
    aSeen.add(slug);
    actresses.push({ name, slug });
  };
  const blocks = queryAll(doc, '.text-secondary');
  for (const a of queryAll(doc, 'a[href*="/actresses/"]').slice(0, 120)) addActress(textOf(a), attrOf(a, 'href'));
  for (const block of blocks) {
    if (!/^(?:actress(?:es)?|女優|女优|演員|演员)/i.test(stripColon(textOf(queryOne(block, 'span'))))) continue;
    for (const a of queryAll(block, 'a[href]').slice(0, 30)) addActress(textOf(a), attrOf(a, 'href'));
  }
  const tags: string[] = [];
  const tSeen = new Set<string>();
  for (const a of queryAll(doc, 'a[href*="/genres/"], a[href*="/tags/"]').slice(0, 80)) {
    const tag = cleanTitle(textOf(a)).slice(0, 40);
    const key = tag.toLowerCase();
    if (!tag || GENERIC_TAG.has(key) || tSeen.has(key) || tags.length >= 40) continue;
    tSeen.add(key);
    tags.push(tag);
  }
  let maker = '';
  for (const block of blocks) {
    if (!MAKER_LABEL_RE.test(stripColon(textOf(queryOne(block, 'span'))))) continue;
    maker = cleanTitle(textOf(queryOne(block, 'a[href]')) || textOf(queryOne(block, '.font-medium'))).slice(0, 100);
    if (maker) break;
  }
  if (!maker) {
    for (const a of queryAll(doc, 'a[href*="/makers/"]').slice(0, 20)) {
      const text = cleanTitle(textOf(a)).slice(0, 100);
      if (text && !MAKER_LABEL_RE.test(text)) { maker = text; break; }
    }
  }
  return { actresses, tags, maker };
}

export function extractMovieMeta(doc: Document, pathname: string): MovieMeta | null {
  const info = parseMoviePath(pathname);
  if (!info.isMovie) return null;
  const rawId = extractCodeFromDom(doc) || info.slug;
  const movieId = normalizeMovieId(rawId) || normalizeMovieId(info.slug);
  if (!movieId) return null;
  const extras = extractMetadataExtras(doc);
  return { movieId, rawId, slug: info.slug, resumeKey: info.resumeKey,
    title: cleanTitle(textOf(queryOne(doc, 'h1'))) || cleanTitle(doc.title || ''), ...extras };
}

export interface MovieCardLink { anchor: HTMLAnchorElement; slug: string; movieId: string; title: string; path: string }

export function extractMovieCardLinkFromAnchor(node: Element, baseUrl = 'https://missav.local'): MovieCardLink | null {
  const href = attrOf(node, 'href');
  const pathname = safeHttpPath(href);
  if (!pathname || !isMoviePage(pathname)) return null;
  try {
    const resolved = new URL(href, baseUrl);
    if (resolved.origin !== new URL(baseUrl, 'https://missav.local').origin) return null;
    const slug = buildResumeKey(pathname);
    const movieId = normalizeMovieId(slug);
    if (!movieId) return null;
    const title = cleanTitle(textOf(node) || attrOf(node, 'title') || attrOf(queryOne(node, 'img'), 'alt')) || slug;
    return { anchor: node as HTMLAnchorElement, slug, movieId, title, path: resolved.pathname };
  } catch { return null; }
}

export function extractMovieCardLinks(root: ParentNode, baseUrl = 'https://missav.local'): MovieCardLink[] {
  const out: MovieCardLink[] = [];
  for (const node of queryAll(root, 'a[href]').slice(0, 2000)) {
    const link = extractMovieCardLinkFromAnchor(node as Element, baseUrl);
    if (link) out.push(link);
  }
  return out;
}

export const RESUME_MIN_TIME = 15;
export const RESUME_MAX_PROGRESS_RATIO = 0.95;
export const RESUME_DURATION_TOLERANCE_SEC = 60;
export const RESUME_DURATION_TOLERANCE_RATIO = 0.02;

export function resumeDurationTolerance(duration: number): number {
  return Math.max(RESUME_DURATION_TOLERANCE_SEC, duration * RESUME_DURATION_TOLERANCE_RATIO);
}

export function isResumeEligible(
  saved: Pick<ResumeEntry, 'time' | 'duration'> | null | undefined,
  duration: number,
): boolean {
  if (!saved) return false;
  if (!Number.isFinite(duration) || duration <= 0) return false;
  if (!Number.isFinite(saved.time) || saved.time < RESUME_MIN_TIME) return false;
  if (saved.time >= duration * RESUME_MAX_PROGRESS_RATIO) return false;
  if (!Number.isFinite(saved.duration) || saved.duration <= 0) return false;
  return Math.abs(saved.duration - duration) <= resumeDurationTolerance(duration);
}

export function findMainVideo(root: ParentNode = document): HTMLVideoElement | null {
  const direct = root.querySelector<HTMLVideoElement>('.plyr__video-wrapper > video.player:not(.preview)');
  if (direct) return direct;
  const plyrVideo = root.querySelector<HTMLVideoElement>('.plyr video.player:not(.preview)');
  if (plyrVideo) return plyrVideo;

  const candidates = Array.from(root.querySelectorAll<HTMLVideoElement>('video'))
    .filter((v) => !v.classList.contains('preview'));
  let best: HTMLVideoElement | null = null;
  let bestArea = 0;
  for (const video of candidates) {
    const rect = video.getBoundingClientRect();
    const width = rect.width || video.clientWidth || video.offsetWidth;
    const height = rect.height || video.clientHeight || video.offsetHeight;
    const area = width > 0 && height > 0 ? width * height : 0;
    if (area > bestArea) {
      best = video;
      bestArea = area;
    }
  }
  return best;
}

export function findPlayerContainer(video?: HTMLVideoElement | null): HTMLElement | null {
  const fromVideo = video?.closest<HTMLElement>('.plyr') ?? video?.closest<HTMLElement>('.relative.-mx-4');
  if (fromVideo) return fromVideo;
  return document.querySelector<HTMLElement>('.plyr')
    ?? document.querySelector<HTMLElement>('.relative.-mx-4');
}

export function findPlayerBlock(video?: HTMLVideoElement | null): HTMLElement | null {
  const fromVideo = video?.closest<HTMLElement>('.relative.-mx-4') ?? video?.closest<HTMLElement>('.plyr');
  if (fromVideo) return fromVideo;
  return document.querySelector<HTMLElement>('.relative.-mx-4')
    ?? document.querySelector<HTMLElement>('.plyr');
}

export function findControls(video?: HTMLVideoElement | null): HTMLElement | null {
  const scope = video?.closest('.plyr') ?? document;
  return scope.querySelector<HTMLElement>('.plyr__controls')
    ?? document.querySelector<HTMLElement>('.plyr__controls');
}

export function getFullscreenHost(video?: HTMLVideoElement | null): HTMLElement {
  return (document.fullscreenElement as HTMLElement | null)
    ?? findPlayerContainer(video)
    ?? document.body
    ?? document.documentElement;
}

export interface WatchMainVideoOptions {
  signal?: AbortSignal;
  /** Node observed for player mount/replacement. Defaults to document.documentElement. */
  target?: Node | null;
  /** Injectable lookup for tests/custom scope. */
  find?: () => HTMLVideoElement | null;
}

/**
 * Observe DOM mount/replacement of the main player. Re-invokes onChange only when the
 * main <video> element or its player container changes; onChange's previous binding is
 * expected to be disposed by the caller. Returns a cleanup that disconnects observation.
 */
export function watchMainVideo(
  onChange: (video: HTMLVideoElement | null) => void,
  options: WatchMainVideoOptions = {},
): () => void {
  const find = options.find ?? (() => findMainVideo());
  let stopped = false;
  let queued = false;
  let lastVideo: HTMLVideoElement | null | undefined;
  let lastContainer: Element | null = null;

  const evaluate = (): void => {
    if (stopped) return;
    const video = find();
    const container = video
      ? video.closest('.plyr') ?? video.closest('.relative.-mx-4')
      : null;
    if (lastVideo !== undefined && video === lastVideo && container === lastContainer) return;
    lastVideo = video;
    lastContainer = container;
    onChange(video);
  };

  evaluate();

  const observer = new MutationObserver(() => {
    if (stopped || queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      evaluate();
    });
  });

  const target = options.target ?? document.documentElement ?? document;
  observer.observe(target, { childList: true, subtree: true });

  const cleanup = (): void => {
    if (stopped) return;
    stopped = true;
    observer.disconnect();
    options.signal?.removeEventListener('abort', cleanup);
  };

  options.signal?.addEventListener('abort', cleanup, { once: true });
  if (options.signal?.aborted) cleanup();
  return cleanup;
}
