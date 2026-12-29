// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { findMatchingRule, REDIRECT_RULES, type RedirectRule } from './rules.ts';

const ASCII_CONTROL_RE = /[\u0000-\u001F\u007F]/;

export function sanitizeHttpUrl(raw: string): string | null {
  let candidate = raw.trim();
  if (!candidate || ASCII_CONTROL_RE.test(candidate)) return null;

  for (let i = 0; i < 2 && /^https?%3a/i.test(candidate); i++) {
    try {
      candidate = decodeURIComponent(candidate).trim();
    } catch {
      return null;
    }
    if (!candidate || ASCII_CONTROL_RE.test(candidate)) return null;
  }

  if (!/^https?:\/\//i.test(candidate)) return null;

  try {
    const url = new URL(candidate);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.href;
  } catch {
    return null;
  }
}

const SIGNATURE_PARAMS = new Set([
  'signature',
  'sig',
  'sign',
  'x-amz-signature',
  'ossaccesskeyid',
  'q-signature',
]);

const GLOBAL_TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
  'gclid',
  'fbclid',
  'yclid',
  'mc_cid',
  'mc_eid',
  'igshid',
]);

const BILIBILI_TRACKING_PARAMS = new Set([
  'spm_id_from',
  'vd_source',
  'from_spmid',
  'share_source',
  'share_medium',
  'share_plat',
  'share_session_id',
  'share_tag',
  'unique_k',
]);

const YOUTUBE_TRACKING_PARAMS = new Set(['si', 'feature', 'pp']);
const NETEASE_MUSIC_TRACKING_PARAMS = new Set(['userid', 'uct2']);

function matchesSite(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

function isRemovableTrackingParam(lowerName: string, hostname: string): boolean {
  if (GLOBAL_TRACKING_PARAMS.has(lowerName)) return true;
  if (matchesSite(hostname, 'bilibili.com') && BILIBILI_TRACKING_PARAMS.has(lowerName)) {
    return true;
  }
  if (
    (matchesSite(hostname, 'youtube.com') || matchesSite(hostname, 'youtu.be')) &&
    YOUTUBE_TRACKING_PARAMS.has(lowerName)
  ) {
    return true;
  }
  if (
    matchesSite(hostname, 'music.163.com') &&
    NETEASE_MUSIC_TRACKING_PARAMS.has(lowerName)
  ) {
    return true;
  }
  return false;
}

export function stripTrackingParams(href: string): string {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return href;
  }

  const names = Array.from(url.searchParams.keys());
  if (names.some((name) => SIGNATURE_PARAMS.has(name.toLowerCase()))) return href;

  const hostname = url.hostname.toLowerCase();
  const toDelete = names.filter((name) => isRemovableTrackingParam(name.toLowerCase(), hostname));
  if (toDelete.length === 0) return href;

  for (const name of new Set(toDelete)) url.searchParams.delete(name);
  return url.href;
}

function normalizeHref(href: string): string | null {
  try {
    return new URL(href).href;
  } catch {
    return null;
  }
}

export function resolveDirectUrl(
  currentHref: string,
  rules: readonly RedirectRule[] = REDIRECT_RULES,
  maxDepth = 3,
): string | null {
  const initialNormalized = normalizeHref(currentHref);
  if (initialNormalized === null || maxDepth <= 0) return null;

  const visited = new Set<string>([initialNormalized]);
  let current = initialNormalized;

  for (let depth = 0; ; depth++) {
    let currentUrl: URL;
    try {
      currentUrl = new URL(current);
    } catch {
      return null;
    }
    const rule = findMatchingRule(currentUrl, rules);
    if (!rule) return null;

    let next: string | null = null;
    for (const param of rule.queryParams) {
      const rawValue = currentUrl.searchParams.get(param);
      if (rawValue === null) continue;
      const sanitized = sanitizeHttpUrl(rawValue);
      if (sanitized !== null) {
        next = sanitized;
        break;
      }
    }
    if (next === null && rule.allowRawQuery) {
      const rawQuery = currentUrl.search.startsWith('?') ? currentUrl.search.slice(1) : '';
      if (rawQuery) next = sanitizeHttpUrl(rawQuery);
    }
    if (next === null) return null;

    const nextNormalized = normalizeHref(next);
    if (nextNormalized === null || nextNormalized === initialNormalized) return null;

    let nextMatchesRule = false;
    try {
      nextMatchesRule = findMatchingRule(new URL(nextNormalized), rules) !== undefined;
    } catch {
      return null;
    }

    if (!nextMatchesRule) {
      if (depth + 1 > maxDepth) return null;
      const cleaned = stripTrackingParams(nextNormalized);
      if (cleaned === initialNormalized || visited.has(cleaned)) return null;
      return cleaned;
    }

    if (depth + 1 >= maxDepth) return null;
    if (visited.has(nextNormalized)) return null;
    visited.add(nextNormalized);
    current = nextNormalized;
  }
}

function isExcludedDomHost(
  targetUrl: URL,
  currentUrl: URL | null,
  excludeHosts?: readonly string[],
): boolean {
  const targetHost = targetUrl.hostname.toLowerCase();
  if (currentUrl && targetHost === currentUrl.hostname.toLowerCase()) return true;
  if (!excludeHosts) return false;
  return excludeHosts.some((host) => {
    const normalized = host.toLowerCase();
    return targetHost === normalized || targetHost.endsWith(`.${normalized}`);
  });
}

export function extractUrlFromDom(
  doc: Pick<Document, 'querySelectorAll'>,
  rule: RedirectRule,
  currentHref: string,
): string | null {
  let currentUrl: URL | null = null;
  try {
    currentUrl = new URL(currentHref);
  } catch {
    currentUrl = null;
  }
  const currentNormalized = currentUrl?.href ?? null;
  for (const selector of rule.domSelectors ?? []) {
    let elements: NodeListOf<Element>;
    try {
      elements = doc.querySelectorAll(selector);
    } catch {
      continue;
    }
    for (const el of Array.from(elements)) {
      const hrefAttr = el.getAttribute('href');
      const candidateRaw = hrefAttr !== null && hrefAttr.trim() !== '' ? hrefAttr : el.textContent ?? '';
      const candidate = sanitizeHttpUrl(candidateRaw);
      if (candidate === null) continue;
      let candidateUrl: URL;
      try {
        candidateUrl = new URL(candidate);
      } catch {
        continue;
      }
      if (candidateUrl.href === currentNormalized) continue;

      const nested = findMatchingRule(candidateUrl, REDIRECT_RULES);
      if (nested) {
        const unwrapped = resolveDirectUrl(candidate);
        if (unwrapped === null) continue;
        let unwrappedUrl: URL;
        try {
          unwrappedUrl = new URL(unwrapped);
        } catch {
          continue;
        }
        if (
          unwrappedUrl.href === currentNormalized ||
          isExcludedDomHost(unwrappedUrl, currentUrl, rule.domExcludeHosts)
        ) {
          continue;
        }
        return stripTrackingParams(unwrapped);
      }

      if (isExcludedDomHost(candidateUrl, currentUrl, rule.domExcludeHosts)) continue;
      const cleaned = stripTrackingParams(candidate);
      if (cleaned === currentNormalized) continue;
      return cleaned;
    }
  }
  return null;
}
