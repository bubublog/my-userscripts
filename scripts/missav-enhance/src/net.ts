export interface GmTransportRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  data?: string | ArrayBuffer | null;
  responseType: 'text' | 'arraybuffer';
  timeoutMs: number;
  anonymous: true;
  signal?: AbortSignal;
}

export interface GmTransportResponse {
  status: number;
  responseHeaders?: string;
  responseText?: string;
  response?: unknown;
  finalUrl?: string;
}

export type GmTransport = (req: GmTransportRequest) => Promise<GmTransportResponse>;

export interface GmRequestOptions {
  method?: string;
  url: string;
  headers?: Record<string, string>;
  data?: string | ArrayBuffer | null;
  responseType?: 'text' | 'arraybuffer';
  timeoutMs?: number;
  allowedHosts: readonly string[];
  signal?: AbortSignal;
  transport?: GmTransport;
}

export interface GmResponse {
  status: number;
  responseText: string;
  response: unknown;
  finalUrl: string;
  header: (name: string) => string | null;
}

export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;

function makeAbortError(): Error {
  const err = new Error('请求已取消');
  err.name = 'AbortError';
  return err;
}

function normalizeAllowedHosts(allowedHosts: readonly string[]): Set<string> {
  const set = new Set<string>();
  if (!Array.isArray(allowedHosts)) throw new Error('必须显式提供 allowedHosts 白名单');
  for (const raw of allowedHosts) {
    if (typeof raw !== 'string') continue;
    const h = raw.trim().toLowerCase();
    if (!h || h.includes('*') || h.includes('/') || h.includes(':') || /\s/.test(h)) {
      throw new Error(`非法的 allowedHosts 条目: ${String(raw)}`);
    }
    set.add(h);
  }
  if (!set.size) throw new Error('allowedHosts 白名单不能为空');
  return set;
}

function assertAllowedUrl(rawUrl: string, allowed: Set<string>): URL {
  const url = new URL(rawUrl);
  if (url.protocol !== 'https:') throw new Error(`仅允许 HTTPS 请求：${url.protocol}`);
  if (url.username || url.password) throw new Error('请求 URL 不允许内嵌账号密码');
  if (!allowed.has(url.hostname.toLowerCase())) throw new Error(`请求域名不在白名单内：${url.hostname}`);
  return url;
}

function parseHeaders(raw: string | undefined): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of (raw ?? '').split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    if (!key) continue;
    map.set(key, map.has(key) ? `${map.get(key)}, ${val}` : val);
  }
  return map;
}

function defaultGmTransport(req: GmTransportRequest): Promise<GmTransportResponse> {
  return new Promise<GmTransportResponse>((resolve, reject) => {
    if (typeof GM_xmlhttpRequest !== 'function') {
      reject(new Error('当前环境不支持 GM_xmlhttpRequest'));
      return;
    }
    let handle: { abort: () => void } | null = null;
    let settled = false;
    const cleanup = (): void => req.signal?.removeEventListener('abort', onAbort);
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      cleanup();
      fn();
    };
    const onAbort = (): void => finish(() => {
      try { handle?.abort(); } catch { /* best effort */ }
      reject(makeAbortError());
    });
    if (req.signal?.aborted) { onAbort(); return; }
    req.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      handle = GM_xmlhttpRequest({
        method: req.method,
        url: req.url,
        headers: req.headers,
        data: req.data ?? null,
        responseType: req.responseType,
        timeout: req.timeoutMs,
        anonymous: true,
        onload: (res) => finish(() => resolve({
          status: res.status,
          responseHeaders: res.responseHeaders,
          responseText: res.responseText,
          response: res.response,
          finalUrl: res.finalUrl,
        })),
        onerror: () => finish(() => reject(new Error('网络请求失败'))),
        ontimeout: () => finish(() => reject(new Error(`网络请求超时（${req.timeoutMs}ms）`))),
        onabort: () => finish(() => reject(makeAbortError())),
      });
    } catch (err) {
      finish(() => reject(err instanceof Error ? err : new Error(String(err))));
    }
  });
}

export async function gmRequest(opts: GmRequestOptions): Promise<GmResponse> {
  const allowed = normalizeAllowedHosts(opts.allowedHosts);
  const url = assertAllowedUrl(opts.url, allowed);
  if (opts.signal?.aborted) throw makeAbortError();
  const timeoutMs = Number.isFinite(opts.timeoutMs) && (opts.timeoutMs as number) > 0
    ? Math.min(120_000, Math.max(500, Math.floor(opts.timeoutMs as number)))
    : DEFAULT_REQUEST_TIMEOUT_MS;
  const transport = opts.transport ?? defaultGmTransport;
  const res = await transport({
    method: (opts.method ?? 'GET').toUpperCase(),
    url: url.href,
    headers: { ...(opts.headers ?? {}) },
    data: opts.data ?? null,
    responseType: opts.responseType ?? 'text',
    timeoutMs,
    anonymous: true,
    signal: opts.signal,
  });
  if (opts.signal?.aborted) throw makeAbortError();
  const finalUrl = (res.finalUrl ?? '').trim() || url.href;
  assertAllowedUrl(finalUrl, allowed);
  const headers = parseHeaders(res.responseHeaders);
  const responseText = typeof res.responseText === 'string' ? res.responseText
    : typeof res.response === 'string' ? res.response : '';
  return {
    status: res.status,
    responseText,
    response: res.response !== undefined ? res.response : res.responseText,
    finalUrl,
    header: (name: string) => headers.get(name.toLowerCase()) ?? null,
  };
}
