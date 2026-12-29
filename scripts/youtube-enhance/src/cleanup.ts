import type { YtEnhanceConfig } from './types';

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const TIME_PARAM_RE = /^\d+(?:\.\d+)?s?$/;
const LIST_PARAM_RE = /^[A-Za-z0-9_-]{2,128}$/;

export function isValidVideoId(id: string | null | undefined): id is string {
  return typeof id === 'string' && VIDEO_ID_RE.test(id);
}

/**
 * 将合法的同源 /shorts/<id> URL 转为 /watch?v=<id>，仅保留合法的 t、list 参数。
 * 非法 ID、跨源或非 http(s) 协议一律返回 null。
 */
export function buildWatchUrlFromShorts(
  href: string,
  expectedOrigin = 'https://www.youtube.com',
): string | null {
  let url: URL;
  let base: URL;
  try {
    base = new URL(expectedOrigin);
    url = new URL(href, base.origin);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.origin !== base.origin) return null;

  const match = /^\/shorts\/([^/]+)\/?$/.exec(url.pathname);
  if (!match) return null;
  const videoId = match[1];
  if (!isValidVideoId(videoId)) return null;

  const target = new URL('/watch', base.origin);
  target.searchParams.set('v', videoId);
  const t = url.searchParams.get('t');
  if (t && TIME_PARAM_RE.test(t)) target.searchParams.set('t', t);
  const list = url.searchParams.get('list');
  if (list && LIST_PARAM_RE.test(list)) target.searchParams.set('list', list);
  return target.toString();
}

export function getWatchVideoIdFromLocation(loc: { pathname: string; search: string }): string | null {
  if (loc.pathname !== '/watch') return null;
  const id = new URLSearchParams(loc.search).get('v');
  return isValidVideoId(id) ? id : null;
}

const BOOL_ATTRS: ReadonlyArray<[keyof YtEnhanceConfig, string]> = [
  ['hideShorts', 'data-yte-hide-shorts'],
  ['hideEndscreen', 'data-yte-hide-endscreen'],
  ['hideWatermark', 'data-yte-hide-watermark'],
  ['hideHomeNoise', 'data-yte-hide-home-noise'],
  ['disableHoverPreview', 'data-yte-disable-hover-preview'],
  ['hideSidebarRelated', 'data-yte-hide-sidebar-related'],
  ['hideComments', 'data-yte-hide-comments'],
];

const ALL_DATA_ATTRS = [
  ...BOOL_ATTRS.map(([, attr]) => attr),
  'data-yte-home-items-per-row',
];

export const CLEANUP_CSS = `
html[data-yte-hide-shorts] ytd-rich-shelf-renderer[is-shorts],
html[data-yte-hide-shorts] ytd-rich-section-renderer:has(ytd-rich-shelf-renderer[is-shorts]),
html[data-yte-hide-shorts] ytd-reel-shelf-renderer,
html[data-yte-hide-shorts] ytd-item-section-renderer:has(> #contents > ytd-reel-shelf-renderer),
html[data-yte-hide-shorts] ytd-guide-entry-renderer:has(a[href^="/shorts"]),
html[data-yte-hide-shorts] ytd-mini-guide-entry-renderer:has(a[href^="/shorts"]),
html[data-yte-hide-shorts] ytd-video-renderer:has(a[href^="/shorts/"]),
html[data-yte-hide-shorts] ytd-grid-video-renderer:has(a[href^="/shorts/"]),
html[data-yte-hide-shorts] ytd-rich-item-renderer:has(a[href^="/shorts/"]) {
  display: none !important;
}
html[data-yte-hide-endscreen] .ytp-ce-element,
html[data-yte-hide-endscreen] .ytp-endscreen-content,
html[data-yte-hide-endscreen] .ytp-endscreen-previous,
html[data-yte-hide-endscreen] .ytp-endscreen-next {
  display: none !important;
}
html[data-yte-hide-watermark] .ytp-watermark {
  display: none !important;
}
html[data-yte-hide-home-noise] ytd-browse[page-subtype="home"] ytd-banner-promo-renderer,
html[data-yte-hide-home-noise] ytd-browse[page-subtype="home"] ytd-brand-promo-renderer,
html[data-yte-hide-home-noise] ytd-browse[page-subtype="home"] ytd-statement-banner-renderer,
html[data-yte-hide-home-noise] ytd-browse[page-subtype="home"] ytd-display-ad-renderer,
html[data-yte-hide-home-noise] ytd-browse[page-subtype="home"] ytd-rich-section-renderer:has(ytd-horizontal-card-list-renderer) {
  display: none !important;
}
html[data-yte-home-items-per-row="3"] { --ytd-rich-grid-items-per-row: 3; }
html[data-yte-home-items-per-row="4"] { --ytd-rich-grid-items-per-row: 4; }
html[data-yte-home-items-per-row="5"] { --ytd-rich-grid-items-per-row: 5; }
html[data-yte-home-items-per-row="6"] { --ytd-rich-grid-items-per-row: 6; }
@media (max-width: 1280px) {
  html[data-yte-home-items-per-row]:not([data-yte-home-items-per-row="0"]) {
    --ytd-rich-grid-items-per-row: 3;
  }
}
@media (max-width: 900px) {
  html[data-yte-home-items-per-row]:not([data-yte-home-items-per-row="0"]) {
    --ytd-rich-grid-items-per-row: 2;
  }
}
html[data-yte-disable-hover-preview] ytd-video-preview,
html[data-yte-disable-hover-preview] #video-preview-container {
  display: none !important;
}
html[data-yte-hide-sidebar-related] ytd-watch-next-secondary-results-renderer,
html[data-yte-hide-sidebar-related] ytd-watch-next-secondary-results-renderer-collapsible {
  display: none !important;
}
html[data-yte-hide-comments] ytd-watch-flexy ytd-comments#comments,
html[data-yte-hide-comments] ytd-watch-flexy #comments {
  display: none !important;
}
`;

