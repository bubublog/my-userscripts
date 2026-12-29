import type { SubtitleCacheEntry, SubtitleFormat } from './types';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { deleteSubtitleCacheEntry, getSubtitleCacheEntry, saveSubtitleCacheEntry, updateSubtitleCacheOffset, utf8ByteLength } from './storage.ts';

export const SUBTITLE_FILE_MAX_BYTES = 2 * 1024 * 1024;
export const SUBTITLE_EXTENSIONS: readonly SubtitleFormat[] = ['vtt', 'srt', 'ass', 'ssa'];

export interface SubtitleCueData { start: number; end: number; text: string }
export interface ParsedSubtitle { format: SubtitleFormat; cues: SubtitleCueData[] }

export function parseSubtitleTimestamp(raw: string): number | null {
  const m = /^(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,4}))?$/.exec((raw || '').trim());
  if (!m) return null;
  const hours = m[1] !== undefined ? Number(m[1]) : 0;
  const minutes = Number(m[2]), seconds = Number(m[3]);
  if (minutes >= 60 || seconds >= 60) return null;
  const ms = m[4] ? Number(m[4].padEnd(3, '0').slice(0, 3)) : 0;
  const total = hours * 3600 + minutes * 60 + seconds + ms / 1000;
  return Number.isFinite(total) ? total : null;
}

function decodeEntities(text: string): string {
  return text.replace(/&nbsp;/gi, ' ').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"')
    .replace(/&(?:#39|apos);/gi, "'")
    .replace(/&#(\d{1,6});/g, (_m, code: string) => { const n = Number(code); return n >= 32 && n <= 0x10ffff ? String.fromCodePoint(n) : ''; })
    .replace(/&amp;/gi, '&');
}

export function cleanSubtitleText(raw: string): string {
  const stripBlocks = (s: string): string => s.replace(/<(script|style|iframe|object)[^>]*>[\s\S]*?<\/\1>/gi, '');
  const noAss = stripBlocks(String(raw ?? '')).replace(/\{[^}]*\}/g, '').replace(/\\N|\\n/g, '\n').replace(/\\h/g, ' ');
  const decoded = stripBlocks(decodeEntities(noAss.replace(/<[^>]*>/g, ''))).replace(/<[^>]*>/g, '');
  return decoded.split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()).filter(Boolean).join('\n').trim();
}

export function offsetSubtitleCues(cues: readonly SubtitleCueData[], offsetSec: number): SubtitleCueData[] {
  const shift = Number.isFinite(offsetSec) ? offsetSec : 0;
  return cues.map((cue) => {
    const start = Math.max(0, Math.round((cue.start + shift) * 1000) / 1000);
    return { start, end: Math.max(start + 0.001, Math.round((cue.end + shift) * 1000) / 1000), text: cue.text };
  });
}

function parseTimingBlocks(content: string): SubtitleCueData[] {
  const blocks = String(content ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n+/);
  const cues: SubtitleCueData[] = [];
  for (const block of blocks) {
    const lines = block.split('\n');
    while (lines.length && !lines[0].trim()) lines.shift();
    if (!lines.length) continue;
    const first = lines[0].trim();
    if (/^WEBVTT(?:\s|$)/i.test(first) && !lines.some((l) => l.includes('-->'))) continue;
    if (/^(?:NOTE(?:\s|$)|STYLE$|REGION$)/.test(first)) continue;
    const timingIdx = lines.findIndex((l) => l.includes('-->'));
    if (timingIdx < 0) continue;
    const [leftRaw, rightRaw] = lines[timingIdx].split('-->', 2);
    const start = parseSubtitleTimestamp(((leftRaw ?? '').trim().split(/\s+/)[0]) ?? '');
    const end = parseSubtitleTimestamp(((rightRaw ?? '').trim().split(/\s+/)[0]) ?? '');
    if (start === null || end === null || end <= start) continue;
    const text = cleanSubtitleText(lines.slice(timingIdx + 1).join('\n'));
    if (text) cues.push({ start, end, text });
  }
  return cues;
}
export function parseVtt(content: string): SubtitleCueData[] { return parseTimingBlocks(content); }
export function parseSrt(content: string): SubtitleCueData[] { return parseTimingBlocks(content); }

export function parseAss(content: string): SubtitleCueData[] {
  let inEvents = false;
  let fields: string[] | null = null;
  const cues: SubtitleCueData[] = [];
  for (const rawLine of String(content ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';')) continue;
    if (/^\[.*\]$/.test(line)) { inEvents = line.slice(1, -1).trim().toLowerCase() === 'events'; continue; }
    if (!inEvents) continue;
    if (/^format\s*:/i.test(line)) { fields = line.slice(line.indexOf(':') + 1).split(',').map((f) => f.trim().toLowerCase()); continue; }
    if (!/^dialogue\s*:/i.test(line)) continue;
    const parts = line.slice(line.indexOf(':') + 1).replace(/^\s/, '').split(',');
    const cs = fields ? fields.indexOf('start') : 1, ce = fields ? fields.indexOf('end') : 2, ct = fields ? fields.indexOf('text') : 9;
    if (cs < 0 || ce < 0 || ct < 0 || ct >= parts.length) continue;
    const start = parseSubtitleTimestamp(parts[cs] ?? ''), end = parseSubtitleTimestamp(parts[ce] ?? '');
    if (start === null || end === null || end <= start) continue;
    const textIsLast = fields ? ct === fields.length - 1 : true;
    const rawText = textIsLast ? parts.slice(ct).join(',') : parts[ct] ?? '';
    const text = cleanSubtitleText(rawText);
    if (text) cues.push({ start, end, text });
  }
  return cues;
}

