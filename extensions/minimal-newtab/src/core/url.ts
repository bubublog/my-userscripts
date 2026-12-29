export const MAX_URL_LENGTH = 2048;
export const MAX_ICON_DATA_URL_LENGTH = 200_000;

export type UrlValidation = { ok: true; url: string } | { ok: false; error: string };

const FORBIDDEN_URL_CHARS = /[\u0000-\u0020\u007f]/;

/**
 * Strictly validate an absolute http/https URL without userinfo.
 * Returns the WHATWG canonical serialization (u.href) on success.
 */
export function validateHttpUrl(raw: unknown): UrlValidation {
  if (typeof raw !== 'string') return { ok: false, error: '网址必须是字符串' };
  const trimmed = raw.trim();
  if (trimmed === '') return { ok: false, error: '网址不能为空' };
  if (trimmed.length > MAX_URL_LENGTH) return { ok: false, error: '网址过长' };
  if (FORBIDDEN_URL_CHARS.test(trimmed)) return { ok: false, error: '网址不能包含空白或控制字符' };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: '网址格式无效，请输入以 http:// 或 https:// 开头的完整地址' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: '仅支持 http 与 https 协议' };
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return { ok: false, error: '网址不能包含用户名或密码（userinfo）' };
  }
  if (parsed.hostname === '') return { ok: false, error: '网址缺少有效域名' };
  return { ok: true, url: parsed.href };
}

export function isSafeHttpUrl(raw: unknown): raw is string {
  return validateHttpUrl(raw).ok;
}

/** Canonical key used for de-duplication: WHATWG href, preserving query and hash. */
export function canonicalUrlKey(raw: string): string {
  return new URL(raw).href;
}

export type TemplateValidation = { ok: true; template: string } | { ok: false; error: string };

/**
 * Validate a search engine template. Supports either a `%s` placeholder
 * (outside the authority/host section) or appending the encoded query to the end.
 */
export function validateSearchTemplate(raw: unknown): TemplateValidation {
  if (typeof raw !== 'string') return { ok: false, error: '搜索模板必须是字符串' };
  const trimmed = raw.trim();
  if (trimmed === '') return { ok: false, error: '搜索模板不能为空' };
  if (trimmed.length > MAX_URL_LENGTH) return { ok: false, error: '搜索模板过长' };
  if (FORBIDDEN_URL_CHARS.test(trimmed)) return { ok: false, error: '搜索模板不能包含空白或控制字符' };

  const schemeIndex = trimmed.indexOf('://');
  if (schemeIndex === -1) return { ok: false, error: '搜索模板必须是完整的 http/https 地址' };
  const authorityStart = schemeIndex + 3;
  const rest = trimmed.slice(authorityStart);
  const slashOffset = rest.search(/[/?#]/);
  const authorityEnd = slashOffset === -1 ? trimmed.length : authorityStart + slashOffset;

  const placeholderIndex = trimmed.indexOf('%s');
  if (placeholderIndex !== -1 && placeholderIndex < authorityEnd) {
    return { ok: false, error: '占位符 %s 不能位于域名部分' };
  }
  if (trimmed.slice(0, authorityEnd).includes('%s')) {
    return { ok: false, error: '占位符 %s 不能位于域名部分' };
  }

  const probe = trimmed.split('%s').join('test');
  const validated = validateHttpUrl(probe);
  if (!validated.ok) return { ok: false, error: validated.error };
  return { ok: true, template: trimmed };
}

/** Replace unpaired UTF-16 surrogates so encodeURIComponent never throws. */
export function toWellFormed(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = input.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += input[i]! + input[i + 1]!;
        i += 1;
      } else {
        out += '\ufffd';
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      out += '\ufffd';
    } else {
      out += input[i]!;
    }
  }
  return out;
}

/**
 * Build the final search URL. `%s` placeholders are replaced with
 * encodeURIComponent(query); without `%s`, the encoded query is appended at the end.
 */
export function buildSearchUrl(template: string, query: string): string {
  const encoded = encodeURIComponent(toWellFormed(query));
  if (template.includes('%s')) {
    return template.split('%s').join(encoded);
  }
  return template + encoded;
}

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export function isValidHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR_RE.test(value.trim());
}

/** Normalize a valid hex color to lowercase 6-digit form; returns null when invalid. */
export function normalizeHexColor(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!HEX_COLOR_RE.test(trimmed)) return null;
  const hex = trimmed.slice(1).toLowerCase();
  if (hex.length === 3) {
    return `#${hex[0]!}${hex[0]!}${hex[1]!}${hex[1]!}${hex[2]!}${hex[2]!}`;
  }
  return `#${hex}`;
}

const ICON_DATA_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export function sanitizeIconDataUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  if (value.length > MAX_ICON_DATA_URL_LENGTH) return undefined;
  return ICON_DATA_RE.test(value) ? value : undefined;
}

export function hostnameFromUrl(raw: string): string {
  try {
    return new URL(raw).hostname;
  } catch {
    return '';
  }
}

/**
 * Build a chrome-extension favicon API URL using chrome.runtime.getURL('/_favicon/').
 * Never points at third-party remote icon services.
 */
export function buildFaviconUrl(extensionFaviconBase: string, pageUrl: string, size = 64): string | null {
  const validated = validateHttpUrl(pageUrl);
  if (!validated.ok) return null;
  try {
    const base = new URL(extensionFaviconBase);
    base.searchParams.set('pageUrl', validated.url);
    base.searchParams.set('size', String(size));
    return base.href;
  } catch {
    return null;
  }
}

/** Strip control characters and trim to a bounded length. */
export function cleanText(raw: unknown, fallback: string, maxLength: number): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (cleaned === '') return fallback;
  return cleaned.slice(0, maxLength);
}
