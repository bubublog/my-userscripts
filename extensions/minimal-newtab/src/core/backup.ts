import type { AppState, SearchEngine, Settings, ShortcutGroup } from './types.ts';
import { SCHEMA_VERSION } from './types.ts';
import { sanitizeState } from './state.ts';

export const BACKUP_SCHEMA_VERSION = 1 as const;
export const MAX_BACKUP_BYTES = 10 * 1024 * 1024;

export type BackupErrorCode = 'FILE_TOO_LARGE' | 'INVALID_JSON' | 'INVALID_BACKUP' | 'UNSUPPORTED_VERSION';

export class BackupError extends Error {
  readonly code: BackupErrorCode;

  constructor(code: BackupErrorCode, message: string) {
    super(message);
    this.name = 'BackupError';
    this.code = code;
  }
}

export interface BackupPayload {
  schemaVersion: typeof BACKUP_SCHEMA_VERSION;
  settings: Settings;
  groups: ShortcutGroup[];
  searchEngines: SearchEngine[];
}

/** Serialize this extension's own backup. Wallpaper cache is never included. */
export function serializeBackup(state: AppState): string {
  const clean = sanitizeState(state);
  const payload: BackupPayload = {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    settings: clean.settings,
    groups: clean.groups,
    searchEngines: clean.searchEngines,
  };
  return JSON.stringify(payload, null, 2);
}

/** Parse and validate a backup produced by serializeBackup. */
export function parseBackup(text: string): AppState {
  if (typeof text !== 'string') throw new BackupError('INVALID_BACKUP', '备份内容必须是文本');
  const withoutBom = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (withoutBom.length > MAX_BACKUP_BYTES || new TextEncoder().encode(withoutBom).byteLength > MAX_BACKUP_BYTES) {
    throw new BackupError('FILE_TOO_LARGE', '备份文件超过 10 MiB 上限');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(withoutBom);
  } catch {
    throw new BackupError('INVALID_JSON', '备份文件不是有效的 JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new BackupError('INVALID_BACKUP', '备份文件结构无效');
  }
  const record = parsed as Record<string, unknown>;
  if (record.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    throw new BackupError('UNSUPPORTED_VERSION', '不支持的备份版本号');
  }
  if (!Array.isArray(record.groups) || record.groups.length === 0) {
    throw new BackupError('INVALID_BACKUP', '备份缺少有效的分组数据');
  }
  if (!Array.isArray(record.searchEngines) || record.searchEngines.length === 0) {
    throw new BackupError('INVALID_BACKUP', '备份缺少有效的搜索引擎数据');
  }
  // Only whitelisted fields are kept by sanitizeState; any wallpaper cache key is ignored.
  const state = sanitizeState({
    schemaVersion: SCHEMA_VERSION,
    settings: record.settings,
    groups: record.groups,
    searchEngines: record.searchEngines,
  });
  if (state.groups.length === 0 || state.searchEngines.length === 0) {
    throw new BackupError('INVALID_BACKUP', '备份中没有可用的设置数据');
  }
  return state;
}
