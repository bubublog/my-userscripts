export const DEFAULT_AI_ENDPOINT = 'http://127.0.0.1:3425/v1/chat/completions';
export const DEFAULT_AI_MODEL = 'group/eq-kimi-flash';
export const MAGPIE_MODEL_PRESETS = ['group/eq-kimi-flash', 'group/pi-fast', 'group/eq-ds-flash'] as const;

export const CONFIG_STORAGE_KEY = 'linuxdo-enhance:config:v1';
export const CURRENT_CONFIG_VERSION = 2;

export interface LdxConfig {
  configVersion: number;
  openInNewTab: boolean;
  showFloorNumber: boolean;
  highlightOp: boolean;
  showOnlyOpButton: boolean;
  showTopicCreatedTime: boolean;
  showQuickJump: boolean;
  wideLayout: boolean;
  contentMaxWidth: number;
  cleanMode: boolean;
  keywordFilterEnabled: boolean;
  blockedKeywords: string[];
  maxFetchPosts: number;
  aiEnabled: boolean;
  aiEndpoint: string;
  aiModel: string;
  aiApiKey: string;
  aiReasoningEffort: string;
  aiMaxTokens: number;
}

export const DEFAULT_CONFIG: Readonly<LdxConfig> = Object.freeze({
  configVersion: CURRENT_CONFIG_VERSION,
  openInNewTab: true,
  showFloorNumber: true,
  highlightOp: true,
  showOnlyOpButton: true,
  showTopicCreatedTime: true,
  showQuickJump: true,
  wideLayout: true,
  contentMaxWidth: 1180,
  cleanMode: true,
  keywordFilterEnabled: true,
  blockedKeywords: [],
  maxFetchPosts: 100,
  aiEnabled: true,
  aiEndpoint: DEFAULT_AI_ENDPOINT,
  aiModel: DEFAULT_AI_MODEL,
  aiApiKey: '',
  aiReasoningEffort: 'low',
  aiMaxTokens: 8192,
});

const REASONING_EFFORTS = new Set(['none', 'low', 'medium', 'high']);

function pickBool(raw: Record<string, unknown>, key: keyof LdxConfig): boolean {
  const value = raw[key];
  return typeof value === 'boolean' ? value : Boolean(DEFAULT_CONFIG[key]);
}

function pickInt(raw: Record<string, unknown>, key: keyof LdxConfig, min: number, max: number): number {
  const value = raw[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) return Number(DEFAULT_CONFIG[key]);
  const intValue = Math.round(value);
  return Math.min(max, Math.max(min, intValue));
}

function pickNonEmptyString(raw: Record<string, unknown>, key: keyof LdxConfig, fallback: string): string {
  const value = raw[key];
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

export function sanitizeConfig(input: unknown): LdxConfig {
  const raw: Record<string, unknown> =
    input && typeof input === 'object' && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};

  let blockedKeywords: string[] = [];
  if (Array.isArray(raw.blockedKeywords)) {
    const seen = new Set<string>();
    for (const item of raw.blockedKeywords) {
      if (typeof item !== 'string') continue;
      const kw = item.trim().slice(0, 80);
      if (!kw || seen.has(kw)) continue;
      seen.add(kw);
      blockedKeywords.push(kw);
      if (blockedKeywords.length >= 100) break;
    }
  }

  const effortRaw = typeof raw.aiReasoningEffort === 'string' ? raw.aiReasoningEffort.trim() : '';
  const aiReasoningEffort = REASONING_EFFORTS.has(effortRaw)
    ? effortRaw
    : DEFAULT_CONFIG.aiReasoningEffort;

  return {
    configVersion: CURRENT_CONFIG_VERSION,
    openInNewTab: pickBool(raw, 'openInNewTab'),
    showFloorNumber: pickBool(raw, 'showFloorNumber'),
    highlightOp: pickBool(raw, 'highlightOp'),
    showOnlyOpButton: pickBool(raw, 'showOnlyOpButton'),
    showTopicCreatedTime: pickBool(raw, 'showTopicCreatedTime'),
    showQuickJump: pickBool(raw, 'showQuickJump'),
    wideLayout: pickBool(raw, 'wideLayout'),
    contentMaxWidth: pickInt(raw, 'contentMaxWidth', 860, 1600),
    cleanMode: pickBool(raw, 'cleanMode'),
    keywordFilterEnabled: pickBool(raw, 'keywordFilterEnabled'),
    blockedKeywords,
    maxFetchPosts: pickInt(raw, 'maxFetchPosts', 1, 200),
    aiEnabled: pickBool(raw, 'aiEnabled'),
    aiEndpoint: pickNonEmptyString(raw, 'aiEndpoint', DEFAULT_CONFIG.aiEndpoint),
    aiModel: pickNonEmptyString(raw, 'aiModel', DEFAULT_CONFIG.aiModel),
    aiApiKey: typeof raw.aiApiKey === 'string' ? raw.aiApiKey.trim() : DEFAULT_CONFIG.aiApiKey,
    aiReasoningEffort,
    aiMaxTokens: pickInt(raw, 'aiMaxTokens', 256, 32768),
  };
}

/**
 * Migrate pre-v2 stored settings in memory. Returns null when already at current version
 * (or invalid shape) so explicit v2+ user choices like group/pi-fast are never rewritten.
 */
export function migrateStoredConfig(input: unknown): Record<string, unknown> | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  const version =
    typeof raw.configVersion === 'number' && Number.isFinite(raw.configVersion)
      ? raw.configVersion
      : 0;
  if (version >= CURRENT_CONFIG_VERSION) return null;

  const next: Record<string, unknown> = { ...raw };
  if (typeof next.aiModel === 'string' && next.aiModel.trim() === 'group/pi-fast') {
    next.aiModel = DEFAULT_AI_MODEL;
  }
  if (next.aiMaxTokens === 4096) {
    next.aiMaxTokens = DEFAULT_CONFIG.aiMaxTokens;
  }
  next.configVersion = CURRENT_CONFIG_VERSION;
  return next;
}

export function loadConfig(): LdxConfig {
  try {
    if (typeof GM_getValue === 'function') {
      const stored = GM_getValue<unknown>(CONFIG_STORAGE_KEY, null);
      if (stored !== null && stored !== undefined) {
        const migrated = migrateStoredConfig(stored);
        if (migrated) {
          const clean = sanitizeConfig(migrated);
          try {
            if (typeof GM_setValue === 'function') GM_setValue(CONFIG_STORAGE_KEY, clean);
          } catch {
            // Persisting the migration is best-effort; in-memory result is already migrated.
          }
          return clean;
        }
        return sanitizeConfig(stored);
      }
    }
  } catch {
    // Fall back to defaults when storage is unavailable.
  }
  return sanitizeConfig(null);
}

export function saveConfig(config: LdxConfig): LdxConfig {
  const clean = sanitizeConfig(config);
  if (typeof GM_setValue === 'function') {
    GM_setValue(CONFIG_STORAGE_KEY, clean);
  }
  return clean;
}

/**
 * Strict loopback check for local Magpie requests.
 * Only http:/https: URLs whose hostname is exactly 127.0.0.1 or localhost pass.
 */
export function validateLoopbackEndpoint(rawEndpoint: string): URL | null {
  if (typeof rawEndpoint !== 'string') return null;
  const trimmed = rawEndpoint.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') return null;
    if (url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}
