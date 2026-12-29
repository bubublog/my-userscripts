import type { SubtitleFormat } from './types';

export const ZIP_MAX_FILES = 30;
export const ZIP_MAX_FILE_BYTES = 2 * 1024 * 1024;
export const ZIP_MAX_TOTAL_BYTES = 4 * 1024 * 1024;
export const ZIP_MAX_INPUT_BYTES = 32 * 1024 * 1024;

export interface ZipEntryInfo {
  fileName: string;
  method: number;
  flags: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

export interface ExtractedZipFile {
  fileName: string;
  bytes: Uint8Array;
}

export interface ExtractedSubtitle {
  fileName: string;
  content: string;
  format: SubtitleFormat;
  lang: string;
}

function toBytes(input: ArrayBuffer | Uint8Array): Uint8Array {
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

export function isSafeZipEntryName(name: string): boolean {
  if (!name || /[\u0000-\u001f\u007f]/.test(name)) return false;
  const norm = name.replace(/\\/g, '/');
  if (norm.startsWith('/') || /^[a-zA-Z]:/.test(norm)) return false;
  const parts = norm.split('/');
  if (parts[parts.length - 1] === '') return false;
  return parts.every((p) => p !== '..' && p !== '.' && p !== '');
}

export function parseZipCentralDirectory(buffer: ArrayBuffer | Uint8Array): ZipEntryInfo[] {
  const bytes = toBytes(buffer);
  if (bytes.byteLength < 22) throw new Error('ZIP 文件过小或已损坏');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minPos = Math.max(0, bytes.byteLength - 22 - 65535);
  let eocd = -1;
  for (let i = bytes.byteLength - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('未找到 ZIP 中央目录结尾标记');
  const diskNo = view.getUint16(eocd + 4, true), cdDisk = view.getUint16(eocd + 6, true);
  const diskEntries = view.getUint16(eocd + 8, true), totalEntries = view.getUint16(eocd + 10, true);
  if (diskNo !== 0 || cdDisk !== 0 || diskEntries !== totalEntries) throw new Error('不支持分卷 ZIP');
  if (totalEntries === 0xffff) throw new Error('不支持 ZIP64 超大压缩包');
  const cdSize = view.getUint32(eocd + 12, true), cdOffset = view.getUint32(eocd + 16, true);
  if (cdOffset === 0xffffffff || cdSize === 0xffffffff) throw new Error('不支持 ZIP64 超大压缩包');
  if (cdOffset + cdSize > bytes.byteLength) throw new Error('ZIP 中央目录越界');

  const decoder = new TextDecoder('utf-8');
  const out: ZipEntryInfo[] = [];
  let pos = cdOffset;
  const limit = cdOffset + cdSize;
  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > limit || pos + 46 > bytes.byteLength || view.getUint32(pos, true) !== 0x02014b50) {
      throw new Error('ZIP 中央目录项损坏');
    }
    const flags = view.getUint16(pos + 8, true), method = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true), uncompressedSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true), extraLen = view.getUint16(pos + 30, true), commentLen = view.getUint16(pos + 32, true);
    const localHeaderOffset = view.getUint32(pos + 42, true);
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) {
      throw new Error('不支持 ZIP64 超大压缩包');
    }
    const end = pos + 46 + nameLen + extraLen + commentLen;
    if (end > bytes.byteLength || end > limit) throw new Error('ZIP 目录文件名越界');
    const fileName = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    out.push({ fileName, method, flags, compressedSize, uncompressedSize, localHeaderOffset });
    pos = end;
  }
  return out;
}

async function inflateRawBounded(data: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'function') throw new Error('当前环境不支持 DecompressionStream');
  const ds = new DecompressionStream('deflate-raw');
  const reader = ds.readable.getReader();
  const writer = ds.writable.getWriter();
  const chunks: Uint8Array[] = [];
  let total = 0;

  const writeTask = (async (): Promise<void> => {
    const payload = new Uint8Array(data.byteLength);
    payload.set(data);
    await writer.write(payload);
    await writer.close();
  })();
  const readTask = (async (): Promise<void> => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength) {
        total += value.byteLength;
        if (total > maxBytes) throw new Error(`ZIP 单文件解压超过 ${Math.floor(maxBytes / 1048576)} MiB 限制`);
        chunks.push(value);
      }
    }
  })();

  try {
    await Promise.all([writeTask, readTask]);
  } catch (err) {
    await Promise.allSettled([writer.abort(), reader.cancel()]);
    throw err;
  } finally {
    try { reader.releaseLock(); } catch { /* released */ }
    try { writer.releaseLock(); } catch { /* released */ }
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) { merged.set(c, offset); offset += c.byteLength; }
  return merged;
}

