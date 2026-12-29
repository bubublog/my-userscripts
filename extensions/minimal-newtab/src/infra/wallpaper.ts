import {
  BING_ARCHIVE_ENDPOINTS,
  BING_ORIGINS,
  MAX_WALLPAPER_BYTES,
  WALLPAPER_TIMEOUT_MS,
  extractBingImageInfo,
  getLocalDateKey,
  needsWallpaperRefresh,
  normalizeWallpaperMime,
  readLimitedBody,
  sniffImageMime,
  WallpaperError,
} from '../core/bing.ts';
import type { BingImageInfo } from '../core/bing.ts';
import { readWallpaperCache, writeWallpaperCache } from './wallpaper-cache.ts';
import type { WallpaperCacheRecord } from './wallpaper-cache.ts';

export const WALLPAPER_LOCK_NAME = 'minimal-newtab-bing-wallpaper-v1';
const MAX_ARCHIVE_JSON_BYTES = 512 * 1024;

export interface WallpaperView {
  active: boolean;
  copyright: string;
  loading: boolean;
  source: 'gradient' | 'cache' | 'network';
  message: string;
}

export interface WallpaperControllerOptions {
  img: HTMLImageElement;
  onUpdate?: (view: WallpaperView) => void;
}

export interface WallpaperController {
  init(enabled: boolean): void;
  applyEnabled(enabled: boolean): Promise<void>;
  refreshManually(): Promise<{ ok: boolean; message: string }>;
  getView(): WallpaperView;
  dispose(): void;
}

function createAbortTimer(timeoutMs: number): { signal: AbortSignal; clear: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
}

function describeError(error: unknown): string {
  if (error instanceof WallpaperError) {
    switch (error.code) {
      case 'TOO_LARGE':
        return '图片超过 8 MiB 上限';
      case 'HTTP_ERROR':
        return error.message;
      case 'INVALID_MIME':
        return '图片格式不受支持（仅支持 JPEG / PNG / WebP）';
      case 'DECODE_FAILED':
        return '图片解码失败';
      case 'INVALID_URL':
        return '壁纸地址校验未通过';
      default:
        return error.message;
    }
  }
  if (error instanceof DOMException && error.name === 'AbortError') return '请求超时（8 秒）';
  if (error instanceof Error && error.name === 'AbortError') return '请求超时（8 秒）';
  if (error instanceof TypeError) return '网络不可用或离线';
  return '网络请求失败';
}

async function fetchArchiveJson(endpoint: string): Promise<unknown> {
  const timer = createAbortTimer(WALLPAPER_TIMEOUT_MS);
  try {
    const response = await fetch(endpoint, {
      signal: timer.signal,
      credentials: 'omit',
      cache: 'no-store',
    });
    if (!response.ok) throw new WallpaperError('HTTP_ERROR', `接口返回 HTTP ${response.status}`);
    const bytes = await readLimitedBody(response, MAX_ARCHIVE_JSON_BYTES);
    const text = new TextDecoder('utf-8').decode(bytes);
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new WallpaperError('DECODE_FAILED', '每日一图元数据解析失败');
    }
  } finally {
    timer.clear();
  }
}

async function downloadWallpaperBlob(imageInfo: BingImageInfo): Promise<Blob> {
  const timer = createAbortTimer(WALLPAPER_TIMEOUT_MS);
  try {
    const response = await fetch(imageInfo.imageUrl, {
      signal: timer.signal,
      credentials: 'omit',
      cache: 'no-store',
    });
    if (!response.ok) throw new WallpaperError('HTTP_ERROR', `壁纸下载返回 HTTP ${response.status}`);
    const headerMime = normalizeWallpaperMime(response.headers.get('content-type'));
    if (headerMime === null) {
      throw new WallpaperError('INVALID_MIME', '响应 Content-Type 不是 JPEG / PNG / WebP');
    }
    const bytes = await readLimitedBody(response, MAX_WALLPAPER_BYTES);
    if (bytes.byteLength === 0) throw new WallpaperError('DECODE_FAILED', '壁纸内容为空');
    const sniffed = sniffImageMime(bytes);
    if (sniffed === null) {
      throw new WallpaperError('INVALID_MIME', '壁纸文件头不是 JPEG / PNG / WebP');
    }
    const blob = new Blob([bytes as BlobPart], { type: sniffed });
    const decoded = await verifyDecodable(blob);
    if (!decoded) throw new WallpaperError('DECODE_FAILED', '壁纸图片无法解码');
    return blob;
  } finally {
    timer.clear();
  }
}

