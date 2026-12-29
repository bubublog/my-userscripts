import type { AppState, SearchEngine, Settings, Shortcut, ShortcutGroup } from './types.ts';
import { SCHEMA_VERSION } from './types.ts';
import {
  canonicalUrlKey,
  cleanText,
  hostnameFromUrl,
  normalizeHexColor,
  validateHttpUrl,
  validateSearchTemplate,
} from './url.ts';
import {
  cloneGroups,
  countShortcuts,
  makeId,
  MAX_ENGINES,
  sanitizeState,
  uniqueId,
} from './state.ts';

export const MAX_ITAB_BYTES = 10 * 1024 * 1024;
export const MAX_ITAB_NODES = 10_000;
export const MAX_ITAB_SHORTCUTS = 5_000;
export const MAX_ITAB_DEPTH = 8;

export type ItabErrorCode =
  | 'FILE_TOO_LARGE'
  | 'INVALID_JSON'
  | 'INVALID_STRUCTURE'
  | 'LIMIT_EXCEEDED'
  | 'NO_VALID_SHORTCUTS'
  | 'OVERWRITE_NOT_CONFIRMED';

export class ItabImportError extends Error {
  readonly code: ItabErrorCode;

  constructor(code: ItabErrorCode, message: string) {
    super(message);
    this.name = 'ItabImportError';
    this.code = code;
  }
}

export interface ItabGroup {
  id: string;
  name: string;
  shortcuts: Shortcut[];
}

export type ItabSettingsPatch = Partial<Pick<Settings, 'theme' | 'openInNewTab' | 'showClock' | 'showSeconds'>>;

export interface ItabParseStats {
  nodesVisited: number;
  foldersExpanded: number;
  topGroups: number;
  shortcutsExtracted: number;
  ignoredComponents: number;
  invalidLinks: number;
  skippedTotal: number;
}

export interface ItabParsed {
  groups: ItabGroup[];
  searchEngines: SearchEngine[];
  settingsPatch: ItabSettingsPatch;
  stats: ItabParseStats;
}

export type ItabImportMode = 'merge' | 'overwrite';

export interface ItabImportOptions {
  mode: ItabImportMode;
  confirmOverwrite?: boolean;
}

export interface ItabImportSummary {
  mode: ItabImportMode;
  groupsAdded: number;
  groupsUpdated: number;
  added: number;
  duplicates: number;
  ignoredComponents: number;
  invalidLinks: number;
  groupsTotal: number;
  shortcutsTotal: number;
}

