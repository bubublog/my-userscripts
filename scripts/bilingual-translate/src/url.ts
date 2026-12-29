export type ProviderType = 'openai' | 'deeplx';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost']);
const KEY_TOKEN = 'btkeyplaceholdersentinel';

export interface EndpointScope {
  url: URL;
  origin: string;
  /** Normalized pathname with `{key}` restored and trailing slashes stripped (except root). */
  pathname: string;
  /** `origin + pathname` used for credential isolation decisions. */
  originPath: string;
}

export function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

export function normalizePathname(pathname: string): string {
  const restored = pathname.replace(/%7Bkey%7D/gi, '{key}').replace(new RegExp(KEY_TOKEN, 'g'), '{key}');
  const stripped = restored.replace(/\/+$/, '');
  return stripped || '/';
}

/**
 * Parse and validate an API endpoint URL.
 * - Rejects userinfo (username/password) and `#hash`.
 * - Allows `http:` only for exact `127.0.0.1` or `localhost`; remote hosts must use `https:`.
 * - `{key}` placeholder is allowed in pathname for DeepLX profiles.
 */
export function getEndpointScope(raw: unknown): EndpointScope | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = trimmed
    .replace(/\{key\}/g, KEY_TOKEN)
    .replace(/%7Bkey%7D/gi, KEY_TOKEN);
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password || url.hash) return null;
    if (!url.hostname || url.hostname.includes(KEY_TOKEN) || url.hostname.includes('%')) return null;
    if (url.protocol === 'http:' && !isLoopbackHostname(url.hostname)) return null;
    url.pathname = url.pathname.replace(new RegExp(KEY_TOKEN, 'g'), '{key}');
    url.search = url.search.replace(new RegExp(KEY_TOKEN, 'g'), '{key}');
    const pathname = normalizePathname(url.pathname);
    return {
      url,
      origin: url.origin,
      pathname,
      originPath: `${url.origin}${pathname}`,
    };
  } catch {
    return null;
  }
}

export interface EndpointValidationResult {
  ok: boolean;
  url?: string;
  error?: string;
}

/**
 * Strict endpoint validation for OpenAI-compatible and DeepLX profiles.
 * Remote non-loopback hosts must use https; loopback may use http or https.
 */
export function validateEndpointUrl(raw: string, type: ProviderType): EndpointValidationResult {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) {
    return { ok: false, error: '请填写 Endpoint 地址' };
  }
  const scope = getEndpointScope(trimmed);
  if (!scope) {
    return {
      ok: false,
      error: 'Endpoint 无效或存在安全隐患：仅支持 http/https，禁止用户名密码与 # 锚点，非回环远端必须使用 https://',
    };
  }
  if (type === 'openai' && (scope.pathname.includes('{key}') || scope.url.href.includes('{key}'))) {
    return { ok: false, error: 'OpenAI 兼容接口不支持 {key} 路径占位符，请仅在 DeepLX 中使用' };
  }
  const href = scope.url.href;
  return { ok: true, url: href };
}

/**
 * Fingerprint safe for in-memory cache keys and logs: never contains query strings,
 * path-embedded tokens or API keys.
 */
export function safeEndpointFingerprint(raw: string): string {
  const scope = getEndpointScope(raw);
  if (!scope) return 'invalid';
  return `${scope.origin}|${scope.pathname.length}|${hashString(scope.pathname + scope.url.search)}`;
}

export interface DeeplxResolvedUrl {
  url: string;
  useBearer: boolean;
}

/**
 * DeepLX supports two authentication styles:
 * A) `Authorization: Bearer <apiKey>` when endpoint has no `{key}` and apiKey is non-empty;
 * B) `{key}` path/query placeholder injection (`encodeURIComponent(apiKey)`, no Bearer header),
 *    or a complete URL containing its own token with `apiKey` left blank.
 */