async function verifyDecodable(blob: Blob): Promise<boolean> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      bitmap.close();
      return true;
    } catch {
      return false;
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    const ok = await new Promise<boolean>((resolve) => {
      image.onload = () => resolve(true);
      image.onerror = () => resolve(false);
      image.src = url;
    });
    return ok;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function fetchBingDailyWallpaper(): Promise<{ info: BingImageInfo; blob: Blob }> {
  let lastError: unknown = null;
  for (let index = 0; index < BING_ARCHIVE_ENDPOINTS.length; index += 1) {
    const endpoint = BING_ARCHIVE_ENDPOINTS[index]!;
    try {
      const archive = await fetchArchiveJson(endpoint);
      const info = extractBingImageInfo(archive, BING_ORIGINS[index] ?? BING_ORIGINS[0]);
      if (!info) throw new WallpaperError('INVALID_URL', '每日一图元数据中的图片地址校验未通过');
      const blob = await downloadWallpaperBlob(info);
      return { info, blob };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError ?? new WallpaperError('NETWORK', 'Bing 每日一图请求失败');
}

function preloadImage(url: string, signal?: AbortSignal, timeoutMs = 8000): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const probe = new Image();
    probe.decoding = 'async';
    let settled = false;
    const cleanup = (ok: boolean, clearSrc: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      probe.onload = null;
      probe.onerror = null;
      if (clearSrc) probe.src = '';
      resolve(ok);
    };
    const onAbort = (): void => cleanup(false, true);
    const timer = setTimeout(() => cleanup(false, true), timeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });
    probe.onload = () => cleanup(true, false);
    probe.onerror = () => cleanup(false, false);
    probe.src = url;
  });
}