export interface ItabImportResult {
  nextState: AppState;
  summary: ItabImportSummary;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseOpenMode(raw: unknown): boolean | undefined {
  if (typeof raw === 'boolean') return raw;
  if (raw === 1) return true;
  if (raw === 0) return false;
  if (typeof raw === 'string') {
    const key = raw.trim().toLowerCase();
    if (key === '1' || key === 'true' || key === '_blank' || key === 'new' || key === 'newtab') return true;
    if (key === '0' || key === 'false' || key === '_self' || key === 'current') return false;
  }
  return undefined;
}

function parseTheme(raw: unknown): Settings['theme'] | undefined {
  if (typeof raw !== 'string') return undefined;
  const key = raw.trim().toLowerCase();
  if (key === 'dark' || key === 'black' || key === 'night') return 'dark';
  if (key === 'light' || key === 'white') return 'light';
  if (key === 'auto' || key === 'system' || key === 'follow') return 'system';
  return undefined;
}

function parseTimeConfig(raw: unknown): { showClock?: boolean; showSeconds?: boolean } {
  const patch: { showClock?: boolean; showSeconds?: boolean } = {};
  if (typeof raw === 'boolean') {
    patch.showClock = raw;
    return patch;
  }
  if (raw === 1 || raw === 0) {
    patch.showClock = raw === 1;
    return patch;
  }
  if (!isPlainObject(raw)) return patch;
  for (const showKey of ['show', 'showClock', 'showTime', 'visible']) {
    if (typeof raw[showKey] === 'boolean') {
      patch.showClock = raw[showKey] as boolean;
      break;
    }
  }
  for (const secondsKey of ['seconds', 'showSeconds']) {
    if (typeof raw[secondsKey] === 'boolean') {
      patch.showSeconds = raw[secondsKey] as boolean;
      break;
    }
  }
  return patch;
}

function parseItabBaseConfig(raw: unknown): { searchEngines: SearchEngine[]; settingsPatch: ItabSettingsPatch } {
  const searchEngines: SearchEngine[] = [];
  const settingsPatch: ItabSettingsPatch = {};
  if (!isPlainObject(raw)) return { searchEngines, settingsPatch };

  const openInNewTab = parseOpenMode(raw.open);
  if (openInNewTab !== undefined) settingsPatch.openInNewTab = openInNewTab;
  const theme = parseTheme(raw.theme);
  if (theme !== undefined) settingsPatch.theme = theme;
  const timePatch = parseTimeConfig(raw.time);
  if (timePatch.showClock !== undefined) settingsPatch.showClock = timePatch.showClock;
  if (timePatch.showSeconds !== undefined) settingsPatch.showSeconds = timePatch.showSeconds;

  if (Array.isArray(raw.searchEngine)) {
    const seenTemplates = new Set<string>();
    for (const item of raw.searchEngine) {
      if (searchEngines.length >= 50) break;
      if (!isPlainObject(item)) continue;
      const rawTemplate = typeof item.href === 'string' ? item.href : typeof item.url === 'string' ? item.url : '';
      const validated = validateSearchTemplate(rawTemplate);
      if (!validated.ok) continue;
      if (seenTemplates.has(validated.template)) continue;
      seenTemplates.add(validated.template);
      const fallbackName = hostnameFromUrl(validated.template.split('%s').join('test')) || '自定义';
      const name = cleanText(item.title, fallbackName, 24);
      searchEngines.push({ id: makeId('eng'), name, template: validated.template });
    }
  }

  return { searchEngines, settingsPatch };
}

/**
 * Parse a real iTab `.itabdata` / `.json` export.
 * Enforces size/node/shortcut/depth limits, strips remote icon URLs, flattens
 * folders into sibling groups (`父组名 / 文件夹名`), and never reads folder urls.
 */
export function parseItabData(text: string): ItabParsed {
  if (typeof text !== 'string') throw new ItabImportError('INVALID_STRUCTURE', '导入内容必须是文本');
  if (text.length > MAX_ITAB_BYTES || new TextEncoder().encode(text).byteLength > MAX_ITAB_BYTES) {
    throw new ItabImportError('FILE_TOO_LARGE', 'iTab 数据超过 10 MiB 上限，已拒绝导入');
  }
  const withoutBom = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  let root: unknown;
  try {
    root = JSON.parse(withoutBom);
  } catch {
    throw new ItabImportError('INVALID_JSON', 'iTab 数据不是有效的 JSON');
  }
  if (!isPlainObject(root)) throw new ItabImportError('INVALID_STRUCTURE', 'iTab 数据根节点结构无效');
  const navConfig = root.navConfig;
  if (!Array.isArray(navConfig)) {
    throw new ItabImportError('INVALID_STRUCTURE', '未找到有效的 navConfig 分组数据');
  }

  let nodesVisited = 0;
  let foldersExpanded = 0;
  let shortcutsExtracted = 0;
  let ignoredComponents = 0;
  let invalidLinks = 0;

  const countNode = (depth: number): void => {
    nodesVisited += 1;
    if (nodesVisited > MAX_ITAB_NODES) {
      throw new ItabImportError('LIMIT_EXCEEDED', `节点数超过上限 ${MAX_ITAB_NODES}`);
    }
    if (depth > MAX_ITAB_DEPTH) {
      throw new ItabImportError('LIMIT_EXCEEDED', `嵌套深度超过上限 ${MAX_ITAB_DEPTH}`);
    }
  };

  const groupMap = new Map<string, ItabGroup>();

  const appendShortcut = (pathNames: string[], shortcut: Shortcut): void => {
    const name = pathNames.join(' / ');
    let group = groupMap.get(name);
    if (!group) {
      group = { id: makeId('group'), name, shortcuts: [] };
      groupMap.set(name, group);
    }
    group.shortcuts.push(shortcut);
  };

  const processChildren = (children: unknown[], pathNames: string[], depth: number): void => {
    for (const child of children) {
      countNode(depth);
      if (!isPlainObject(child)) {
        invalidLinks += 1;
        continue;
      }
      const type = child.type;
      if (type === 'folder') {
        foldersExpanded += 1;
        const folderName = cleanText(child.name, '未命名文件夹', 30);
        const grandchildren = Array.isArray(child.children) ? child.children : [];
        // Never read a folder's own `url` property as a shortcut.
        processChildren(grandchildren, [...pathNames, folderName], depth + 1);
        continue;
      }
      if (type === 'icon' || type === 'text') {
        const validated = validateHttpUrl(child.url);
        if (!validated.ok) {
          invalidLinks += 1;
          continue;
        }
        shortcutsExtracted += 1;
        if (shortcutsExtracted > MAX_ITAB_SHORTCUTS) {
          throw new ItabImportError('LIMIT_EXCEEDED', `捷径数量超过上限 ${MAX_ITAB_SHORTCUTS}`);
        }
        const baseId = typeof child.id === 'string' && child.id.trim() !== '' ? child.id.trim().slice(0, 80) : makeId('sc');
        const shortcut: Shortcut = {
          id: baseId,
          name: cleanText(child.name, hostnameFromUrl(validated.url) || '未命名', 60),
          url: validated.url,
          useFavicon: true,
        };
        if (typeof child.iconText === 'string' && child.iconText.trim() !== '') {
          const text = Array.from(child.iconText.replace(/[\u0000-\u001f\u007f]/g, '').trim()).slice(0, 4).join('');
          if (text !== '') shortcut.iconText = text;
        }
        const backgroundColor = normalizeHexColor(child.backgroundColor);
        if (backgroundColor !== null) shortcut.backgroundColor = backgroundColor;
        // Remote `src` / `icon` fields are intentionally ignored (never copied).
        appendShortcut(pathNames, shortcut);
        continue;
      }
      if (type === 'component') {
        ignoredComponents += 1;
        continue;
      }
      // Unknown / unsupported node types are safely skipped and counted.
      ignoredComponents += 1;
    }
  };

  for (const top of navConfig) {
    countNode(1);
    if (!isPlainObject(top)) {
      invalidLinks += 1;
      continue;
    }
    const groupName = cleanText(top.name, '未命名分组', 30);
    const children = Array.isArray(top.children) ? top.children : [];
    processChildren(children, [groupName], 2);
  }

  const groups = [...groupMap.values()].filter((group) => group.shortcuts.length > 0);
  if (groups.length === 0 || shortcutsExtracted === 0) {
    throw new ItabImportError('NO_VALID_SHORTCUTS', '未解析到任何有效的 http/https 捷径，已拒绝导入');
  }

  const baseConfig = parseItabBaseConfig(root.baseConfig);

  return {
    groups,
    searchEngines: baseConfig.searchEngines,
    settingsPatch: baseConfig.settingsPatch,
    stats: {
      nodesVisited,
      foldersExpanded,
      topGroups: navConfig.length,
      shortcutsExtracted,
      ignoredComponents,
      invalidLinks,
      skippedTotal: ignoredComponents + invalidLinks,
    },
  };
}

function cloneEngine(engine: SearchEngine): SearchEngine {
  return { id: engine.id, name: engine.name, template: engine.template };
}

function mergeImportedEngines(
  baseEngines: SearchEngine[],
  importedEngines: SearchEngine[],
  usedIds: Set<string>,
): SearchEngine[] {
  const result = baseEngines.map(cloneEngine);
  const templates = new Set(result.map((engine) => engine.template));
  for (const engine of importedEngines) {
    if (result.length >= MAX_ENGINES) break;
    if (templates.has(engine.template)) continue;
    templates.add(engine.template);
    result.push({ ...cloneEngine(engine), id: uniqueId(engine.id, usedIds) });
  }
  return result;
}

function collectEngineIds(engines: SearchEngine[]): Set<string> {
  return new Set(engines.map((engine) => engine.id));
}

function dedupeImportedGroup(group: ItabGroup, usedGroupIds: Set<string>, usedShortcutIds: Set<string>): { group: ShortcutGroup; duplicates: number } {
  const seen = new Set<string>();
  const shortcuts: Shortcut[] = [];
  let duplicates = 0;
  for (const shortcut of group.shortcuts) {
    const key = canonicalUrlKey(shortcut.url);
    if (seen.has(key)) {
      duplicates += 1;
      continue;
    }
    seen.add(key);
    shortcuts.push({ ...shortcut, id: uniqueId(shortcut.id, usedShortcutIds) });
  }
  return {
    group: { id: uniqueId(group.id, usedGroupIds), name: group.name, shortcuts },
    duplicates,
  };
}

/**
 * Apply a parsed iTab import to the current state.
 * Merge mode de-duplicates per group by canonical URL (preserving query & hash).
 * Overwrite mode requires explicit double confirmation and never runs on empty data.
 */
export function applyItabImport(
  parsed: ItabParsed,
  current: AppState,
  options: ItabImportOptions,
): ItabImportResult {
  if (!parsed || !Array.isArray(parsed.groups) || countShortcuts(parsed.groups) === 0) {
    throw new ItabImportError('NO_VALID_SHORTCUTS', '没有可导入的有效捷径，已拒绝覆盖');
  }
  const mode = options.mode;
  if (mode !== 'merge' && mode !== 'overwrite') {
    throw new ItabImportError('INVALID_STRUCTURE', '未知的导入模式');
  }
  if (mode === 'overwrite' && options.confirmOverwrite !== true) {
    throw new ItabImportError('OVERWRITE_NOT_CONFIRMED', '覆盖导入必须先在预览中二次确认');
  }

  const base = sanitizeState(current);
  const usedGroupIds = new Set<string>();
  const usedShortcutIds = new Set<string>();

  let groups: ShortcutGroup[];
  let groupsAdded = 0;
  let groupsUpdated = 0;
  let added = 0;
  let duplicates = 0;

  if (mode === 'overwrite') {
    groups = [];
    for (const parsedGroup of parsed.groups) {
      const deduped = dedupeImportedGroup(parsedGroup, usedGroupIds, usedShortcutIds);
      if (deduped.group.shortcuts.length === 0) continue;
      groups.push(deduped.group);
      groupsAdded += 1;
      added += deduped.group.shortcuts.length;
      duplicates += deduped.duplicates;
    }
    if (groups.length === 0) {
      throw new ItabImportError('NO_VALID_SHORTCUTS', '没有可导入的有效捷径，已拒绝覆盖');
    }
  } else {
    groups = cloneGroups(base.groups);
    for (const group of groups) {
      usedGroupIds.add(group.id);
      for (const shortcut of group.shortcuts) usedShortcutIds.add(shortcut.id);
    }
    const indexByName = new Map<string, number>();
    groups.forEach((group, index) => indexByName.set(group.name, index));

    for (const parsedGroup of parsed.groups) {
      const name = parsedGroup.name;
      let targetIndex = indexByName.get(name);
      let target: ShortcutGroup | undefined = targetIndex === undefined ? undefined : groups[targetIndex];
      const existed = target !== undefined;
      let created = false;
      if (!target) {
        target = { id: uniqueId(makeId('group'), usedGroupIds), name, shortcuts: [] };
        groups.push(target);
        targetIndex = groups.length - 1;
        indexByName.set(name, targetIndex);
        created = true;
      }
      const existingUrls = new Set(target.shortcuts.map((shortcut) => canonicalUrlKey(shortcut.url)));
      let addedToGroup = 0;
      for (const shortcut of parsedGroup.shortcuts) {
        const key = canonicalUrlKey(shortcut.url);
        if (existingUrls.has(key)) {
          duplicates += 1;
          continue;
        }
        existingUrls.add(key);
        const id = uniqueId(shortcut.id, usedShortcutIds);
        target.shortcuts.push({ ...shortcut, id });
        addedToGroup += 1;
      }
      if (created) {
        groupsAdded += 1;
      } else if (existed && addedToGroup > 0) {
        groupsUpdated += 1;
      }
      added += addedToGroup;
    }
  }

  if (groups.length === 0) {
    throw new ItabImportError('NO_VALID_SHORTCUTS', '导入后分组为空，已取消');
  }

  const engineUsedIds = collectEngineIds(base.searchEngines);
  const searchEngines = mergeImportedEngines(base.searchEngines, parsed.searchEngines, engineUsedIds);

  let activeGroupId = base.settings.activeGroupId;
  if (mode === 'overwrite' || !groups.some((group) => group.id === activeGroupId)) {
    activeGroupId = groups[0]!.id;
  }
  let activeEngineId = base.settings.activeEngineId;
  if (!searchEngines.some((engine) => engine.id === activeEngineId)) {
    activeEngineId = searchEngines[0]!.id;
  }

  const nextState = sanitizeState({
    schemaVersion: SCHEMA_VERSION,
    settings: {
      ...base.settings,
      ...parsed.settingsPatch,
      activeGroupId,
      activeEngineId,
    },
    groups,
    searchEngines,
  });

  return {
    nextState,
    summary: {
      mode,
      groupsAdded,
      groupsUpdated,
      added,
      duplicates,
      ignoredComponents: parsed.stats.ignoredComponents,
      invalidLinks: parsed.stats.invalidLinks,
      groupsTotal: nextState.groups.length,
      shortcutsTotal: countShortcuts(nextState.groups),
    },
  };
}
