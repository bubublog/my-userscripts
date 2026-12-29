import type { WebdavConfig, WebdavSyncMeta } from './types';
// @ts-expect-error -- bundled by esbuild; .ts extension keeps Node TS resolution consistent
import { STORAGE_KEYS, gmGet, gmSet } from './storage.ts';
// @ts-expect-error -- bundled by esbuild
import { createBackupSnapshot, importBackupSnapshot, parseBackupSnapshot, serializeBackupSnapshot } from './library.ts';
// @ts-expect-error -- bundled by esbuild
import { gmRequest, type GmTransport } from './net.ts';

export const DEFAULT_WEBDAV_ENDPOINT = 'https://dav.jianguoyun.com/dav/missav-enhance/backup.json';
export const WEBDAV_AUTH_ERROR = '认证失败，请检查坚果云邮箱与应用专用密码';
export const WEBDAV_ALLOWED_HOSTS: readonly string[] = ['dav.jianguoyun.com'];
export const WEBDAV_MAX_412_RETRIES = 2;

const DEFAULT_CONFIG: WebdavConfig = { endpointUrl: DEFAULT_WEBDAV_ENDPOINT, username: '', password: '', remotePath: '' };
const DEFAULT_META: WebdavSyncMeta = { etag: '', lastSyncAt: 0, lastStatus: 'never', lastError: '' };

export interface WebdavRequestOptions {
  config?: WebdavConfig;
  transport?: GmTransport;
  signal?: AbortSignal;
  now?: () => number;
}

export interface WebdavActionResult {
  ok: boolean;
  message: string;
}

export interface WebdavSyncResult extends WebdavActionResult {
  uploaded: boolean;
  mergedRemote: boolean;
  attempts: number;
  etag: string;
}

function cleanString(v: unknown, maxLen: number, trim = true): string {
  if (typeof v !== 'string') return '';
  const s = v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
  return (trim ? s.trim() : s).slice(0, maxLen);
}

function sanitizeWebdavConfig(raw: unknown): WebdavConfig {
  const obj = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const endpoint = cleanString(obj.endpointUrl, 500) || DEFAULT_WEBDAV_ENDPOINT;
  return {
    endpointUrl: endpoint,
    username: cleanString(obj.username, 200),
    password: cleanString(obj.password, 300, false),
    remotePath: cleanString(obj.remotePath, 300),
  };
}

export function loadWebdavConfig(): WebdavConfig {
  return sanitizeWebdavConfig(gmGet<unknown>(STORAGE_KEYS.webdavConfig, DEFAULT_CONFIG));
}
export function saveWebdavConfig(config: WebdavConfig): WebdavConfig {
  const clean = sanitizeWebdavConfig(config);
  gmSet(STORAGE_KEYS.webdavConfig, clean);
  return clean;
}
export function loadWebdavSyncMeta(): WebdavSyncMeta {
  const raw = gmGet<unknown>(STORAGE_KEYS.syncMeta, DEFAULT_META);
  const obj = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const lastSyncAt = typeof obj.lastSyncAt === 'number' && Number.isFinite(obj.lastSyncAt) && obj.lastSyncAt > 0 ? obj.lastSyncAt : 0;
  return {
    etag: cleanString(obj.etag, 300),
    lastSyncAt,
    lastStatus: cleanString(obj.lastStatus, 40) || 'never',
    lastError: cleanString(obj.lastError, 500),
  };
}
function saveWebdavSyncMeta(meta: WebdavSyncMeta): void { gmSet(STORAGE_KEYS.syncMeta, meta); }

export function isPrivateOrLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || h.includes(':')) return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
    const parts = h.split('.').map(Number);
    if (parts.some((n) => n < 0 || n > 255)) return true;
    const [a, b] = parts as [number, number, number, number];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