export async function unzipEntries(
  buffer: ArrayBuffer | Uint8Array,
  limits: { maxFiles?: number; maxFileBytes?: number; maxTotalBytes?: number } = {},
): Promise<ExtractedZipFile[]> {
  const maxFiles = limits.maxFiles ?? ZIP_MAX_FILES;
  const maxFileBytes = limits.maxFileBytes ?? ZIP_MAX_FILE_BYTES;
  const maxTotalBytes = limits.maxTotalBytes ?? ZIP_MAX_TOTAL_BYTES;
  const bytes = toBytes(buffer);
  if (bytes.byteLength > ZIP_MAX_INPUT_BYTES) throw new Error('ZIP 压缩包体积过大');
  const entries = parseZipCentralDirectory(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: ExtractedZipFile[] = [];
  let declaredTotal = 0, actualTotal = 0;

  for (const entry of entries) {
    const norm = entry.fileName.replace(/\\/g, '/');
    if (norm.endsWith('/') || !isSafeZipEntryName(norm)) continue; // skip directories and traversal paths
    if (entry.flags & 0x1) throw new Error('不支持加密 ZIP 文件');
    if (entry.method !== 0 && entry.method !== 8) throw new Error(`不支持的 ZIP 压缩方式：${entry.method}`);
    if (out.length >= maxFiles) throw new Error(`ZIP 文件数超过 ${maxFiles} 个限制`);
    if (entry.uncompressedSize > maxFileBytes) throw new Error('ZIP 单文件超过 2 MiB 限制');
    declaredTotal += entry.uncompressedSize;
    if (declaredTotal > maxTotalBytes) throw new Error('ZIP 总解压大小超过 4 MiB 限制');

    const lho = entry.localHeaderOffset;
    if (lho + 30 > bytes.byteLength || view.getUint32(lho, true) !== 0x04034b50) throw new Error('ZIP 本地文件头损坏');
    const nameLen = view.getUint16(lho + 26, true), extraLen = view.getUint16(lho + 28, true);
    const dataStart = lho + 30 + nameLen + extraLen;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataStart > bytes.byteLength || dataEnd > bytes.byteLength) throw new Error('ZIP 压缩数据越界');
    const raw = bytes.subarray(dataStart, dataEnd);
    const content = entry.method === 0 ? new Uint8Array(raw) : await inflateRawBounded(raw, Math.min(maxFileBytes, maxTotalBytes - actualTotal));
    if (content.byteLength > maxFileBytes) throw new Error('ZIP 单文件超过 2 MiB 限制');
    actualTotal += content.byteLength;
    if (actualTotal > maxTotalBytes) throw new Error('ZIP 总解压大小超过 4 MiB 限制');
    out.push({ fileName: norm.split('/').pop() ?? norm, bytes: content });
  }
  return out;
}

function isSubtitleExt(name: string): SubtitleFormat | null {
  const m = /\.(vtt|srt|ass|ssa)$/i.exec(name);
  return m ? (m[1].toLowerCase() as SubtitleFormat) : null;
}

function chineseScore(text: string): number {
  const s = text.toLowerCase();
  if (/zh[-_]?cn|zh[-_]?hans|chs|简体中文|简中/.test(s)) return 100;
  if (/zh[-_]?tw|zh[-_]?hk|zh[-_]?hant|cht|繁体中文|繁中/.test(s)) return 90;
  if (/(?:^|[._\-\s\[(])(zh|zho|chi)(?:$|[._\-\s\])])/.test(s) || /中文|中字|简体|繁体/.test(s)) return 80;
  return 0;
}

export async function extractBestSubtitleFromZip(buffer: ArrayBuffer | Uint8Array): Promise<ExtractedSubtitle | null> {
  const files = await unzipEntries(buffer);
  const candidates: Array<{ file: ExtractedZipFile; format: SubtitleFormat; content: string; score: number; lang: string }> = [];
  for (const file of files) {
    const format = isSubtitleExt(file.fileName);
    if (!format) continue;
    const content = new TextDecoder('utf-8').decode(file.bytes).replace(/^\uFEFF/, '');
    if (!content.trim()) continue;
    const zh = chineseScore(file.fileName);
    const fmtScore = format === 'vtt' ? 4 : format === 'srt' ? 3 : 1;
    candidates.push({ file, format, content, score: zh * 10 + fmtScore, lang: zh > 0 ? 'zh' : /ja|jpn/i.test(file.fileName) ? 'ja' : 'zh' });
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => b.score - a.score || a.file.fileName.localeCompare(b.file.fileName));
  const best = candidates[0];
  return { fileName: best.file.fileName, content: best.content, format: best.format, lang: best.lang };
}