export function detectSubtitleFormat(fileName: string, content = ''): SubtitleFormat | null {
  const ext = /\.([a-z0-9]+)\s*$/i.exec(fileName || '')?.[1]?.toLowerCase();
  if (ext === 'vtt' || ext === 'srt' || ext === 'ass' || ext === 'ssa') return ext;
  if (/^\s*\[script info\]/i.test(content) || /^dialogue\s*:/im.test(content)) return 'ass';
  if (/^\s*WEBVTT/.test(content)) return 'vtt';
  return null;
}
export function parseSubtitleContent(fileName: string, content: string): ParsedSubtitle {
  if (utf8ByteLength(content) > SUBTITLE_FILE_MAX_BYTES) throw new Error('字幕文件超过 2 MiB 上限');
  const format = detectSubtitleFormat(fileName, content);
  if (!format) throw new Error('仅支持 .vtt / .srt / .ass / .ssa 字幕');
  const cues = format === 'ass' || format === 'ssa' ? parseAss(content) : format === 'vtt' ? parseVtt(content) : parseSrt(content);
  if (!cues.length) throw new Error('未解析到有效字幕条目');
  return { format, cues };
}

export interface SubtitleControllerState {
  movieId: string; fileName: string; language: string; format: SubtitleFormat | null;
  offsetSec: number; visible: boolean; cueCount: number;
}

export class SubtitleTrackController {
  private video: HTMLVideoElement | null = null;
  private track: TextTrack | null = null;
  private cues: SubtitleCueData[] = [];
  private offsetSec = 0;
  private visible = true;
  private movieId = '';
  private fileName = '';
  private language = 'zh';
  private format: SubtitleFormat | null = null;
  private readonly onChange?: () => void;

