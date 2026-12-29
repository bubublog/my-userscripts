// @ts-expect-error -- node --test requires explicit .ts extensions
import { hashString, safeEndpointFingerprint, type ProviderType } from './url.ts';

export type Direction = 'en->zh' | 'zh->en';

/**
 * Heuristic Chinese <-> English direction detection.
 * Counts Han ideographs vs. Latin letters; a single Chinese character carries more semantic
 * weight, so `2 * cjk > latin` selects `zh->en`, otherwise `en->zh`.
 */
export function detectDirection(text: string): Direction {
  if (typeof text !== 'string') return 'en->zh';
  const cjk = (text.match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  if (cjk > 0 && (latin === 0 || cjk * 2 > latin)) return 'zh->en';
  return 'en->zh';
}

export function reverseDirection(dir: Direction): Direction {
  return dir === 'en->zh' ? 'zh->en' : 'en->zh';
}

export function directionLangs(dir: Direction): { source: 'EN' | 'ZH'; target: 'EN' | 'ZH' } {
  return dir === 'en->zh'
    ? { source: 'EN', target: 'ZH' }
    : { source: 'ZH', target: 'EN' };
}

export function directionLabel(dir: Direction): string {
  return dir === 'en->zh' ? 'EN → ZH' : 'ZH → EN';
}

export function normalizeSourceText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function promptHash(prompt: string): string {
  return hashString(normalizeSourceText(prompt));
}

export interface CacheKeyParts {
  profileId: string;
  type: ProviderType;
  endpoint: string;
  model: string;
  systemPrompt: string;
  sourceLang: string;
  targetLang: string;
  text: string;
}

/**
 * In-memory cache key: never includes apiKey or raw query tokens (safeEndpointFingerprint strips query).
 */
export function buildCacheKey(parts: CacheKeyParts): string {
  return [
    parts.profileId,
    parts.type,
    safeEndpointFingerprint(parts.endpoint),
    parts.model,
    promptHash(parts.systemPrompt),
    parts.sourceLang,
    parts.targetLang,
    normalizeSourceText(parts.text),
  ].join('|');
}