function assertWebdavUrl(url: URL, allowedHosts: readonly string[]): URL {
  if (url.protocol !== 'https:') throw new Error('WebDAV 地址必须使用 HTTPS 协议');
  if (url.username || url.password) throw new Error('WebDAV 地址请勿内嵌账号或密码');
  const host = url.hostname.toLowerCase();
  if (isPrivateOrLocalHost(host)) throw new Error('拒绝连接内网或本机地址');
  const allowed = new Set(allowedHosts.map((h) => h.toLowerCase()));
  if (!allowed.has(host)) throw new Error(`WebDAV 域名不在允许白名单内：${url.hostname}`);
  return url;
}

export function resolveWebdavFileUrl(config: WebdavConfig, allowedHosts: readonly string[] = WEBDAV_ALLOWED_HOSTS): URL {
  const raw = config.endpointUrl.trim() || DEFAULT_WEBDAV_ENDPOINT;
  let base: URL;
  try { base = new URL(raw); } catch { throw new Error('WebDAV 地址格式不正确'); }
  assertWebdavUrl(base, allowedHosts);
  const rp = config.remotePath.trim();
  if (rp) {
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rp) || rp.startsWith('//')) throw new Error('远程路径必须是相对路径或以 / 开头的路径');
    const rawSegs = rp.split('/');
    if (rawSegs.some((s) => s === '..')) throw new Error('远程路径不允许包含 ..');
    const segs = rawSegs.filter(Boolean).map(encodeURIComponent);
    if (rp.startsWith('/')) {
      base.pathname = '/' + segs.join('/');
    } else {
      const dirPath = base.pathname.endsWith('/') ? base.pathname : `${base.pathname.slice(0, base.pathname.lastIndexOf('/') + 1)}`;
      base.pathname = `${dirPath}${segs.join('/')}`;
    }
  }
  if (base.pathname.endsWith('/')) base.pathname = `${base.pathname}backup.json`;
  base.search = ''; base.hash = '';
  return assertWebdavUrl(base, allowedHosts);
}

