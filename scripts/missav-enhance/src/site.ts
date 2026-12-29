import type { MovieMeta, ResumeEntry } from './types';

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

export function extractMovieMeta(doc: Document, pathname: string): MovieMeta | null {
  const info = parseMoviePath(pathname);
  if (!info.isMovie) return null;
  const domCode = extractCodeFromDom(doc);
  const rawId = domCode || info.slug;
  const movieId = normalizeMovieId(rawId) || normalizeMovieId(info.slug);
  if (!movieId) return null;
  const h1 = doc.querySelector('h1')?.textContent ?? '';
  const title = cleanTitle(h1) || cleanTitle(doc.title || '');
  return {
    movieId,
    rawId,
    slug: info.slug,
    resumeKey: info.resumeKey,
    title,
  };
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