export function applyCleanupConfig(config: YtEnhanceConfig, root: HTMLElement = document.documentElement): void {
  for (const [key, attr] of BOOL_ATTRS) {
    if (config[key] === true) root.setAttribute(attr, '');
    else root.removeAttribute(attr);
  }
  if (config.homeItemsPerRow > 0) {
    root.setAttribute('data-yte-home-items-per-row', String(config.homeItemsPerRow));
  } else {
    root.removeAttribute('data-yte-home-items-per-row');
  }
}

export function clearCleanupAttributes(root: HTMLElement = document.documentElement): void {
  for (const attr of ALL_DATA_ATTRS) root.removeAttribute(attr);
}

export function installCleanupStyles(doc: Document = document): HTMLStyleElement {
  const existing = doc.getElementById('yt-enhance-cleanup-style');
  if (existing instanceof HTMLStyleElement) return existing;
  const style = doc.createElement('style');
  style.id = 'yt-enhance-cleanup-style';
  style.textContent = CLEANUP_CSS;
  (doc.head ?? doc.documentElement).appendChild(style);
  return style;
}

/** 同源安全跳转：校验 https:/http: 与 origin 一致后 location.replace。 */
export function redirectShortsIfNeeded(
  config: YtEnhanceConfig,
  win: Window = window,
): boolean {
  if (!config.redirectShortsToWatch) return false;
  if (!win.location.pathname.startsWith('/shorts/')) return false;
  const target = buildWatchUrlFromShorts(win.location.href, win.location.origin);
  if (!target) return false;
  const parsed = new URL(target);
  if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.origin !== win.location.origin) {
    return false;
  }
  win.location.replace(parsed.pathname + parsed.search);
  return true;
}

/** 单次触发型页面行为：展开简介、关闭自动连播。通过 signal 管理有界重试 timer。 */
export function runWatchDomActions(
  config: YtEnhanceConfig,
  signal: AbortSignal,
  doc: Document = document,
): void {
  if (typeof window === 'undefined' || window.location.pathname !== '/watch') return;

  const timers = new Set<ReturnType<typeof setTimeout>>();
  const schedule = (fn: () => void, delay: number) => {
    if (signal.aborted) return;
    const id = setTimeout(() => {
      timers.delete(id);
      if (!signal.aborted) fn();
    }, delay);
    timers.add(id);
  };
  signal.addEventListener('abort', () => {
    for (const id of timers) clearTimeout(id);
    timers.clear();
  }, { once: true });

  if (config.autoExpandDescription) {
    const tryExpand = (attempt: number) => {
      if (signal.aborted) return;
      const expander = doc.querySelector('ytd-watch-flexy #description-inline-expander, ytd-watch-flexy ytd-text-inline-expander');
      const btn = expander?.querySelector<HTMLElement>('tp-yt-paper-button#expand, button#expand');
      if (btn && btn.getAttribute('aria-expanded') !== 'true') {
        btn.click();
        return;
      }
      if (attempt < 4) schedule(() => tryExpand(attempt + 1), 600);
    };
    tryExpand(0);
  }

  if (config.disableAutoplay) {
    const tryDisableAutoplay = (attempt: number) => {
      if (signal.aborted) return;
      const toggle = doc.querySelector<HTMLElement>('#movie_player button.ytp-autonav-toggle-button[aria-checked="true"]');
      if (toggle) {
        toggle.click();
        return;
      }
      if (attempt < 4) schedule(() => tryDisableAutoplay(attempt + 1), 800);
    };
    tryDisableAutoplay(0);
  }
}