export function encodeBasicAuth(username: string, password: string): string {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `Basic ${btoa(binary)}`;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isAuthStatus(status: number): boolean { return status === 401 || status === 403; }

async function ensureParentCollections(fileUrl: URL, headers: Record<string, string>, opts: WebdavRequestOptions): Promise<void> {
  // fileUrl.pathname segments are already percent-encoded once by URL / resolveWebdavFileUrl.
  const segs = fileUrl.pathname.split('/').slice(0, -1).filter(Boolean);
  for (let i = 1; i <= segs.length; i++) {
    const colUrl = `${fileUrl.origin}/${segs.slice(0, i).join('/')}/`;
    const res = await gmRequest({
      method: 'MKCOL', url: colUrl, headers, allowedHosts: WEBDAV_ALLOWED_HOSTS,
      transport: opts.transport, signal: opts.signal,
    });
    if (isAuthStatus(res.status)) throw new Error(WEBDAV_AUTH_ERROR);
    if (![200, 201, 204, 405].includes(res.status)) throw new Error(`创建远端目录失败（HTTP ${res.status}）`);
  }
}

interface RemoteFetchResult { etag: string; found: boolean }

async function fetchRemoteSnapshot(fileUrl: URL, headers: Record<string, string>, opts: WebdavRequestOptions): Promise<RemoteFetchResult> {
  const res = await gmRequest({
    method: 'GET', url: fileUrl.href, headers, responseType: 'text',
    allowedHosts: WEBDAV_ALLOWED_HOSTS, transport: opts.transport, signal: opts.signal,
  });
  if (isAuthStatus(res.status)) throw new Error(WEBDAV_AUTH_ERROR);
  if (res.status === 404) return { etag: '', found: false };
  if (res.status !== 200) throw new Error(`读取远端备份失败（HTTP ${res.status}）`);
  let text = res.responseText;
  if (!text && typeof res.response === 'string') text = res.response;
  let snapshot;
  try { snapshot = parseBackupSnapshot(text); }
  catch { throw new Error('远端备份 JSON 格式或版本不受支持，已中止同步以保护数据'); }
  importBackupSnapshot(snapshot);
  return { etag: (res.header('etag') ?? '').trim(), found: true };
}

function writeFailureMeta(message: string): void {
  const prev = loadWebdavSyncMeta();
  saveWebdavSyncMeta({ ...prev, lastStatus: 'error', lastError: message });
}

export async function testWebdavConnection(options: WebdavRequestOptions = {}): Promise<WebdavActionResult> {
  try {
    const config = sanitizeWebdavConfig(options.config ?? loadWebdavConfig());
    if (!config.username || !config.password) return { ok: false, message: '请填写坚果云邮箱与应用专用密码' };
    const fileUrl = resolveWebdavFileUrl(config);
    const headers = { Authorization: encodeBasicAuth(config.username, config.password) };
    await ensureParentCollections(fileUrl, headers, options);
    const res = await gmRequest({
      method: 'GET', url: fileUrl.href, headers, responseType: 'text',
      allowedHosts: WEBDAV_ALLOWED_HOSTS, transport: options.transport, signal: options.signal,
    });
    if (isAuthStatus(res.status)) return { ok: false, message: WEBDAV_AUTH_ERROR };
    if (res.status === 200 || res.status === 404) return { ok: true, message: '连接成功：认证与目录访问正常' };
    return { ok: false, message: `连接测试未通过（HTTP ${res.status}）` };
  } catch (err) {
    return { ok: false, message: `连接测试失败：${errorMessage(err)}` };
  }
}

export async function syncWithWebdav(options: WebdavRequestOptions = {}): Promise<WebdavSyncResult> {
  const now = options.now ?? (() => Date.now());
  const fail = (message: string, attempts = 0): WebdavSyncResult => {
    writeFailureMeta(message);
    return { ok: false, message, uploaded: false, mergedRemote: false, attempts, etag: '' };
  };

  const config = sanitizeWebdavConfig(options.config ?? loadWebdavConfig());
  if (!config.username || !config.password) return fail('请填写坚果云邮箱与应用专用密码');

  let fileUrl: URL;
  try { fileUrl = resolveWebdavFileUrl(config); }
  catch (err) { return fail(errorMessage(err)); }

  const headers: Record<string, string> = { Authorization: encodeBasicAuth(config.username, config.password) };
  let mergedRemote = false;
  let attempts = 0;

  try {
    await ensureParentCollections(fileUrl, headers, options);
    for (let attempt = 0; attempt <= WEBDAV_MAX_412_RETRIES; attempt++) {
      attempts = attempt + 1;
      const remote = await fetchRemoteSnapshot(fileUrl, headers, options);
      mergedRemote = mergedRemote || remote.found;
      const body = serializeBackupSnapshot(createBackupSnapshot(now()));
      const putHeaders: Record<string, string> = { ...headers, 'Content-Type': 'application/json; charset=utf-8' };
      if (remote.etag) putHeaders['If-Match'] = remote.etag;
      else putHeaders['If-None-Match'] = '*';

      const putRes = await gmRequest({
        method: 'PUT', url: fileUrl.href, headers: putHeaders, data: body, responseType: 'text',
        allowedHosts: WEBDAV_ALLOWED_HOSTS, transport: options.transport, signal: options.signal,
      });
      if (isAuthStatus(putRes.status)) throw new Error(WEBDAV_AUTH_ERROR);
      if (putRes.status === 412) continue; // concurrent modification: re-GET -> merge -> PUT with fresh ETag
      if (![200, 201, 204].includes(putRes.status)) throw new Error(`上传合并备份失败（HTTP ${putRes.status}）`);

      const etag = (putRes.header('etag') ?? '').trim() || remote.etag;
      saveWebdavSyncMeta({ etag, lastSyncAt: now(), lastStatus: 'success', lastError: '' });
      return {
        ok: true,
        message: `双向同步成功（第 ${attempts} 次尝试）：远端合并已写回`,
        uploaded: true, mergedRemote, attempts, etag,
      };
    }
    return fail('远端备份在同步期间被并发修改多次，已放弃覆盖，请稍后重试', attempts);
  } catch (err) {
    return fail(errorMessage(err), attempts);
  }
}