export function createWallpaperController(options: WallpaperControllerOptions): WallpaperController {
  let enabled = true;
  let disposed = false;
  let loading = false;
  const disposeController = new AbortController();
  let objectUrl: string | null = null;
  let displayedImageId: string | null = null;
  let displayedCopyright = '';
  let view: WallpaperView = {
    active: false,
    copyright: '',
    loading: false,
    source: 'gradient',
    message: '',
  };

  const emit = (patch: Partial<WallpaperView>): void => {
    view = { ...view, ...patch };
    options.onUpdate?.({ ...view });
  };

  const revokeCurrent = (): void => {
    if (objectUrl !== null) {
      URL.revokeObjectURL(objectUrl);
      objectUrl = null;
    }
    displayedImageId = null;
    displayedCopyright = '';
  };

  /** Preload blob into a fresh object URL, then swap it onto the page and revoke the old URL. */
  const displayBlob = async (
    blob: Blob,
    meta: { imageId: string; copyright: string },
    source: 'cache' | 'network',
    message: string,
  ): Promise<boolean> => {
    if (disposed) return false;
    const nextUrl = URL.createObjectURL(blob);
    const ok = await preloadImage(nextUrl, disposeController.signal);
    if (!ok || disposed) {
      URL.revokeObjectURL(nextUrl);
      if (!ok) emit({ message: '壁纸图片加载失败，已保留当前背景' });
      return false;
    }
    const previousUrl = objectUrl;
    objectUrl = nextUrl;
    displayedImageId = meta.imageId;
    displayedCopyright = meta.copyright;
    options.img.src = nextUrl;
    options.img.classList.add('is-visible');
    if (previousUrl !== null) URL.revokeObjectURL(previousUrl);
    emit({
      active: true,
      copyright: meta.copyright,
      loading: false,
      source,
      message,
    });
    return true;
  };

  const clearToGradient = (message: string): void => {
    options.img.classList.remove('is-visible');
    revokeCurrent();
    emit({ active: false, copyright: '', loading: false, source: 'gradient', message });
  };

  const displayRecord = async (record: WallpaperCacheRecord, message: string): Promise<boolean> => {
    return displayBlob(
      record.blob,
      { imageId: record.imageId, copyright: record.copyright },
      'cache',
      message,
    );
  };

  const refreshLocked = async (force: boolean): Promise<{ ok: boolean; message: string }> => {
    if (!enabled) {
      return { ok: false, message: '已关闭 Bing 每日一图，当前使用纯渐变背景' };
    }
    let cached: WallpaperCacheRecord | null = null;
    try {
      cached = await readWallpaperCache();
    } catch {
      cached = null;
    }
    if (!enabled) return { ok: false, message: '已关闭 Bing 每日一图，当前使用纯渐变背景' };

    if (!force && cached && !needsWallpaperRefresh(cached, new Date())) {
      if (displayedImageId !== cached.imageId || objectUrl === null) {
        const shown = await displayRecord(cached, '已使用今日壁纸缓存');
        if (shown) return { ok: true, message: '已使用今日 Bing 壁纸缓存' };
      }
      emit({ loading: false });
      return { ok: true, message: '今日 Bing 壁纸已是最新' };
    }

    if (disposed) return { ok: false, message: '页面已关闭' };
    loading = true;
    emit({ loading: true, message: '正在获取 Bing 每日一图…' });
    try {
      const { info, blob } = await fetchBingDailyWallpaper();
      if (disposed) return { ok: false, message: '页面已关闭' };
      const record: WallpaperCacheRecord = {
        blob,
        localDate: getLocalDateKey(new Date()),
        imageId: info.imageId,
        copyright: info.copyright,
      };
      try {
        await writeWallpaperCache(record);
      } catch {
        // Cache write failure should not block displaying the fresh wallpaper.
      }
      const shown = await displayBlob(
        blob,
        { imageId: info.imageId, copyright: info.copyright },
        'network',
        '已更新为今日 Bing 每日一图',
      );
      loading = false;
      if (shown) return { ok: true, message: '已更新为今日 Bing 每日一图' };
      return { ok: false, message: '壁纸显示失败，已保留当前背景' };
    } catch (error) {
      loading = false;
      const suffix = view.active ? '已保留旧壁纸' : '已使用纯渐变兜底';
      const message = `壁纸更新失败：${describeError(error)}，${suffix}`;
      emit({ loading: false, message });
      return { ok: false, message };
    }
  };

  const runWithLock = async <T>(task: () => Promise<T>): Promise<T> => {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    if (locks && typeof locks.request === 'function') {
      return locks.request(WALLPAPER_LOCK_NAME, task);
    }
    return task();
  };

  const bootstrapCacheThenRefresh = async (): Promise<void> => {
    let cached: WallpaperCacheRecord | null = null;
    try {
      cached = await readWallpaperCache();
    } catch {
      cached = null;
    }
    if (disposed || !enabled) return;
    if (cached) {
      await displayRecord(cached, needsWallpaperRefresh(cached, new Date()) ? '已显示缓存壁纸，正在检查更新…' : '已使用今日壁纸缓存');
    } else {
      emit({ message: '正在准备 Bing 每日一图…' });
    }
    if (disposed || !enabled) return;
    try {
      const outcome = await runWithLock(() => refreshLocked(false));
      if (!outcome.ok && !view.active) emit({ message: outcome.message });
    } catch {
      if (!view.active) emit({ message: '壁纸更新失败，已使用纯渐变兜底' });
    }
  };

  return {
    init(initialEnabled: boolean): void {
      enabled = initialEnabled;
      if (!enabled) {
        clearToGradient('已关闭 Bing 每日一图，使用纯渐变背景');
        return;
      }
      // Never block first paint: CSS gradient already fills the viewport, cache read + network run async.
      void bootstrapCacheThenRefresh();
    },

    async applyEnabled(nextEnabled: boolean): Promise<void> {
      if (nextEnabled === enabled) return;
      enabled = nextEnabled;
      if (!enabled) {
        clearToGradient('已关闭 Bing 每日一图，使用纯渐变背景');
        return;
      }
      emit({ message: '正在读取今日壁纸缓存…' });
      try {
        const cached = await readWallpaperCache();
        if (cached && enabled && !disposed) {
          await displayRecord(cached, '已使用今日壁纸缓存');
        }
      } catch {
        // ignore cache errors and continue with network attempt
      }
      if (!enabled || disposed) return;
      try {
        await runWithLock(() => refreshLocked(false));
      } catch {
        // keep gradient or cached image
      }
    },

    async refreshManually(): Promise<{ ok: boolean; message: string }> {
      if (!enabled) return { ok: false, message: '已关闭 Bing 每日一图，请先开启后再刷新' };
      try {
        return await runWithLock(() => refreshLocked(true));
      } catch (error) {
        return { ok: false, message: `壁纸刷新失败：${describeError(error)}` };
      }
    },

    getView(): WallpaperView {
      return { ...view };
    },

    dispose(): void {
      disposed = true;
      disposeController.abort();
      options.img.classList.remove('is-visible');
      revokeCurrent();
    },
  };
}
