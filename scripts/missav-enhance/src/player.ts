import type { MovieMeta, Settings } from './types';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { findPlayerBlock, findPlayerContainer, getFullscreenHost, isResumeEligible } from './site.ts';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { SAVE_INTERVAL_MS, WatchTimeAccumulator, deleteResumeEntry, getResumeEntry, recordDailyWatch, recordHistoryWatch, saveResumeEntry, saveSettings, sanitizeSettings } from './storage.ts';

const SPEED_MIN = 0.5;
const SPEED_MAX = 3;
const SPEED_STEP = 0.25;
const SPEED_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const USER_PAUSE_GUARD_MS = 800;
const BACKGROUND_RESUME_WINDOW_MS = 1000;
const OSD_DURATION_MS = 1600;

export function formatClock(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${ss}`;
  return `${m}:${ss}`;
}

export function formatSpeed(rate: number): string {
  const safe = Number.isFinite(rate) && rate > 0 ? rate : 1;
  const rounded = Math.round(safe * 100) / 100;
  return `${Number.isInteger(rounded) ? rounded.toFixed(1) : String(rounded)}x`;
}

export interface KeyboardEventLike {
  key?: string;
  isComposing?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  target?: EventTarget | null;
  composedPath?: () => EventTarget[];
}

interface NodeLike {
  tagName?: unknown;
  isContentEditable?: unknown;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => unknown;
}

function safeClosest(node: unknown, selector: string): unknown {
  if (!node || typeof node !== 'object') return null;
  const closest = (node as NodeLike).closest;
  if (typeof closest !== 'function') return null;
  try {
    return closest.call(node, selector);
  } catch {
    return null;
  }
}

export function isEditableNode(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const node = value as NodeLike;
  const tag = typeof node.tagName === 'string' ? node.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (node.isContentEditable === true) return true;
  if (typeof node.getAttribute === 'function') {
    try {
      const attr = node.getAttribute('contenteditable');
      if (attr !== null && attr.toLowerCase() !== 'false') return true;
    } catch {
      // Non-Element objects with partial interfaces.
    }
  }
  return Boolean(safeClosest(node, 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'));
}

function eventPath(event: KeyboardEventLike): readonly unknown[] {
  if (typeof event.composedPath === 'function') {
    try {
      const path = event.composedPath();
      if (Array.isArray(path) && path.length > 0) return path;
    } catch {
      // Fall back to target.
    }
  }
  return event.target ? [event.target] : [];
}

function rootContains(root: unknown, node: unknown): boolean {
  if (!root || !node || typeof root !== 'object') return false;
  if (root === node) return true;
  const contains = (root as { contains?: unknown }).contains;
  if (typeof contains !== 'function') return false;
  try {
    return Boolean(contains.call(root, node));
  } catch {
    return false;
  }
}

export function shouldIgnoreKeyEvent(event: KeyboardEventLike, ownDialogRoot?: unknown): boolean {
  if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return true;
  const path = eventPath(event);
  for (const node of path) {
    if (rootContains(ownDialogRoot, node) || isEditableNode(node)) return true;
  }
  return false;
}

function pathHasSpaceInteractiveTarget(path: readonly unknown[]): boolean {
  for (const node of path) {
    if (!node || typeof node !== 'object') continue;
    const tag = String((node as NodeLike).tagName ?? '').toUpperCase();
    if (tag === 'BUTTON' || tag === 'SUMMARY') return true;
  }
  return false;
}

function findAnchorInPath(path: readonly EventTarget[]): HTMLAnchorElement | null {
  for (const item of path) {
    if (!item || typeof item !== 'object') continue;
    if (String((item as NodeLike).tagName ?? '').toUpperCase() === 'A') {
      return item as HTMLAnchorElement;
    }
  }
  return null;
}

function pathMatches(path: readonly unknown[], selector: string): boolean {
  return path.some((node) => Boolean(safeClosest(node, selector)));
}

export function shouldBlockPlayerLink(
  rawHref: string,
  baseUrl: string,
  currentOrigin: string,
  targetAttr = '',
): boolean {
  let url: URL;
  try {
    url = new URL(rawHref, baseUrl);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;
  if (targetAttr.trim().toLowerCase() === '_blank' && url.origin !== currentOrigin) return true;
  return false;
}

export interface PlayerHooks {
  onVideoChange?: (video: HTMLVideoElement | null) => void;
  onRateChange?: (rate: number) => void;
  onTheaterChange?: (applied: boolean) => void;
}

function isVideoActive(video: HTMLVideoElement | null): boolean {
  return Boolean(video && !video.paused && !video.ended && video.readyState >= 3 && !video.seeking);
}

export class PlayerController {
  private readonly meta: MovieMeta;
  private settings: Settings;
  private readonly hooks: PlayerHooks;
  private readonly abort = new AbortController();
  private videoAbort: AbortController | null = null;
  private readonly accumulator = new WatchTimeAccumulator();
  private tickTimer: number | null = null;
  private osdEl: HTMLDivElement | null = null;
  private osdTimer: number | null = null;
  private modalRoot: Element | null = null;

  private video: HTMLVideoElement | null = null;
  private theaterEnabled = false;
  private lastUserPauseAt = 0;
  private backgroundSince = 0;
  private wasPlayingBeforeBackground = false;

  private pendingWatchSec = 0;
  private lastPersistAt = Date.now();
  private pendingResume: ReturnType<typeof getResumeEntry>;
  private resumeApplied = false;
  private userSeeked = false;
  private programmaticSeekTarget: number | null = null;
  private disposed = false;

  constructor(meta: MovieMeta, settings: Settings, hooks: PlayerHooks = {}) {
    this.meta = meta;
    this.settings = sanitizeSettings(settings);
    this.hooks = hooks;
    this.pendingResume = getResumeEntry(meta.resumeKey);
    this.bindGlobalListeners();
  }

  getVideo(): HTMLVideoElement | null {
    return this.video;
  }

  getSettings(): Settings {
    return { ...this.settings };
  }

  setModalRoot(root: Element | null): void {
    this.modalRoot = root;
  }

  updateSettings(next: Partial<Settings>): Settings {
    this.settings = saveSettings(sanitizeSettings({ ...this.settings, ...next }));
    this.tryApplyResume();
    return this.getSettings();
  }

  bindVideo(video: HTMLVideoElement | null): void {
    if (this.disposed) return;
    if (video === this.video) {
      this.hooks.onVideoChange?.(video);
      return;
    }

    if (this.video) {
      this.samplePlayback(false);
      this.persistPlayback();
    }
    this.stopTicker();
    this.videoAbort?.abort();
    this.videoAbort = null;
    this.accumulator.reset();
    this.video = video;
    this.pendingWatchSec = 0;
    this.lastPersistAt = Date.now();
    this.pendingResume = getResumeEntry(this.meta.resumeKey);
    this.resumeApplied = false;
    this.userSeeked = false;
    this.programmaticSeekTarget = null;
    this.lastUserPauseAt = 0;
    this.backgroundSince = 0;
    this.wasPlayingBeforeBackground = false;

    if (!video) {
      this.hooks.onVideoChange?.(null);
      return;
    }

    const controller = new AbortController();
    this.videoAbort = controller;
    const signal = controller.signal;

    video.addEventListener('loadedmetadata', () => {
      this.tryApplyResume();
      this.samplePlayback(false);
    }, { signal });
    video.addEventListener('durationchange', () => {
      this.tryApplyResume();
    }, { signal });
    video.addEventListener('timeupdate', () => {
      this.samplePlayback(true);
    }, { signal });
    video.addEventListener('play', () => {
      this.samplePlayback(false);
      this.startTicker();
    }, { signal });
    video.addEventListener('playing', () => {
      this.samplePlayback(false);
      this.startTicker();
    }, { signal });
    video.addEventListener('pause', () => {
      this.tryBackgroundResume();
      this.samplePlayback(false);
      this.persistPlayback();
      if (video.paused) this.stopTicker();
      else this.startTicker();
    }, { signal });
    video.addEventListener('ended', () => {
      this.samplePlayback(false);
      this.persistPlayback(true);
      this.stopTicker();
    }, { signal });
    video.addEventListener('seeking', () => {
      if (this.isProgrammaticSeek(video)) return;
      this.programmaticSeekTarget = null;
      this.markUserSeek();
      this.samplePlayback(false);
    }, { signal });
    video.addEventListener('seeked', () => {
      if (this.isProgrammaticSeek(video)) {
        this.programmaticSeekTarget = null;
      } else {
        this.programmaticSeekTarget = null;
        this.markUserSeek();
      }
      this.samplePlayback(false);
    }, { signal });
    video.addEventListener('waiting', () => {
      this.samplePlayback(false);
    }, { signal });
    video.addEventListener('ratechange', () => {
      this.hooks.onRateChange?.(video.playbackRate);
    }, { signal });

    this.hooks.onRateChange?.(video.playbackRate);
    this.hooks.onVideoChange?.(video);
    this.tryApplyResume();
    if (!video.paused && !video.ended) this.startTicker();
  }

  seekBy(deltaSeconds: number): boolean {
    const video = this.video;
    if (!video || !Number.isFinite(deltaSeconds) || deltaSeconds === 0) return false;
    this.markUserSeek();
    this.resumeApplied = true;
    let target = (Number.isFinite(video.currentTime) ? video.currentTime : 0) + deltaSeconds;
    target = Math.max(0, target);
    if (Number.isFinite(video.duration) && video.duration > 0) {
      target = Math.min(target, video.duration);
    }
    try {
      video.currentTime = target;
    } catch {
      return false;
    }
    this.showOsd(deltaSeconds > 0 ? `+${Math.round(deltaSeconds)}s` : `-${Math.round(Math.abs(deltaSeconds))}s`);
    return true;
  }

  restart(): boolean {
    const video = this.video;
    if (!video) return false;
    this.markUserSeek();
    this.resumeApplied = true;
    this.programmaticSeekTarget = null;
    try {
      video.currentTime = 0;
      void video.play().catch(() => undefined);
      this.showOsd('从头播放');
      this.persistPlayback();
      return true;
    } catch {
      return false;
    }
  }

  setPlaybackRate(rate: number, showOsd = true): boolean {
    const video = this.video;
    if (!video || !Number.isFinite(rate)) return false;
    const clamped = Math.min(SPEED_MAX, Math.max(SPEED_MIN, Math.round(rate * 100) / 100));
    video.playbackRate = clamped;
    this.hooks.onRateChange?.(video.playbackRate);
    if (showOsd) this.showOsd(formatSpeed(video.playbackRate));
    return true;
  }

  cycleSpeed(): boolean {
    const video = this.video;
    if (!video) return false;
    const current = video.playbackRate;
    const next = SPEED_PRESETS.find((rate) => rate > current + 0.001) ?? SPEED_PRESETS[0];
    return this.setPlaybackRate(next, true);
  }

  toggleMute(): boolean {
    if (!this.video) return false;
    this.video.muted = !this.video.muted;
    this.showOsd(this.video.muted ? '静音' : '取消静音');
    return true;
  }

  toggleTheater(): boolean {
    this.theaterEnabled = !this.theaterEnabled;
    const applied = this.applyTheaterClass();
    this.showOsd(applied || this.theaterEnabled ? `影院模式：${this.theaterEnabled ? '开' : '关'}` : '影院模式：关');
    return applied;
  }

  toggleFullscreen(): boolean {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
      return true;
    }
    const target = findPlayerContainer(this.video) ?? this.video;
    if (target && typeof target.requestFullscreen === 'function') {
      void target.requestFullscreen().catch(() => undefined);
      return true;
    }
    return false;
  }

  togglePlayback(): boolean {
    const video = this.video;
    if (!video) return false;
    if (video.paused || video.ended) {
      this.backgroundSince = 0;
      this.wasPlayingBeforeBackground = false;
      void video.play().catch(() => undefined);
    } else {
      this.lastUserPauseAt = Date.now();
      video.pause();
    }
    return true;
  }

  showOsd(message: string): void {
    if (this.disposed || !message) return;
    const host = getFullscreenHost(this.video);
    if (!host) return;
    if (!this.osdEl) {
      this.osdEl = document.createElement('div');
      this.osdEl.className = 'mve-osd';
      this.osdEl.setAttribute('role', 'status');
      this.osdEl.setAttribute('aria-live', 'polite');
    }
    if (this.osdEl.parentNode !== host) host.appendChild(this.osdEl);
    this.osdEl.textContent = message;
    this.osdEl.classList.add('is-visible');
    if (this.osdTimer !== null) window.clearTimeout(this.osdTimer);
    this.osdTimer = window.setTimeout(() => {
      this.osdTimer = null;
      this.osdEl?.classList.remove('is-visible');
    }, OSD_DURATION_MS);
  }

  dispose(): void {
    if (this.disposed) return;
    this.samplePlayback(false);
    this.persistPlayback(Boolean(this.video?.ended));
    this.disposed = true;
    this.stopTicker();
    this.abort.abort();
    this.videoAbort?.abort();
    this.videoAbort = null;
    if (this.osdTimer !== null) {
      window.clearTimeout(this.osdTimer);
      this.osdTimer = null;
    }
    this.osdEl?.remove();
    this.osdEl = null;
    document.documentElement.classList.remove('mve-theater-mode');
  }

  private bindGlobalListeners(): void {
    const signal = this.abort.signal;
    document.addEventListener('keydown', (e) => this.onKeyDown(e), { capture: true, signal });
    document.addEventListener('click', (e) => this.onDocumentClick(e), { capture: true, signal });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.noteBackground();
        this.samplePlayback(false);
        this.persistPlayback();
      }
    }, { capture: true, signal });
    window.addEventListener('blur', () => this.noteBackground(), { capture: true, signal });
    document.addEventListener('fullscreenchange', () => {
      this.applyTheaterClass();
      if (this.osdEl && this.osdEl.classList.contains('is-visible')) {
        const host = getFullscreenHost(this.video);
        if (host && this.osdEl.parentNode !== host) host.appendChild(this.osdEl);
      }
    }, { signal });
    window.addEventListener('pagehide', (e) => {
      if (!e.persisted || this.disposed) return;
      this.samplePlayback(false);
      this.persistPlayback();
      this.accumulator.reset();
      this.stopTicker();
    }, { signal });
    window.addEventListener('pageshow', (e) => {
      if (!e.persisted || this.disposed) return;
      this.accumulator.reset();
      if (this.video && !this.video.paused && !this.video.ended) this.startTicker();
    }, { signal });
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (this.disposed || this.modalRoot) return;
    if (shouldIgnoreKeyEvent(e, this.modalRoot)) return;
    const key = e.key;
    const lower = key.toLowerCase();
    if (key === ' ' && pathHasSpaceInteractiveTarget(eventPath(e))) return;

    let handled = false;
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const direction = key === 'ArrowLeft' ? -1 : 1;
      const step = e.shiftKey ? this.settings.seekLargeStep : this.settings.seekStep;
      handled = this.seekBy(direction * step);
    } else if (lower === 'j' || lower === 'l') {
      handled = this.seekBy(lower === 'j' ? -this.settings.seekStep : this.settings.seekStep);
    } else if (key === '[') {
      handled = this.video ? this.setPlaybackRate(this.video.playbackRate - SPEED_STEP) : false;
    } else if (key === ']') {
      handled = this.video ? this.setPlaybackRate(this.video.playbackRate + SPEED_STEP) : false;
    } else if (key === '\\') {
      handled = this.setPlaybackRate(1);
    } else if (lower === 'm') {
      handled = this.toggleMute();
    } else if (lower === 'f') {
      handled = this.toggleFullscreen();
    } else if (lower === 't') {
      handled = this.toggleTheater();
    } else if (key === ' ' || lower === 'k') {
      if (e.repeat) {
        if (this.video) {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }
      handled = this.togglePlayback();
    }

    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  private onDocumentClick(e: MouseEvent): void {
    if (this.disposed) return;
    const path = typeof e.composedPath === 'function' ? e.composedPath() : (e.target ? [e.target] : []);

    if (pathMatches(path, '.plyr__controls, .plyr__video-wrapper')) {
      this.lastUserPauseAt = Date.now();
    }

    if (!this.settings.preventAccidentalClick) return;
    const anchor = findAnchorInPath(path);
    if (!anchor) return;
    const inPlayerArea = Boolean(safeClosest(anchor, '.plyr, .relative.-mx-4'))
      || Boolean(findPlayerBlock(this.video)?.contains(anchor));
    if (!inPlayerArea) return;

    const href = typeof anchor.getAttribute === 'function' ? anchor.getAttribute('href') ?? '' : '';
    const target = typeof anchor.getAttribute === 'function' ? anchor.getAttribute('target') ?? '' : '';
    if (shouldBlockPlayerLink(href, window.location.href, window.location.origin, target)) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  private noteBackground(): void {
    if (!this.video || this.disposed) return;
    this.backgroundSince = Date.now();
    this.wasPlayingBeforeBackground = !this.video.paused && !this.video.ended;
  }

  private tryBackgroundResume(): boolean {
    const video = this.video;
    if (!video || !this.settings.keepPlayingInBackground || video.ended) return false;
    const now = Date.now();
    if (now - this.lastUserPauseAt <= USER_PAUSE_GUARD_MS) return false;
    if (this.backgroundSince <= 0 || now - this.backgroundSince > BACKGROUND_RESUME_WINDOW_MS) return false;
    if (!this.wasPlayingBeforeBackground) return false;
    this.backgroundSince = 0;
    this.wasPlayingBeforeBackground = false;
    void video.play().catch(() => undefined);
    return true;
  }

  private isProgrammaticSeek(video: HTMLVideoElement): boolean {
    return this.programmaticSeekTarget !== null
      && Math.abs(video.currentTime - this.programmaticSeekTarget) < 1;
  }

  private markUserSeek(): void {
    this.userSeeked = true;
    this.pendingResume = null;
  }

  private tryApplyResume(): void {
    const video = this.video;
    const saved = this.pendingResume;
    if (this.disposed || !video || !this.settings.autoResume || this.resumeApplied || this.userSeeked || !saved) return;
    const duration = video.duration;
    if (video.readyState < 1 || !Number.isFinite(duration) || duration <= 0) return;
    if (!isResumeEligible(saved, duration)) return;

    this.resumeApplied = true;
    this.programmaticSeekTarget = saved.time;
    try {
      video.currentTime = saved.time;
      this.showOsd(`已从 ${formatClock(saved.time)} 续播`);
    } catch {
      this.programmaticSeekTarget = null;
    }
  }

  private samplePlayback(checkInterval: boolean): void {
    const added = this.accumulator.sample(isVideoActive(this.video), Date.now());
    if (added > 0) this.pendingWatchSec += added;
    if (checkInterval && isVideoActive(this.video) && Date.now() - this.lastPersistAt >= SAVE_INTERVAL_MS) {
      this.persistPlayback();
    }
  }

  private persistPlayback(completedOverride = false): void {
    const now = Date.now();
    const video = this.video;
    const added = this.pendingWatchSec;
    this.pendingWatchSec = 0;

    const duration = video && Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const time = video && Number.isFinite(video.currentTime) && video.currentTime > 0 ? video.currentTime : 0;
    const completed = completedOverride || Boolean(video?.ended);

    if (added > 0) recordDailyWatch(added, new Date(now));
    if (added > 0 || completed) {
      recordHistoryWatch({
        movieId: this.meta.movieId,
        slug: this.meta.slug,
        title: this.meta.title,
        addedSec: added,
        completed,
        actresses: this.meta.actresses,
        tags: this.meta.tags,
        maker: this.meta.maker,
      }, now);
    }

    if (completed) {
      deleteResumeEntry(this.meta.resumeKey);
    } else if (video && duration > 0) {
      saveResumeEntry(this.meta.resumeKey, {
        movieId: this.meta.movieId,
        slug: this.meta.slug,
        title: this.meta.title,
        time,
        duration,
        updatedAt: now,
      });
    }
    this.lastPersistAt = now;
  }

  private startTicker(): void {
    if (this.tickTimer !== null || this.disposed) return;
    this.tickTimer = window.setInterval(() => this.samplePlayback(true), 1000);
  }

  private stopTicker(): void {
    if (this.tickTimer === null) return;
    window.clearInterval(this.tickTimer);
    this.tickTimer = null;
  }

  private applyTheaterClass(): boolean {
    const applied = this.theaterEnabled && !document.fullscreenElement;
    document.documentElement.classList.toggle('mve-theater-mode', applied);
    this.hooks.onTheaterChange?.(applied);
    return applied;
  }
}
