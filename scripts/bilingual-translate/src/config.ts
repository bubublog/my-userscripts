// @ts-expect-error -- node --test requires explicit .ts extensions
import { getEndpointScope, type ProviderType } from './url.ts';

export const CONFIG_STORAGE_KEY = 'bilingual-translate:config:v1';
export const CURRENT_CONFIG_VERSION = 1;

export const DEFAULT_MAGPIE_ENDPOINT = 'http://127.0.0.1:3425/v1/chat/completions';
export const DEFAULT_MAGPIE_MODEL = 'group/eq-kimi-flash';
export const MAGPIE_MODEL_PRESETS = ['group/eq-kimi-flash', 'group/pi-fast', 'group/eq-ds-flash'] as const;

export const DEFAULT_SYSTEM_PROMPT =
  '你是一位专业翻译引擎。请准确、自然地进行中英互译（按指定源语言与目标语言），忠实保留原意、语气、格式与专有名词。严禁输出解释、注释、音标、备选译法或包裹译文的引号，仅输出译文本身。';

export interface TranslationProfile {
  id: string;
  name: string;
  type: ProviderType;
  endpoint: string;
  model: string;
  apiKey: string;
  stream: boolean;
  systemPrompt: string;
}

export interface BtConfig {
  configVersion: 1;
  activeProfileId: string;
  profiles: TranslationProfile[];
}

export interface ProfileDraft {
  id?: string;
  name: string;
  type: ProviderType;
  endpoint: string;
  model: string;
  /** Newly typed API key; empty string means "keep existing" unless endpoint/type changed or clearApiKey. */
  apiKey: string;
  stream: boolean;
  systemPrompt: string;
  clearApiKey?: boolean;
}

function defaultMagpieProfile(): TranslationProfile {
  return {
    id: 'magpie-default',
    name: '本机 Magpie',
    type: 'openai',
    endpoint: DEFAULT_MAGPIE_ENDPOINT,
    model: DEFAULT_MAGPIE_MODEL,
    apiKey: '',
    stream: true,
    systemPrompt: DEFAULT_SYSTEM_PROMPT,
  };
}

function defaultDeeplxProfile(): TranslationProfile {
  return {
    id: 'deeplx-custom',
    name: '自配 DeepLX',
    type: 'deeplx',
    endpoint: '',
    model: '',
    apiKey: '',
    stream: false,
    systemPrompt: DEFAULT_SYSTEM_PROMPT,
  };
}

export function createDefaultProfiles(): TranslationProfile[] {
  return [defaultMagpieProfile(), defaultDeeplxProfile()];
}

export const DEFAULT_CONFIG: Readonly<BtConfig> = Object.freeze({
  configVersion: CURRENT_CONFIG_VERSION,
  activeProfileId: 'magpie-default',
  profiles: createDefaultProfiles(),
});

const PROFILE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const MAX_PROFILES = 20;

function sanitizeProfile(input: unknown, index: number, usedIds: Set<string>): TranslationProfile | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  const type: ProviderType = raw.type === 'deeplx' ? 'deeplx' : 'openai';
  const fallback = type === 'deeplx' ? defaultDeeplxProfile() : defaultMagpieProfile();

  let id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!PROFILE_ID_RE.test(id)) id = `${type}-${index + 1}`;
  if (usedIds.has(id)) {
    let suffix = 2;
    const base = id.slice(0, 56);
    while (usedIds.has(`${base}-${suffix}`)) suffix++;
    id = `${base}-${suffix}`;
  }
  usedIds.add(id);

  const systemPrompt = typeof raw.systemPrompt === 'string' && raw.systemPrompt.trim()
    ? raw.systemPrompt.trim().slice(0, 8000)
    : DEFAULT_SYSTEM_PROMPT;

  return {
    id,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 60) : fallback.name,
    type,
    endpoint: typeof raw.endpoint === 'string' ? raw.endpoint.trim().slice(0, 2000) : fallback.endpoint,
    model: typeof raw.model === 'string' ? raw.model.trim().slice(0, 200) : fallback.model,
    apiKey: typeof raw.apiKey === 'string' ? raw.apiKey.trim().slice(0, 500) : '',
    stream: type === 'deeplx' ? false : typeof raw.stream === 'boolean' ? raw.stream : fallback.stream,
    systemPrompt,
  };
}