  constructor(onChange?: () => void) { this.onChange = onChange; }
  getState(): SubtitleControllerState {
    return { movieId: this.movieId, fileName: this.fileName, language: this.language, format: this.format, offsetSec: this.offsetSec, visible: this.visible, cueCount: this.cues.length };
  }
  bindVideo(video: HTMLVideoElement | null): void {
    if (video === this.video) return;
    this.detachTrack();
    this.video = video;
    if (video && this.cues.length) this.mountTrack();
  }
  loadContent(movieId: string, fileName: string, content: string, language = 'zh'): number {
    const parsed = parseSubtitleContent(fileName, content);
    const now = Date.now();
    const entry: SubtitleCacheEntry = { movieId, fileName: fileName.slice(0, 200) || `subtitle.${parsed.format}`,
      language: language.trim().slice(0, 30) || 'zh', format: parsed.format, content, offsetSec: 0, updatedAt: now, lastUsedAt: now };
    saveSubtitleCacheEntry(entry); // Best-effort cache: files between 512 KiB and 2 MiB still mount for the current session
    this.applyParsed(movieId, entry.fileName, entry.language, parsed, 0, true);
    return parsed.cues.length;
  }
  restoreForMovie(movieId: string): boolean {
    const cached = getSubtitleCacheEntry(movieId, true);
    if (!cached) return false;
    try {
      const parsed = parseSubtitleContent(cached.fileName, cached.content);
      this.applyParsed(movieId, cached.fileName, cached.language, parsed, cached.offsetSec, false);
      return true;
    } catch { return false; }
  }
  private applyParsed(movieId: string, fileName: string, language: string, parsed: ParsedSubtitle, offsetSec: number, notify: boolean): void {
    this.movieId = movieId; this.fileName = fileName; this.language = language; this.format = parsed.format;
    this.offsetSec = offsetSec; this.cues = parsed.cues; this.visible = true;
    this.detachTrack();
    if (this.video) this.mountTrack();
    if (notify) this.onChange?.();
  }
  setOffset(offsetSec: number): void {
    if (!Number.isFinite(offsetSec)) return;
    this.offsetSec = Math.max(-3600, Math.min(3600, Math.round(offsetSec * 100) / 100));
    this.detachTrack();
    this.mountTrack();
    if (this.movieId) updateSubtitleCacheOffset(this.movieId, this.offsetSec);
    this.onChange?.();
  }
  adjustOffset(deltaSec: number): void { this.setOffset(this.offsetSec + deltaSec); }
  setVisible(visible: boolean): void {
    this.visible = Boolean(visible);
    if (this.track) { try { this.track.mode = this.visible ? 'showing' : 'disabled'; } catch { /* detached */ } }
    this.onChange?.();
  }
  clear(removeCache = false): void {
    const id = this.movieId;
    this.detachTrack();
    this.cues = []; this.offsetSec = 0; this.fileName = ''; this.format = null;
    if (removeCache && id) deleteSubtitleCacheEntry(id);
    this.onChange?.();
  }
  dispose(): void { this.detachTrack(); this.cues = []; this.video = null; }

  private detachTrack(): void {
    const track = this.track;
    this.track = null;
    if (!track) return;
    try {
      track.mode = 'disabled';
      if (track.cues) while (track.cues.length > 0) track.removeCue(track.cues[0]);
      const rem = this.video as unknown as { removeTextTrack?: (t: TextTrack) => void } | null;
      if (typeof rem?.removeTextTrack === 'function') rem.removeTextTrack(track);
    } catch { /* cleanup best-effort */ }
  }
  private mountTrack(): void {
    const video = this.video;
    if (!video || !this.cues.length || typeof video.addTextTrack !== 'function') return;
    const CueCtor = (globalThis as unknown as { VTTCue?: typeof VTTCue }).VTTCue;
    if (typeof CueCtor !== 'function') return;
    try {
      const track = video.addTextTrack('subtitles', this.fileName || '本地字幕', this.language || 'zh');
      track.mode = this.visible ? 'showing' : 'disabled';
      for (const cue of offsetSubtitleCues(this.cues, this.offsetSec)) track.addCue(new CueCtor(cue.start, cue.end, cue.text) as VTTCue);
      this.track = track;
    } catch { this.track = null; }
  }
}
