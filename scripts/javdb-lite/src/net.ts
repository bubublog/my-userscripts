import type { AccessState, HttpResult } from './types';

/** Exact external hosts declared in meta.json @connect. No wildcards. */
export const EXTERNAL_HOSTS = new Set([
  '123av.com',
  'fc2cmadb.com',
  'sukebei.nyaa.si',
  'u9a9.com',
  'u3c3.com',
]);

/** Hosts whose pages are requested with the current user's own browser session. */
export const JAVDB_HOSTS = new Set(['javdb.com', 'www.javdb.com']);

export function parseSafeHttpUrl(raw: string, base?: string): URL | null {
  try {
    const trimmed = raw.trim();
    if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
    const url = base === undefined ? new URL(trimmed) : new URL(trimmed, base);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

/** Classify responses by explicit signals only; normal HTML nav chrome is not a gate. */
export function classifyAccess(status: number, finalUrl: string, text: string, isJavDb: boolean): { access: AccessState; message?: string } {
  const body = text.slice(0, 8000);
  const trimmed = body.trim();
  let pathname = '';
  try {
    pathname = new URL(finalUrl).pathname;
  } catch {
    // Keep empty pathname on malformed final URLs.
  }

  let jsonBody: Record<string, unknown> | null = null;
  if (trimmed.startsWith('{')) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) jsonBody = parsed as Record<string, unknown>;
    } catch {
      // Truncated/non-JSON text: only explicit regex flags below apply.
    }
  }

  const jsonLogin = jsonBody?.login_required === true || jsonBody?.need_login === true;
  const jsonVip = jsonBody?.need_vip === true || jsonBody?.vip_required === true;
  const isLoginPath = /^\/(?:login|users\/sign_in)(?:\/|$)/i.test(pathname);
  const isPlansPath = /^\/plans(?:\/|$)/i.test(pathname);
  const hasVipDataFlag = /<[^>]+\bdata-need-vip=["']?true\b/i.test(body);

  if ((isJavDb && (jsonLogin || trimmed.toLowerCase() === 'need_login')) || isLoginPath) {
    return { access: 'login', message: isJavDb
      ? '当前浏览器会话未登录或登录已过期，JavDB 要求登录后才可读此内容。请先用你自己的账号登录，再点「重试」。'
      : '目标公开来源要求登录后才可查看。' };
  }
  if (isJavDb && (isPlansPath || jsonVip || trimmed.toLowerCase() === 'need_vip' || hasVipDataFlag)) {
    return { access: 'vip', message: 'JavDB 对当前账号提示会员限制（VIP）。脚本不会绕过权限，也不展示伪造榜单或评论；有权限的账号可正常读取。' };
  }
  if (/<title>[^<]*just a moment/i.test(body) || /\bcf-chl-[a-z0-9]/i.test(body) || /challenges\.cloudflare\.com\/turnstile/i.test(body)) {
    return { access: 'blocked', message: '目标来源触发了 Cloudflare 校验，本次未返回可用内容，可稍后单源重试。' };
  }
  if (status === 401 || status === 403) {
    return {
      access: isJavDb ? 'login' : 'blocked',
      message: isJavDb
        ? `JavDB 返回 HTTP ${status}（要求登录或账号无权访问），未读取到内容。`
        : `公开来源返回 HTTP ${status}（可能被限流或屏蔽），本次未返回内容。`,
    };
  }
  if (status === 429) return { access: 'blocked', message: '请求过于频繁（HTTP 429），请稍后再试。' };
  if (status >= 400) return { access: 'error', message: `请求失败：HTTP ${status}` };
  return { access: 'ok' };
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
}

/** Same-origin JavDB reads use native fetch with the user's own cookies. XHR header only for fragment endpoints. */
async function fetchSameOrigin(url: URL, signal?: AbortSignal, xhr = false): Promise<HttpResult> {
  const response = await fetch(url.href, {
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'follow',
    signal,
    ...(xhr ? { headers: { 'X-Requested-With': 'XMLHttpRequest' } } : {}),
  });
  const text = await response.text();
  const finalUrl = response.url || url.href;
  const { access, message } = classifyAccess(response.status, finalUrl, text, true);
  return { status: response.status, text, finalUrl, access, message };
}