export function sanitizeConfig(input: unknown): BtConfig {
  const raw: Record<string, unknown> =
    input && typeof input === 'object' && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};

  const usedIds = new Set<string>();
  const profiles: TranslationProfile[] = [];
  if (Array.isArray(raw.profiles)) {
    for (let i = 0; i < raw.profiles.length && profiles.length < MAX_PROFILES; i++) {
      const clean = sanitizeProfile(raw.profiles[i], i, usedIds);
      if (clean) profiles.push(clean);
    }
  }
  if (profiles.length === 0) {
    profiles.push(...createDefaultProfiles());
  }

  const requestedActive = typeof raw.activeProfileId === 'string' ? raw.activeProfileId : '';
  const activeProfileId = profiles.some((p) => p.id === requestedActive)
    ? requestedActive
    : profiles[0]!.id;

  return {
    configVersion: CURRENT_CONFIG_VERSION,
    activeProfileId,
    profiles,
  };
}

export function loadConfig(): BtConfig {
  try {
    if (typeof GM_getValue === 'function') {
      const stored = GM_getValue<unknown>(CONFIG_STORAGE_KEY, null);
      if (stored !== null && stored !== undefined) return sanitizeConfig(stored);
    }
  } catch {
    // Fall back to defaults when GM storage is unavailable.
  }
  return sanitizeConfig(DEFAULT_CONFIG);
}

export function saveConfig(config: BtConfig): BtConfig {
  const clean = sanitizeConfig(config);
  if (typeof GM_setValue === 'function') {
    GM_setValue(CONFIG_STORAGE_KEY, clean);
  }
  return clean;
}

export function getActiveProfile(config: BtConfig): TranslationProfile {
  return config.profiles.find((p) => p.id === config.activeProfileId) ?? config.profiles[0]!;
}

/**
 * Pure profile upsert implementing credential isolation:
 * - If `type` or `origin + normalizedPathname` changed vs. existing profile, old `apiKey` is wiped
 *   unless a brand-new `apiKey` is supplied in this same draft.
 * - On unchanged endpoint/type: blank `apiKey` keeps old key; `clearApiKey: true` explicitly clears it.
 */
export function upsertProfile(
  config: BtConfig,
  draft: ProfileDraft,
): { config: BtConfig; profile: TranslationProfile } {
  const existing = draft.id ? config.profiles.find((p) => p.id === draft.id) : undefined;
  const nextId = existing?.id ?? uniqueProfileId(config.profiles, draft.type);

  let apiKey = '';
  if (existing) {
    const prevScope = getEndpointScope(existing.endpoint);
    const nextScope = getEndpointScope(draft.endpoint);
    const scopeChanged =
      existing.type !== draft.type ||
      (prevScope && nextScope ? prevScope.originPath !== nextScope.originPath : existing.endpoint.trim() !== draft.endpoint.trim());

    if (draft.clearApiKey) {
      apiKey = '';
    } else if (draft.apiKey.trim()) {
      apiKey = draft.apiKey.trim();
    } else if (!scopeChanged) {
      apiKey = existing.apiKey;
    }
  } else if (!draft.clearApiKey && draft.apiKey.trim()) {
    apiKey = draft.apiKey.trim();
  }

  const cleanDraft = sanitizeProfile(
    { ...draft, id: nextId, apiKey },
    config.profiles.length,
    new Set(config.profiles.filter((p) => p.id !== nextId).map((p) => p.id)),
  )!;
  cleanDraft.apiKey = apiKey;

  const profiles = existing
    ? config.profiles.map((p) => (p.id === nextId ? cleanDraft : p))
    : [...config.profiles.slice(0, MAX_PROFILES - 1), cleanDraft];

  const nextActive = profiles.some((p) => p.id === config.activeProfileId)
    ? config.activeProfileId
    : nextId;
  const nextConfig: BtConfig = {
    configVersion: CURRENT_CONFIG_VERSION,
    activeProfileId: nextActive,
    profiles,
  };
  return { config: nextConfig, profile: cleanDraft };
}

function uniqueProfileId(profiles: readonly TranslationProfile[], type: ProviderType): string {
  const used = new Set(profiles.map((p) => p.id));
  const base = `${type}-custom`;
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

export function deleteProfile(config: BtConfig, profileId: string): BtConfig {
  if (config.profiles.length <= 1) return config;
  const profiles = config.profiles.filter((p) => p.id !== profileId);
  const activeProfileId = config.activeProfileId === profileId ? profiles[0]!.id : config.activeProfileId;
  return { ...config, activeProfileId, profiles };
}

export function setActiveProfile(config: BtConfig, profileId: string): BtConfig {
  if (!config.profiles.some((p) => p.id === profileId)) return config;
  return { ...config, activeProfileId: profileId };
}