export function resolveDeeplxRequestUrl(endpoint: string, apiKey: string): DeeplxResolvedUrl {
  const scope = getEndpointScope(endpoint);
  if (!scope) {
    throw new Error('DeepLX Endpoint 无效：仅支持 http/https（非回环须 https），禁止 userinfo 与 # 锚点');
  }
  const rawUrl = scope.url.href;
  const hasPlaceholder = /\{key\}|%7Bkey%7D/i.test(rawUrl);
  const trimmedKey = (apiKey ?? '').trim();
  if (hasPlaceholder) {
    if (!trimmedKey) {
      throw new Error('Endpoint 包含 {key} 占位符，请填写 apiKey');
    }
    const injected = rawUrl
      .replace(/%7Bkey%7D/gi, () => encodeURIComponent(trimmedKey))
      .replace(/\{key\}/g, () => encodeURIComponent(trimmedKey));
    return { url: injected, useBearer: false };
  }
  return { url: rawUrl, useBearer: trimmedKey.length > 0 };
}

const COMMON_PATH_SEGMENTS = new Set([
  'translate', 'api', 'v1', 'v2', 'v3', 'deeplx', 'json', 'rpc', 'free', 'pro', 'web', 'app',
  'service', 'services', 'rest', 'completions', 'chat', 'v1beta',
]);

function decodeSegmentSafe(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** True when a non-placeholder path segment looks like an embedded credential/token. */
export function isTokenLikePathSegment(segment: string, prevSegment = ''): boolean {
  const decoded = decodeSegmentSafe(segment).trim();
  if (!decoded || decoded === '{key}' || COMMON_PATH_SEGMENTS.has(decoded.toLowerCase())) return false;
  const prevDecoded = decodeSegmentSafe(prevSegment).toLowerCase();
  if (prevDecoded === 'key' || prevDecoded === 'token' || prevDecoded === 'auth') return decoded.length >= 3;
  if (decoded.length >= 14) return true;
  if (/^[0-9a-f]{8,}$/i.test(decoded)) return true;
  if (decoded.length >= 6 && /\d/.test(decoded) && /[a-zA-Z]/.test(decoded)) return true;
  return false;
}

export interface MaskedEndpointDisplay {
  /** Safe human-readable string for placeholder / status display (never contains raw tokens). */
  masked: string;
  /** True if query parameters or path tokens were masked and the input must be hidden from `.value`. */
  sensitive: boolean;
}

/**
 * Produces a redacted display string for DeepLX (or query-bearing) endpoints containing path tokens
 * or query strings. Safe placeholders like `{key}` remain visible for configuration guidance.
 */
export function maskEndpointForDisplay(raw: string): MaskedEndpointDisplay {
  const scope = getEndpointScope(raw);
  if (!scope) {
    return {
      masked: typeof raw === 'string' && raw.trim() ? '[端点地址格式待修正（含敏感参数或无效字符）]' : '',
      sensitive: Boolean(typeof raw === 'string' && raw.trim()),
    };
  }
  const segments = scope.url.pathname.split('/');
  let pathSensitive = false;
  const maskedSegments = segments.map((seg, idx) => {
    if (!seg) return seg;
    const prev = idx > 0 ? segments[idx - 1]! : '';
    if (isTokenLikePathSegment(seg, prev)) {
      pathSensitive = true;
      return '***';
    }
    if (decodeSegmentSafe(seg) === '{key}') return '{key}';
    return seg;
  });
  const maskedPath = maskedSegments.join('/') || '/';
  const hasQuery = Boolean(scope.url.search && scope.url.search !== '?');
  const sensitive = pathSensitive || hasQuery;
  const masked = `${scope.origin}${maskedPath}${hasQuery ? '?***（查询参数已隐藏）' : ''}`;
  return { masked, sensitive };
}

/** Form draft endpoint rule: untouched masked input preserves saved endpoint verbatim. */
export function resolveEndpointFormValue(inputValue: string, savedEndpoint: string, endpointDirty: boolean): string {
  return endpointDirty ? inputValue.trim() : savedEndpoint;
}

/** Pure non-cryptographic FNV-1a hex hash (sufficient for prompt/endpoint fingerprints & cache keys). */
export function hashString(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function isSafeExternalHttpUrl(href: string): boolean {
  try {
    const u = new URL(href);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}
