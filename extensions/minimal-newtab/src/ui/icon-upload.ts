import { sanitizeIconDataUrl } from '../core/url.ts';

export const MAX_ICON_UPLOAD_BYTES = 2 * 1024 * 1024;
export const ICON_OUTPUT_SIZE = 96;
export const ALLOWED_ICON_UPLOAD_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

export function validateIconUploadMeta(file: { type: string; size: number }): string | null {
  const type = file.type.trim().toLowerCase();
  if (!(ALLOWED_ICON_UPLOAD_TYPES as readonly string[]).includes(type)) {
    return '仅支持 PNG / JPEG / WebP 图片';
  }
  if (!Number.isFinite(file.size) || file.size <= 0) return '图片文件为空';
  if (file.size > MAX_ICON_UPLOAD_BYTES) return '图片不能超过 2 MiB';
  return null;
}

/**
 * Decode a local image file, center-crop to a square and re-encode as a small
 * 96×96 PNG data URL. Never touches the network.
 */
export async function reencodeIconFile(file: File): Promise<string> {
  const metaError = validateIconUploadMeta({ type: file.type, size: file.size });
  if (metaError !== null) throw new Error(metaError);

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('图片解码失败，请更换图片');
  }

  try {
    if (bitmap.width <= 0 || bitmap.height <= 0) throw new Error('图片尺寸无效');
    const size = ICON_OUTPUT_SIZE;
    const side = Math.min(bitmap.width, bitmap.height);
    const sx = (bitmap.width - side) / 2;
    const sy = (bitmap.height - side) / 2;

    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法创建画布以压缩图标');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, size, size);

    const dataUrl = canvas.toDataURL('image/png');
    const sanitized = sanitizeIconDataUrl(dataUrl);
    if (sanitized === undefined) throw new Error('压缩后的图标数据无效或过大');
    return sanitized;
  } finally {
    bitmap.close();
  }
}
