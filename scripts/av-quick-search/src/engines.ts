import type { AvCodeKind } from './matcher';

export type EngineId =
  | 'javbus'
  | 'javdb'
  | 'javlibrary'
  | 'javmenu'
  | 'missav'
  | 'btsow'
  | 'fc2hub';

export interface SearchEngine {
  id: EngineId;
  label: string;
  kinds: readonly AvCodeKind[];
  buildUrl(code: string): string | null;
}

/**
 * Parse and return an absolute URL only when it uses http: or https:.
 * Rejects javascript:, data:, vbscript:, control characters, and malformed URLs.
 */
export function toSafeHttpUrl(raw: string | null | undefined, base?: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  if (/^(?:javascript|data|vbscript|file|blob|about):/i.test(trimmed)) return null;
  try {
    const url = base ? new URL(trimmed, base) : new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.href;
  } catch {
    return null;
  }
}

/**
 * Build a search URL on a given http(s) base origin with `?q=<code>` (or custom param).
 * Returns null if the base URL is not http/https.
 */
export function buildSearchUrl(baseUrl: string, code: string, param = 'q'): string | null {
  const safe = toSafeHttpUrl(baseUrl);
  if (!safe) return null;
  try {
    const url = new URL(safe);
    url.searchParams.set(param, code);
    return toSafeHttpUrl(url.href);
  } catch {
    return null;
  }
}

function fixedUrl(raw: string): string | null {
  return toSafeHttpUrl(raw);
}

function pathUrl(origin: string, segment: string, query?: Record<string, string>): string | null {
  const base = toSafeHttpUrl(origin);
  if (!base) return null;
  try {
    const url = new URL(`${origin.replace(/\/+$/, '')}/${segment}`);
    for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v);
    return toSafeHttpUrl(url.href);
  } catch {
    return null;
  }
}

export const ENGINES: readonly SearchEngine[] = [
  {
    id: 'javbus',
    label: 'JavBus',
    kinds: ['regular', 'uncensored', 'amateur'],
    buildUrl: (code) => pathUrl('https://www.javbus.com', `search/${encodeURIComponent(code)}`),
  },
  {
    id: 'javdb',
    label: 'JavDB',
    kinds: ['regular', 'uncensored', 'fc2', 'amateur'],
    buildUrl: (code) => addFAll(code),
  },
  {
    id: 'javlibrary',
    label: 'JavLibrary',
    kinds: ['regular'],
    buildUrl: (code) => pathUrl('https://www.javlibrary.com', 'en/vl_searchbyid.php', { keyword: code }),
  },
  {
    id: 'javmenu',
    label: 'JavMenu',
    kinds: ['regular', 'uncensored', 'amateur', 'fc2'],
    buildUrl: (code) => pathUrl('https://javmenu.com', `search/${encodeURIComponent(code)}`),
  },
  {
    id: 'missav',
    label: 'MissAV',
    kinds: ['regular', 'uncensored', 'amateur', 'fc2'],
    buildUrl: (code) => pathUrl('https://missav.com', `search/${encodeURIComponent(code)}`),
  },
  {
    id: 'btsow',
    label: 'BTSOW',
    kinds: ['regular', 'uncensored', 'amateur', 'fc2'],
    buildUrl: (code) => pathUrl('https://btsow.com', `search/${encodeURIComponent(code)}`),
  },
  {
    id: 'fc2hub',
    label: 'FC2Hub',
    kinds: ['fc2'],
    buildUrl: (code) => buildSearchUrl('https://fc2hub.com/search', code, 'kw'),
  },
];

function addFAll(code: string): string | null {
  try {
    const url = new URL('https://javdb.com/search');
    url.searchParams.set('q', code);
    url.searchParams.set('f', 'all');
    return toSafeHttpUrl(url.href);
  } catch {
    return null;
  }
}

const ENGINE_BY_ID = new Map<EngineId, SearchEngine>(ENGINES.map((e) => [e.id, e]));

/** Preferred engine display order per category. */
const KIND_ORDER: Record<AvCodeKind, EngineId[]> = {
  regular: ['javbus', 'javdb', 'javlibrary', 'javmenu', 'missav', 'btsow', 'fc2hub'],
  uncensored: ['javbus', 'javdb', 'missav', 'javmenu', 'btsow'],
  amateur: ['javbus', 'javdb', 'javmenu', 'missav', 'btsow'],
  fc2: ['fc2hub', 'javdb', 'missav', 'javmenu', 'btsow'],
};

export function getEnginesForKind(kind: AvCodeKind): SearchEngine[] {
  const preferred = KIND_ORDER[kind] ?? KIND_ORDER.regular;
  const result: SearchEngine[] = [];
  for (const id of preferred) {
    const engine = ENGINE_BY_ID.get(id);
    if (engine && engine.kinds.includes(kind)) result.push(engine);
  }
  return result;
}

export function buildEngineSearchUrl(engineId: string, code: string): string | null {
  const engine = ENGINE_BY_ID.get(engineId as EngineId);
  if (!engine) return null;
  const url = engine.buildUrl(code);
  return fixedUrl(url ?? '');
}
