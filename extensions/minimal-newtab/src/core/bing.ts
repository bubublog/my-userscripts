export const BING_ORIGINS = ['https://www.bing.com', 'https://cn.bing.com'] as const;
export const BING_ARCHIVE_ENDPOINTS = [
  'https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=1&mkt=zh-CN',
  'https://cn.bing.com/HPImageArchive.aspx?format=js&idx=0&n=1&mkt=zh-CN',
] as const;

export const WALLPAPER_TIMEOUT_MS = 8000;
export const MAX_WALLPAPER_BYTES = 8 * 1024 * 1024;
export const ALLOWED_WALLPAPER_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type WallpaperMime = (typeof ALLOWED_WALLPAPER_MIMES)[number];

export class WallpaperError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'WallpaperError';
    this.code = code;
  }
}

export interface BingImageInfo {
  imageUrl: string;
  imageId: string;
  copyright: string;
}

export type WallpaperCacheMeta = {
  localDate?: string;
  imageId?: string;
  copyright?: string;
};

export function isAllowedBingHost(hostname: string): boolean {
  return hostname === 'www.bing.com' || hostname === 'cn.bing.com';
}

/**
 * Strictly validate a Bing wallpaper image URL: absolute https, host exactly
 * www.bing.com or cn.bing.com, default port, no userinfo, and /th path.
 * Relative paths are resolved against a Bing origin.
 */
export function validateBingImageUrl(raw: unknown, baseOrigin: string = BING_ORIGINS[0]): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed.length > 2048) return null;
  if (/[\u0000-\u0020\u007f]/.test(trimmed)) return null;

  let base: URL;
  try {
    base = new URL(baseOrigin);
  } catch {
    return null;
  }
  if (base.protocol !== 'https:' || !isAllowedBingHost(base.hostname) || base.port !== '') return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed, base);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (!isAllowedBingHost(parsed.hostname)) return null;
  if (parsed.port !== '') return null;
  if (parsed.username !== '' || parsed.password !== '') return null;
  if (!(parsed.pathname === '/th' || parsed.pathname.startsWith('/th/'))) return null;
  return parsed.href;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function extractBingImageInfo(
  archiveJson: unknown,
  baseOrigin: string = BING_ORIGINS[0],
): BingImageInfo | null {
  if (!isRecord(archiveJson)) return null;
  const images = archiveJson.images;
  if (!Array.isArray(images) || images.length === 0) return null;
  const first = images[0];
  if (!isRecord(first)) return null;

  let candidate = typeof first.url === 'string' ? first.url : '';
  if (candidate.trim() === '' && typeof first.urlbase === 'string' && first.urlbase.trim() !== '') {
    candidate = `${first.urlbase.trim()}_1920x1080.jpg`;
  }
  const imageUrl = validateBingImageUrl(candidate, baseOrigin);
  if (imageUrl === null) return null;

  let imageId = '';
  try {
    const parsed = new URL(imageUrl);
    imageId = parsed.searchParams.get('id') ?? '';
  } catch {
    imageId = '';
  }
  if (imageId === '' && typeof first.urlbase === 'string') imageId = first.urlbase.trim();
  if (imageId === '' && typeof first.hsh === 'string') imageId = first.hsh.trim();
  if (imageId === '') imageId = 'bing-daily';
  imageId = imageId.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 120);

  let copyright = '';
  if (typeof first.copyright === 'string') {
    copyright = first.copyright.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200);
  }

  return { imageUrl, imageId, copyright };
}

/** Local calendar date YYYY-MM-DD (never UTC). */
export function getLocalDateKey(now: Date = new Date()): string {
  if (Number.isNaN(now.getTime())) return '';
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

const LOCAL_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function needsWallpaperRefresh(cached: WallpaperCacheMeta | null | undefined, now: Date = new Date()): boolean {
  if (!cached || typeof cached.localDate !== 'string') return true;
  if (!LOCAL_DATE_RE.test(cached.localDate)) return true;
  return cached.localDate !== getLocalDateKey(now);
}

export function normalizeWallpaperMime(contentType: string | null | undefined): WallpaperMime | null {
  if (typeof contentType !== 'string') return null;
  const mime = contentType.split(';')[0]!.trim().toLowerCase();
  for (const allowed of ALLOWED_WALLPAPER_MIMES) {
    if (mime === allowed) return allowed;
  }
  return null;
}

/** Sniff image magic bytes (JPEG / PNG / WebP). */
export function sniffImageMime(bytes: Uint8Array): WallpaperMime | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export interface LimitedBodySource {
  body?: ReadableStream<Uint8Array> | null;
  arrayBuffer(): Promise<ArrayBuffer>;
  headers?: { get(name: string): string | null };
}

export function checkContentLengthLimit(headers: { get(name: string): string | null } | undefined, maxBytes: number): void {
  if (!headers) return;
  const raw = headers.get('content-length');
  if (raw === null) return;
  const length = Number(raw);
  if (Number.isFinite(length) && length > maxBytes) {
    throw new WallpaperError('TOO_LARGE', `响应体超过上限 ${maxBytes} 字节`);
  }
}

/**
 * Read a response body as bytes while enforcing a hard byte cap.
 * Cancels the stream immediately when the cap is exceeded.
 */
export async function readLimitedBody(source: LimitedBodySource, maxBytes: number = MAX_WALLPAPER_BYTES): Promise<Uint8Array> {
  checkContentLengthLimit(source.headers, maxBytes);
  const body = source.body;
  if (!body) {
    const buffer = await source.arrayBuffer();
    if (buffer.byteLength > maxBytes) {
      throw new WallpaperError('TOO_LARGE', `响应体超过上限 ${maxBytes} 字节`);
    }
    return new Uint8Array(buffer);
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel('body-too-large').catch(() => undefined);
        throw new WallpaperError('TOO_LARGE', `响应体超过上限 ${maxBytes} 字节`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}
