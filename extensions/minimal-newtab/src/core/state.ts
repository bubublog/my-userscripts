import {
  cleanText,
  hostnameFromUrl,
  isValidHexColor,
  normalizeHexColor,
  sanitizeIconDataUrl,
  validateHttpUrl,
  validateSearchTemplate,
} from './url.ts';
import type {
  AppState,
  SearchEngine,
  Settings,
  Shortcut,
  ShortcutGroup,
  ShortcutInput,
  ThemeMode,
} from './types.ts';
import { SCHEMA_VERSION } from './types.ts';

export const MAX_GROUPS = 200;
export const MAX_SHORTCUTS_PER_GROUP = 1000;
export const MAX_TOTAL_SHORTCUTS = 5000;
export const MAX_ENGINES = 100;

export const DEFAULT_GROUP_ID = 'group-default';
export const DEFAULT_ENGINE_IDS = [
  'builtin-google',
  'builtin-bing',
  'builtin-baidu',
  'builtin-github',
  'builtin-bilibili',
] as const;

let idCounter = 0;

export function makeId(prefix = 'id'): string {
  idCounter += 1;
  const cryptoObj = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoObj?.randomUUID) {
    return `${prefix}-${cryptoObj.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Deterministic unique id helper: keeps `base` when free, otherwise appends -2, -3... */
export function uniqueId(base: string, used: Set<string>): string {
  const cleaned = base.trim().slice(0, 80) || makeId('id');
  if (!used.has(cleaned)) {
    used.add(cleaned);
    return cleaned;
  }
  let n = 2;
  while (used.has(`${cleaned}-${n}`)) n += 1;
  const result = `${cleaned}-${n}`;
  used.add(result);
  return result;
}

export function defaultSearchEngines(): SearchEngine[] {
  return [
    { id: DEFAULT_ENGINE_IDS[0], name: 'Google', template: 'https://www.google.com/search?q=%s' },
    { id: DEFAULT_ENGINE_IDS[1], name: 'Bing', template: 'https://www.bing.com/search?q=%s' },
    { id: DEFAULT_ENGINE_IDS[2], name: '百度', template: 'https://www.baidu.com/s?wd=%s' },
    { id: DEFAULT_ENGINE_IDS[3], name: 'GitHub', template: 'https://github.com/search?q=%s' },
    { id: DEFAULT_ENGINE_IDS[4], name: 'B站', template: 'https://search.bilibili.com/all?keyword=%s' },
  ];
}

export function defaultSettings(): Settings {
  return {
    theme: 'system',
    showClock: true,
    showSeconds: false,
    openInNewTab: false,
    bingWallpaperEnabled: true,
    activeEngineId: DEFAULT_ENGINE_IDS[0],
    activeGroupId: DEFAULT_GROUP_ID,
  };
}

export function defaultGroups(): ShortcutGroup[] {
  return [
    {
      id: DEFAULT_GROUP_ID,
      name: '常用',
      shortcuts: [
        { id: 'sc-github', name: 'GitHub', url: 'https://github.com/', iconText: 'GH', backgroundColor: '#24292f', useFavicon: true },
        { id: 'sc-bilibili', name: '哔哩哔哩', url: 'https://www.bilibili.com/', iconText: 'B', backgroundColor: '#00a1d6', useFavicon: true },
        { id: 'sc-baidu', name: '百度', url: 'https://www.baidu.com/', iconText: '百', backgroundColor: '#2932e1', useFavicon: true },
        { id: 'sc-bing', name: 'Bing', url: 'https://www.bing.com/', iconText: 'B', backgroundColor: '#0f6fc6', useFavicon: true },
      ],
    },
  ];
}

export function createDefaultState(): AppState {
  return {
    schemaVersion: SCHEMA_VERSION,
    settings: defaultSettings(),
    groups: defaultGroups(),
    searchEngines: defaultSearchEngines(),
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeTheme(raw: unknown): ThemeMode {
  return raw === 'light' || raw === 'dark' || raw === 'system' ? raw : 'system';
}

export function sanitizeSettings(raw: unknown): Settings {
  const base = defaultSettings();
  if (!isPlainObject(raw)) return base;
  return {
    theme: sanitizeTheme(raw.theme),
    showClock: typeof raw.showClock === 'boolean' ? raw.showClock : base.showClock,
    showSeconds: typeof raw.showSeconds === 'boolean' ? raw.showSeconds : base.showSeconds,
    openInNewTab: typeof raw.openInNewTab === 'boolean' ? raw.openInNewTab : base.openInNewTab,
    bingWallpaperEnabled:
      typeof raw.bingWallpaperEnabled === 'boolean' ? raw.bingWallpaperEnabled : base.bingWallpaperEnabled,
    activeEngineId: typeof raw.activeEngineId === 'string' ? raw.activeEngineId : base.activeEngineId,
    activeGroupId: typeof raw.activeGroupId === 'string' ? raw.activeGroupId : base.activeGroupId,
  };
}

export function sanitizeSearchEngines(raw: unknown, usedIds?: Set<string>): SearchEngine[] {
  if (!Array.isArray(raw)) return defaultSearchEngines();
  const used = usedIds ?? new Set<string>();
  const result: SearchEngine[] = [];
  for (const item of raw) {
    if (result.length >= MAX_ENGINES) break;
    if (!isPlainObject(item)) continue;
    const validated = validateSearchTemplate(item.template);
    if (!validated.ok) continue;
    const name = cleanText(item.name, hostnameFromUrl(validated.template.split('%s').join('test')) || '自定义', 24);
    const baseId = typeof item.id === 'string' && item.id.trim() !== '' ? item.id : makeId('eng');
    result.push({ id: uniqueId(baseId, used), name, template: validated.template });
  }
  return result.length > 0 ? result : defaultSearchEngines();
}

export function sanitizeShortcut(raw: unknown, usedIds: Set<string>): Shortcut | null {
  if (!isPlainObject(raw)) return null;
  const validated = validateHttpUrl(raw.url);
  if (!validated.ok) return null;
  const fallbackName = hostnameFromUrl(validated.url) || '未命名';
  const name = cleanText(raw.name, fallbackName, 60);
  const baseId = typeof raw.id === 'string' && raw.id.trim() !== '' ? raw.id : makeId('sc');
  const shortcut: Shortcut = {
    id: uniqueId(baseId, usedIds),
    name,
    url: validated.url,
    useFavicon: typeof raw.useFavicon === 'boolean' ? raw.useFavicon : true,
  };
  if (typeof raw.iconText === 'string') {
    const text = Array.from(raw.iconText.replace(/[\u0000-\u001f\u007f]/g, '').trim()).slice(0, 4).join('');
    if (text !== '') shortcut.iconText = text;
  }
  const background = normalizeHexColor(raw.backgroundColor);
  if (background !== null) shortcut.backgroundColor = background;
  const iconData = sanitizeIconDataUrl(raw.iconData);
  if (iconData !== undefined) shortcut.iconData = iconData;
  return shortcut;
}

export function sanitizeGroups(raw: unknown): ShortcutGroup[] {
  if (!Array.isArray(raw)) return [{ id: DEFAULT_GROUP_ID, name: '常用', shortcuts: [] }];
  const usedGroupIds = new Set<string>();
  const usedShortcutIds = new Set<string>();
  const usedNames = new Set<string>();
  const groups: ShortcutGroup[] = [];
  let totalShortcuts = 0;

  for (const item of raw) {
    if (groups.length >= MAX_GROUPS) break;
    if (!isPlainObject(item)) continue;
    const baseName = cleanText(item.name, '未命名分组', 30);
    let name = baseName;
    let suffix = 2;
    while (usedNames.has(name)) {
      name = `${baseName} (${suffix})`;
      suffix += 1;
    }
    usedNames.add(name);

    const baseId = typeof item.id === 'string' && item.id.trim() !== '' ? item.id : makeId('group');
    const shortcuts: Shortcut[] = [];
    if (Array.isArray(item.shortcuts)) {
      for (const rawShortcut of item.shortcuts) {
        if (shortcuts.length >= MAX_SHORTCUTS_PER_GROUP || totalShortcuts >= MAX_TOTAL_SHORTCUTS) break;
        const shortcut = sanitizeShortcut(rawShortcut, usedShortcutIds);
        if (!shortcut) continue;
        shortcuts.push(shortcut);
        totalShortcuts += 1;
      }
    }
    groups.push({ id: uniqueId(baseId, usedGroupIds), name, shortcuts });
  }

  if (groups.length === 0) return [{ id: DEFAULT_GROUP_ID, name: '常用', shortcuts: [] }];
  return groups;
}

export function sanitizeState(raw: unknown): AppState {
  if (!isPlainObject(raw)) return createDefaultState();
  const settings = sanitizeSettings(raw.settings);
  const searchEngines = sanitizeSearchEngines(raw.searchEngines);
  const groups = sanitizeGroups(raw.groups);

  if (!searchEngines.some((engine) => engine.id === settings.activeEngineId)) {
    settings.activeEngineId = searchEngines[0]!.id;
  }
  if (!groups.some((group) => group.id === settings.activeGroupId)) {
    settings.activeGroupId = groups[0]!.id;
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    settings,
    groups,
    searchEngines,
  };
}

export function cloneShortcut(shortcut: Shortcut): Shortcut {
  const copy: Shortcut = { id: shortcut.id, name: shortcut.name, url: shortcut.url, useFavicon: shortcut.useFavicon };
  if (shortcut.iconText !== undefined) copy.iconText = shortcut.iconText;
  if (shortcut.backgroundColor !== undefined) copy.backgroundColor = shortcut.backgroundColor;
  if (shortcut.iconData !== undefined) copy.iconData = shortcut.iconData;
  return copy;
}

export function cloneGroups(groups: ShortcutGroup[]): ShortcutGroup[] {
  return groups.map((group) => ({
    id: group.id,
    name: group.name,
    shortcuts: group.shortcuts.map(cloneShortcut),
  }));
}

export function countShortcuts(groups: ShortcutGroup[]): number {
  return groups.reduce((sum, group) => sum + group.shortcuts.length, 0);
}

export function findGroupByName(groups: ShortcutGroup[], name: string): ShortcutGroup | undefined {
  const target = name.trim();
  return groups.find((group) => group.name === target);
}

export function validateShortcutInput(input: ShortcutInput): string | null {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (name === '') return '请输入捷径名称';
  if (name.length > 60) return '名称不能超过 60 个字符';
  const validated = validateHttpUrl(input.url);
  if (!validated.ok) return validated.error;
  if (input.iconText !== undefined && input.iconText.trim() !== '') {
    if (Array.from(input.iconText.trim()).length > 4) return '图标文字最多 4 个字符';
  }
  if (input.backgroundColor !== undefined && input.backgroundColor.trim() !== '') {
    if (!isValidHexColor(input.backgroundColor)) return '底色必须是合法的 hex 颜色（如 #2F7C74）';
  }
  if (input.iconData !== undefined && input.iconData !== '' && sanitizeIconDataUrl(input.iconData) === undefined) {
    return '自定义图标数据无效';
  }
  return null;
}

function cleanShortcutInput(input: ShortcutInput): Omit<Shortcut, 'id'> {
  const validated = validateHttpUrl(input.url);
  const url = validated.ok ? validated.url : '';
  const name = cleanText(input.name, hostnameFromUrl(url) || '未命名', 60);
  const clean: Omit<Shortcut, 'id'> = {
    name,
    url,
    useFavicon: input.useFavicon !== false,
  };
  if (typeof input.iconText === 'string' && input.iconText.trim() !== '') {
    clean.iconText = Array.from(input.iconText.trim()).slice(0, 4).join('');
  }
  const color = normalizeHexColor(input.backgroundColor);
  if (color !== null) clean.backgroundColor = color;
  const iconData = sanitizeIconDataUrl(input.iconData);
  if (iconData !== undefined) clean.iconData = iconData;
  return clean;
}

function collectUsedIds(state: AppState): { groupIds: Set<string>; shortcutIds: Set<string>; engineIds: Set<string> } {
  const groupIds = new Set<string>();
  const shortcutIds = new Set<string>();
  const engineIds = new Set<string>();
  for (const group of state.groups) {
    groupIds.add(group.id);
    for (const shortcut of group.shortcuts) shortcutIds.add(shortcut.id);
  }
  for (const engine of state.searchEngines) engineIds.add(engine.id);
  return { groupIds, shortcutIds, engineIds };
}

export function updateSettings(state: AppState, patch: Partial<Settings>): AppState {
  const next = sanitizeState({
    ...state,
    settings: { ...state.settings, ...patch },
  });
  return next;
}

export function setActiveGroup(state: AppState, groupId: string): AppState {
  if (!state.groups.some((group) => group.id === groupId)) return state;
  if (state.settings.activeGroupId === groupId) return state;
  return { ...state, settings: { ...state.settings, activeGroupId: groupId } };
}

export function addGroup(state: AppState, rawName: string): AppState {
  const name = cleanText(rawName, '', 30);
  if (name === '') return state;
  if (state.groups.some((group) => group.name === name)) return state;
  if (state.groups.length >= MAX_GROUPS) return state;
  const used = collectUsedIds(state);
  const group: ShortcutGroup = { id: uniqueId(makeId('group'), used.groupIds), name, shortcuts: [] };
  return {
    ...state,
    groups: [...state.groups, group],
    settings: { ...state.settings, activeGroupId: group.id },
  };
}

export function renameGroup(state: AppState, groupId: string, rawName: string): AppState {
  const name = cleanText(rawName, '', 30);
  if (name === '') return state;
  const target = state.groups.find((group) => group.id === groupId);
  if (!target || target.name === name) return state;
  if (state.groups.some((group) => group.id !== groupId && group.name === name)) return state;
  return {
    ...state,
    groups: state.groups.map((group) => (group.id === groupId ? { ...group, name } : group)),
  };
}

export function deleteGroup(state: AppState, groupId: string): AppState {
  if (state.groups.length <= 1) return state;
  if (!state.groups.some((group) => group.id === groupId)) return state;
  const groups = state.groups.filter((group) => group.id !== groupId);
  const activeGroupId = groups.some((group) => group.id === state.settings.activeGroupId)
    ? state.settings.activeGroupId
    : groups[0]!.id;
  return { ...state, groups, settings: { ...state.settings, activeGroupId } };
}

export function addShortcut(state: AppState, groupId: string, input: ShortcutInput): AppState {
  if (validateShortcutInput(input) !== null) return state;
  const group = state.groups.find((item) => item.id === groupId);
  if (!group) return state;
  if (group.shortcuts.length >= MAX_SHORTCUTS_PER_GROUP || countShortcuts(state.groups) >= MAX_TOTAL_SHORTCUTS) {
    return state;
  }
  const used = collectUsedIds(state);
  const shortcut: Shortcut = { id: uniqueId(makeId('sc'), used.shortcutIds), ...cleanShortcutInput(input) };
  return {
    ...state,
    groups: state.groups.map((item) =>
      item.id === groupId ? { ...item, shortcuts: [...item.shortcuts, shortcut] } : item,
    ),
  };
}

export function updateShortcut(state: AppState, groupId: string, shortcutId: string, input: ShortcutInput): AppState {
  if (validateShortcutInput(input) !== null) return state;
  const group = state.groups.find((item) => item.id === groupId);
  if (!group || !group.shortcuts.some((item) => item.id === shortcutId)) return state;
  const cleaned = cleanShortcutInput(input);
  return {
    ...state,
    groups: state.groups.map((item) =>
      item.id === groupId
        ? {
            ...item,
            shortcuts: item.shortcuts.map((shortcut) =>
              shortcut.id === shortcutId ? { ...shortcut, ...cleaned, id: shortcut.id } : shortcut,
            ),
          }
        : item,
    ),
  };
}

export function removeShortcut(state: AppState, groupId: string, shortcutId: string): AppState {
  const group = state.groups.find((item) => item.id === groupId);
  if (!group || !group.shortcuts.some((item) => item.id === shortcutId)) return state;
  return {
    ...state,
    groups: state.groups.map((item) =>
      item.id === groupId
        ? { ...item, shortcuts: item.shortcuts.filter((shortcut) => shortcut.id !== shortcutId) }
        : item,
    ),
  };
}

export function reorderShortcuts(state: AppState, groupId: string, orderedIds: string[]): AppState {
  const group = state.groups.find((item) => item.id === groupId);
  if (!group) return state;
  const byId = new Map(group.shortcuts.map((shortcut) => [shortcut.id, shortcut]));
  const seen = new Set<string>();
  const nextOrder: Shortcut[] = [];
  for (const id of orderedIds) {
    const shortcut = byId.get(id);
    if (!shortcut || seen.has(id)) continue;
    seen.add(id);
    nextOrder.push(shortcut);
  }
  for (const shortcut of group.shortcuts) {
    if (!seen.has(shortcut.id)) nextOrder.push(shortcut);
  }
  if (nextOrder.every((shortcut, index) => shortcut.id === group.shortcuts[index]!.id)) return state;
  return {
    ...state,
    groups: state.groups.map((item) => (item.id === groupId ? { ...item, shortcuts: nextOrder } : item)),
  };
}

export function moveShortcutToGroup(state: AppState, fromGroupId: string, shortcutId: string, toGroupId: string): AppState {
  if (fromGroupId === toGroupId) return state;
  const fromGroup = state.groups.find((item) => item.id === fromGroupId);
  const toGroup = state.groups.find((item) => item.id === toGroupId);
  if (!fromGroup || !toGroup) return state;
  const shortcut = fromGroup.shortcuts.find((item) => item.id === shortcutId);
  if (!shortcut) return state;
  if (toGroup.shortcuts.length >= MAX_SHORTCUTS_PER_GROUP) return state;
  return {
    ...state,
    groups: state.groups.map((group) => {
      if (group.id === fromGroupId) {
        return { ...group, shortcuts: group.shortcuts.filter((item) => item.id !== shortcutId) };
      }
      if (group.id === toGroupId) {
        return { ...group, shortcuts: [...group.shortcuts, shortcut] };
      }
      return group;
    }),
  };
}

export function validateEngineInput(state: AppState, rawName: string, rawTemplate: string): string | null {
  const name = cleanText(rawName, '', 24);
  if (name === '') return '请输入搜索引擎名称';
  if (state.searchEngines.some((engine) => engine.name === name)) return '已存在同名搜索引擎';
  const validated = validateSearchTemplate(rawTemplate);
  if (!validated.ok) return validated.error;
  if (state.searchEngines.some((engine) => engine.template === validated.template)) return '已存在相同模板的搜索引擎';
  if (state.searchEngines.length >= MAX_ENGINES) return '搜索引擎数量已达上限';
  return null;
}

export function addSearchEngine(state: AppState, rawName: string, rawTemplate: string): AppState {
  if (validateEngineInput(state, rawName, rawTemplate) !== null) return state;
  const validated = validateSearchTemplate(rawTemplate);
  if (!validated.ok) return state;
  const name = cleanText(rawName, '自定义', 24);
  const used = collectUsedIds(state);
  const engine: SearchEngine = { id: uniqueId(makeId('eng'), used.engineIds), name, template: validated.template };
  return {
    ...state,
    searchEngines: [...state.searchEngines, engine],
    settings: { ...state.settings, activeEngineId: engine.id },
  };
}

export function removeSearchEngine(state: AppState, engineId: string): AppState {
  if (state.searchEngines.length <= 1) return state;
  if (!state.searchEngines.some((engine) => engine.id === engineId)) return state;
  const searchEngines = state.searchEngines.filter((engine) => engine.id !== engineId);
  const activeEngineId = searchEngines.some((engine) => engine.id === state.settings.activeEngineId)
    ? state.settings.activeEngineId
    : searchEngines[0]!.id;
  return { ...state, searchEngines, settings: { ...state.settings, activeEngineId } };
}

export function setActiveEngine(state: AppState, engineId: string): AppState {
  if (!state.searchEngines.some((engine) => engine.id === engineId)) return state;
  if (state.settings.activeEngineId === engineId) return state;
  return { ...state, settings: { ...state.settings, activeEngineId: engineId } };
}

/**
 * Merge two sanitized states (explicit multi-end merge / backup merge).
 * Groups are matched by id then by name; shortcuts are de-duplicated inside each
 * group by canonical URL (first occurrence wins, query & hash preserved).
 */
export function mergeAppStates(primary: AppState, incoming: AppState): AppState {
  const a = sanitizeState(primary);
  const b = sanitizeState(incoming);
  const usedGroupIds = new Set(a.groups.map((group) => group.id));
  const usedShortcutIds = new Set(a.groups.flatMap((group) => group.shortcuts.map((shortcut) => shortcut.id)));
  const usedEngineIds = new Set(a.searchEngines.map((engine) => engine.id));

  const groups = cloneGroups(a.groups);
  const indexById = new Map(groups.map((group, index) => [group.id, index]));
  const indexByName = new Map(groups.map((group, index) => [group.name, index]));

  for (const incomingGroup of b.groups) {
    let targetIndex = indexById.get(incomingGroup.id) ?? indexByName.get(incomingGroup.name);
    if (targetIndex === undefined) {
      const id = uniqueId(incomingGroup.id, usedGroupIds);
      const shortcuts: Shortcut[] = [];
      const seen = new Set<string>();
      for (const shortcut of incomingGroup.shortcuts) {
        if (seen.has(shortcut.url)) continue;
        seen.add(shortcut.url);
        shortcuts.push({ ...cloneShortcut(shortcut), id: uniqueId(shortcut.id, usedShortcutIds) });
      }
      groups.push({ id, name: incomingGroup.name, shortcuts });
      targetIndex = groups.length - 1;
      indexById.set(id, targetIndex);
      indexByName.set(incomingGroup.name, targetIndex);
      continue;
    }
    const target = groups[targetIndex]!;
    const existingUrls = new Set(target.shortcuts.map((shortcut) => shortcut.url));
    for (const shortcut of incomingGroup.shortcuts) {
      if (existingUrls.has(shortcut.url)) continue;
      existingUrls.add(shortcut.url);
      target.shortcuts.push({ ...cloneShortcut(shortcut), id: uniqueId(shortcut.id, usedShortcutIds) });
    }
  }

  const searchEngines = a.searchEngines.map((engine) => ({ ...engine }));
  const engineTemplates = new Set(searchEngines.map((engine) => engine.template));
  for (const engine of b.searchEngines) {
    if (searchEngines.length >= MAX_ENGINES) break;
    if (engineTemplates.has(engine.template)) continue;
    engineTemplates.add(engine.template);
    searchEngines.push({ ...engine, id: uniqueId(engine.id, usedEngineIds) });
  }

  const settings: Settings = { ...b.settings, ...a.settings };
  if (!groups.some((group) => group.id === settings.activeGroupId)) {
    settings.activeGroupId = groups[0]!.id;
  }
  if (!searchEngines.some((engine) => engine.id === settings.activeEngineId)) {
    settings.activeEngineId = searchEngines[0]!.id;
  }

  return sanitizeState({
    schemaVersion: SCHEMA_VERSION,
    settings,
    groups,
    searchEngines,
  });
}