/** Cross-origin reads go through GM_xmlhttpRequest only for exact @connect hosts. */
function fetchExternal(url: URL, signal?: AbortSignal): Promise<HttpResult> {
  if (!EXTERNAL_HOSTS.has(url.hostname)) {
    return Promise.resolve({
      status: 0,
      text: '',
      finalUrl: url.href,
      access: 'error',
      message: `来源 ${url.hostname} 不在脚本声明的白名单中，已拒绝请求。`,
    });
  }
  return new Promise<HttpResult>((resolve) => {
    if (signal?.aborted) {
      resolve({ status: 0, text: '', finalUrl: url.href, access: 'error', message: '请求已取消' });
      return;
    }
    let settled = false;
    const finish = (result: HttpResult) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };
    const onAbort = () => {
      if (settled) return;
      const current = handle;
      finish({ status: 0, text: '', finalUrl: url.href, access: 'error', message: '请求已取消' });
      current?.abort?.();
    };
    let handle: GmXhrHandle | void;
    try {
      handle = GM_xmlhttpRequest({
        method: 'GET',
        url: url.href,
        timeout: 20000,
        anonymous: true,
        onload: (res) => {
          const rawFinalUrl = typeof res.finalUrl === 'string' && res.finalUrl ? res.finalUrl : url.href;
          const finalUrl = parseSafeHttpUrl(rawFinalUrl);
          if (!finalUrl || !EXTERNAL_HOSTS.has(finalUrl.hostname)) {
            finish({
              status: res.status,
              text: '',
              finalUrl: url.href,
              access: 'error',
              message: '公开来源跳转到非白名单精确域名或非法协议，已丢弃响应数据。',
            });
            return;
          }
          const responseText = typeof res.responseText === 'string' ? res.responseText : '';
          const { access, message } = classifyAccess(res.status, finalUrl.href, responseText, false);
          finish({ status: res.status, text: responseText, finalUrl: finalUrl.href, access, message });
        },
        onerror: (res) => finish({
          status: res.status ?? 0,
          text: '',
          finalUrl: url.href,
          access: 'error',
          message: `公开来源连接失败${res.error ? `（${res.error}）` : ''}。`,
        }),
        ontimeout: () => finish({ status: 0, text: '', finalUrl: url.href, access: 'error', message: '公开来源请求超时。' }),
        onabort: () => finish({ status: 0, text: '', finalUrl: url.href, access: 'error', message: '请求已取消' }),
      });
    } catch {
      finish({ status: 0, text: '', finalUrl: url.href, access: 'error', message: 'GM_xmlhttpRequest 不可用，无法访问公开来源。' });
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
}

export interface GetTextOptions {
  /** Send X-Requested-With: XMLHttpRequest for known partial/fragment endpoints only. */
  xhr?: boolean;
}

export async function getText(rawUrl: string, signal?: AbortSignal, options?: GetTextOptions): Promise<HttpResult> {
  const url = parseSafeHttpUrl(rawUrl);
  if (!url) {
    return { status: 0, text: '', finalUrl: rawUrl, access: 'error', message: 'URL 无效或协议不被允许（仅 http/https）。' };
  }
  if (typeof location !== 'undefined' && url.origin === location.origin && JAVDB_HOSTS.has(location.hostname)) {
    try {
      return await fetchSameOrigin(url, signal, options?.xhr === true);
    } catch (err) {
      if (isAbortError(err)) return { status: 0, text: '', finalUrl: url.href, access: 'error', message: '请求已取消' };
      return { status: 0, text: '', finalUrl: url.href, access: 'error', message: 'JavDB 同源请求失败，请检查网络或重试。' };
    }
  }
  if (EXTERNAL_HOSTS.has(url.hostname)) return fetchExternal(url, signal);
  return {
    status: 0,
    text: '',
    finalUrl: url.href,
    access: 'error',
    message: `域名 ${url.hostname} 不在允许访问列表中，已拒绝请求。`,
  };
}
