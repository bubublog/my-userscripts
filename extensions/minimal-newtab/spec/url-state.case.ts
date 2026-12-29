import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFaviconUrl,
  buildSearchUrl,
  canonicalUrlKey,
  isValidHexColor,
  normalizeHexColor,
  sanitizeIconDataUrl,
  toWellFormed,
  validateHttpUrl,
  validateSearchTemplate,
} from '../src/core/url.ts';
import {
  addGroup,
  addSearchEngine,
  addShortcut,
  createDefaultState,
  defaultGroups,
  deleteGroup,
  mergeAppStates,
  moveShortcutToGroup,
  removeSearchEngine,
  removeShortcut,
  renameGroup,
  reorderShortcuts,
  sanitizeState,
  updateShortcut,
  updateSettings,
  validateShortcutInput,
} from '../src/core/state.ts';
import { formatClock } from '../src/ui/clock.ts';
import { nextThemeMode, resolveTheme } from '../src/ui/theme.ts';
import { validateIconUploadMeta } from '../src/ui/icon-upload.ts';
import { setActiveEngine } from '../src/core/state.ts';
import { engineBadgeText, getActiveEngine, stepEngineId } from '../src/ui/search.ts';
import type { AppState } from '../src/core/types.ts';

const tinyPngData = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0ioAAAAASUVORK5CYII=';

test('validateHttpUrl accepts only absolute http/https and rejects userinfo, non-http protocols, relatives', () => {
  assert.equal(validateHttpUrl('https://example.com/path?a=1#top').ok, true);
  assert.equal(validateHttpUrl('http://example.com').ok, true);
  assert.equal(validateHttpUrl('  https://EXAMPLE.com:443/a/../b?q=x#y  ').ok, true);
  const normalized = validateHttpUrl('  https://EXAMPLE.com:443/a/../b?q=x#y  ');
  assert.ok(normalized.ok);
  assert.equal(normalized.url, 'https://example.com/b?q=x#y');

  const bad = [
    'javascript:alert(1)',
    'data:text/html;base64,PGgxPng8L2gxPg==',
    'vbscript:msgbox(1)',
    'file:///C:/Windows/win.ini',
    'ftp://example.com/a',
    'itab://add',
    'itab://folder/1',
    'chrome://extensions',
    'about:blank',
    'https://user@example.com/',
    'https://user:pass@example.com/',
    'http://{{PERSON_eq7x2mrg}}:pass@127.0.0.1:8080',
    '/relative/path',
    'example.com',
    '//example.com',
    '',
    '   ',
    'https://exa mple.com/',
    'https://example.com/\npath',
    'https://',
    null,
    undefined,
    123,
    'https://example.com/' + 'a'.repeat(2050),
  ];
  for (const value of bad) {
    assert.equal(validateHttpUrl(value).ok, false, `expected reject: ${String(value)}`);
  }
});

test('search template validation and rendering (%s placeholder and end-append modes)', () => {
  assert.equal(validateSearchTemplate('https://www.google.com/search?q=%s').ok, true);
  assert.equal(validateSearchTemplate('https://duckduckgo.com/?q=').ok, true);
  assert.equal(validateSearchTemplate('https://%s.example.com/search').ok, false);
  assert.equal(validateSearchTemplate('https://user:pw@example.com/s?q=%s').ok, false);
  assert.equal(validateSearchTemplate('ftp://example.com/?q=%s').ok, false);
  assert.equal(validateSearchTemplate('/search?q=%s').ok, false);

  assert.equal(
    buildSearchUrl('https://www.bing.com/search?q=%s', 'hello world & 中文'),
    `https://www.bing.com/search?q=${encodeURIComponent('hello world & 中文')}`,
  );
  assert.equal(
    buildSearchUrl('https://example.com/s?q=', 'a+b&c=1#f'),
    `https://example.com/s?q=${encodeURIComponent('a+b&c=1#f')}`,
  );
  assert.equal(
    buildSearchUrl('https://example.com/%s?q=%s', 'x/y'),
    `https://example.com/${encodeURIComponent('x/y')}?q=${encodeURIComponent('x/y')}`,
  );
  // Lone surrogate must not make encodeURIComponent throw URIError.
  const weird = 'ok\ud800bad\udc00';
  assert.doesNotThrow(() => buildSearchUrl('https://example.com/?q=%s', weird));
  assert.equal(toWellFormed('\ud800'), '\ufffd');
});

test('hex colors, data icon urls and favicon API urls are strictly validated', () => {
  assert.equal(isValidHexColor('#abc'), true);
  assert.equal(isValidHexColor('#A1B2C3'), true);
  assert.equal(isValidHexColor('abc'), false);
  assert.equal(isValidHexColor('#abcd'), false);
  assert.equal(isValidHexColor('url(https://evil)'), false);
  assert.equal(normalizeHexColor('#AbC'), '#aabbcc');
  assert.equal(normalizeHexColor('transparent'), null);

  assert.equal(sanitizeIconDataUrl(tinyPngData), tinyPngData);
  assert.equal(sanitizeIconDataUrl('data:image/svg+xml;base64,PHN2Zz4='), undefined);
  assert.equal(sanitizeIconDataUrl('https://example.com/icon.png'), undefined);
  assert.equal(sanitizeIconDataUrl('data:image/png;base64,'), undefined);

  const favicon = buildFaviconUrl('chrome-extension://abcdefghijklmnopqrstuvwxyzabcdef/_favicon/', 'https://example.com/a?b=1', 64);
  assert.ok(favicon);
  assert.ok(favicon.startsWith('chrome-extension://abcdefghijklmnopqrstuvwxyzabcdef/_favicon/?'));
  assert.ok(favicon.includes('pageUrl=' + encodeURIComponent('https://example.com/a?b=1')));
  assert.ok(favicon.includes('size=64'));
  assert.equal(buildFaviconUrl('https://www.google.com/s2/favicons', 'javascript:1'), null);
});

test('sanitizeState repairs corrupt data, strips unknown fields, preserves custom data icons', () => {
  const s = sanitizeState({
    schemaVersion: 99,
    settings: {
      theme: 'neon',
      showClock: 'yes',
      showSeconds: true,
      openInNewTab: true,
      bingWallpaperEnabled: false,
      activeEngineId: 'missing-engine',
      activeGroupId: 'missing-group',
    },
    groups: [
      {
        id: 'g1',
        name: '  工作  ',
        shortcuts: [
          { id: 's1', name: '正常', url: 'https://ok.example/a', iconText: '超長文字超過四個字', backgroundColor: '#AABBCC', iconData: tinyPngData, src: 'https://remote.example/icon.png' },
          { id: 's1', name: '重复ID', url: 'https://ok2.example/' },
          { id: 's3', name: '非法', url: 'javascript:alert(1)' },
          { id: 's4', name: '带密码', url: 'https://a:b@evil.example/' },
          { id: 's5', name: '坏色', url: 'https://badcolor.example/', backgroundColor: 'expression(1)', iconData: 'data:image/svg+xml;base64,xxx' },
        ],
      },
      { id: 'g1', name: '工作', shortcuts: [] },
      'garbage',
    ],
    searchEngines: [
      { id: 'e1', name: '有效', template: 'https://s.example/?q=%s' },
      { id: 'e2', name: '坏模板', template: 'javascript:%s' },
    ],
  });

  assert.equal(s.schemaVersion, 1);
  assert.equal(s.settings.theme, 'system');
  assert.equal(s.settings.showClock, true);
  assert.equal(s.settings.showSeconds, true);
  assert.equal(s.settings.openInNewTab, true);
  assert.equal(s.settings.bingWallpaperEnabled, false);
  assert.ok(s.groups.some((g) => g.id === s.settings.activeGroupId));
  assert.ok(s.searchEngines.some((e) => e.id === s.settings.activeEngineId));

  assert.equal(s.groups.length, 2);
  assert.notEqual(s.groups[0]!.id, s.groups[1]!.id);
  assert.notEqual(s.groups[1]!.name, s.groups[0]!.name);
  assert.equal(s.groups[0]!.shortcuts.length, 3);
  assert.equal(s.groups[0]!.shortcuts[0]!.iconData, tinyPngData);
  assert.equal(s.groups[0]!.shortcuts[0]!.backgroundColor, '#aabbcc');
  assert.ok(Array.from(s.groups[0]!.shortcuts[0]!.iconText ?? '').length <= 4);
  assert.ok(!('src' in s.groups[0]!.shortcuts[0]!));
  assert.equal(s.groups[0]!.shortcuts[1]!.backgroundColor, undefined);
  assert.equal(s.groups[0]!.shortcuts[1]!.iconData, undefined);
  assert.equal(s.searchEngines.length, 1);

  const defaultState = createDefaultState();
  assert.equal(defaultState.groups.length, 1);
  assert.equal(defaultState.searchEngines.length, 5);
  assert.deepEqual(sanitizeState(null), defaultState);
});

test('mergeAppStates merges groups by id/name, dedupes URLs preserving query/hash, merges engines deterministically', () => {
  const primary = createDefaultState();
  primary.settings.theme = 'dark';
  primary.groups.push({
    id: 'g-work',
    name: '工作',
    shortcuts: [
      { id: 'w1', name: '文档A', url: 'https://docs.example/page?a=1#top', useFavicon: true },
      { id: 'w2', name: '不同查询', url: 'https://docs.example/page?a=2#top', useFavicon: true },
    ],
  });
  const incoming: AppState = {
    ...createDefaultState(),
    settings: { ...createDefaultState().settings, theme: 'light', activeGroupId: 'inc-only' },
    groups: [
      {
        id: 'other-id',
        name: '工作',
        shortcuts: [
          { id: 'i1', name: '重复URL新名称', url: 'https://docs.example/page?a=1#top', useFavicon: true },
          { id: 'i2', name: '不同锚点', url: 'https://docs.example/page?a=1#bottom', useFavicon: true },
          { id: 'i3', name: '带尾斜杠默认端口', url: 'https://DOCS.example:443/page?a=2#top', useFavicon: true },
        ],
      },
      {
        id: 'inc-only',
        name: '灵感',
        shortcuts: [{ id: 'k1', name: '设计', url: 'https://design.example/x?ref=1', useFavicon: true }],
      },
    ],
    searchEngines: [
      ...createDefaultState().searchEngines,
      { id: 'custom-1', name: '小众', template: 'https://custom.example/s?q=%s' },
      { id: 'dup-template', name: 'Google副本', template: 'https://www.google.com/search?q=%s' },
    ],
  };

  const merged = mergeAppStates(primary, incoming);
  assert.equal(merged.settings.theme, 'dark');
  assert.equal(merged.groups.length, 3);
  const work = merged.groups.find((g) => g.name === '工作')!;
  assert.deepEqual(work.shortcuts.map((s) => s.url), [
    'https://docs.example/page?a=1#top',
    'https://docs.example/page?a=2#top',
    'https://docs.example/page?a=1#bottom',
  ]);
  assert.equal(work.shortcuts[0]!.name, '文档A');
  assert.ok(merged.groups.some((g) => g.name === '灵感'));
  assert.equal(merged.searchEngines.length, 6);
  assert.ok(merged.searchEngines.some((e) => e.id === merged.settings.activeEngineId));
  assert.ok(merged.groups.some((g) => g.id === merged.settings.activeGroupId));

  // Idempotence
  const mergedAgain = mergeAppStates(merged, incoming);
  assert.deepEqual(mergedAgain, merged);
  assert.equal(canonicalUrlKey('https://EXAMPLE.com:443/a/../b?x=1#h'), 'https://example.com/b?x=1#h');
});

test('pure CRUD, group, engine and reorder helpers preserve invariants', () => {
  let s = createDefaultState();
  const defaultShortcutCount = s.groups[0]!.shortcuts.length;

  s = addGroup(s, '研发');
  assert.equal(s.groups.length, 2);
  const devGroupId = s.settings.activeGroupId;
  assert.equal(s.groups.find((g) => g.id === devGroupId)?.name, '研发');
  // Duplicate/empty group name rejected (reference unchanged)
  assert.equal(addGroup(s, '研发'), s);
  assert.equal(addGroup(s, '   '), s);

  s = renameGroup(s, devGroupId, '后端');
  assert.equal(s.groups.find((g) => g.id === devGroupId)?.name, '后端');
  assert.equal(renameGroup(s, devGroupId, '常用'), s);
  const sAfterGroupDelete = deleteGroup(s, devGroupId); // non-last group allowed
  assert.equal(sAfterGroupDelete.groups.length, 1);
  assert.equal(deleteGroup(sAfterGroupDelete, sAfterGroupDelete.groups[0]!.id), sAfterGroupDelete);
  assert.equal(sAfterGroupDelete.settings.activeGroupId, sAfterGroupDelete.groups[0]!.id);

  s = addShortcut(s, s.groups[0]!.id, { name: '例站', url: 'https://example.com/one', backgroundColor: '#123456' });
  assert.equal(s.groups[0]!.shortcuts.length, defaultShortcutCount + 1);
  assert.equal(addShortcut(s, s.groups[0]!.id, { name: '坏', url: 'javascript:1' }), s);
  assert.equal(validateShortcutInput({ name: '', url: 'https://example.com' }), '请输入捷径名称');

  const addedId = s.groups[0]!.shortcuts.at(-1)!.id;
  s = updateShortcut(s, s.groups[0]!.id, addedId, { name: '例站改', url: 'https://example.com/two' });
  assert.equal(s.groups[0]!.shortcuts.at(-1)!.name, '例站改');

  const ids = s.groups[0]!.shortcuts.map((item) => item.id);
  const reversed = [...ids].reverse();
  s = reorderShortcuts(s, s.groups[0]!.id, reversed);
  assert.deepEqual(s.groups[0]!.shortcuts.map((item) => item.id), reversed);
  assert.equal(reorderShortcuts(s, s.groups[0]!.id, reversed), s);
  // Partial stale order never loses items
  s = reorderShortcuts(s, s.groups[0]!.id, [ids[0]!, ids[0]!]);
  assert.equal(s.groups[0]!.shortcuts.length, reversed.length);
  const seenIds = new Set(s.groups[0]!.shortcuts.map((i) => i.id));
  assert.equal(seenIds.size, ids.length);

  s = moveShortcutToGroup(s, s.groups[0]!.id, ids[1]!, s.groups[0]!.id);
  assert.equal(s.groups[0]!.shortcuts.length, reversed.length);
  s = addGroup(s, '收纳');
  const boxId = s.settings.activeGroupId;
  s = moveShortcutToGroup(s, defaultGroups()[0]!.id, ids[1]!, boxId);
  assert.equal(s.groups.find((g) => g.id === defaultGroups()[0]!.id)!.shortcuts.some((i) => i.id === ids[1]), false);
  assert.equal(s.groups.find((g) => g.id === boxId)!.shortcuts.some((i) => i.id === ids[1]), true);
  s = removeShortcut(s, boxId, ids[1]!);
  assert.equal(s.groups.find((g) => g.id === boxId)!.shortcuts.length, 0);

  s = addSearchEngine(s, '测试搜索', 'https://search.test/?q=%s');
  assert.equal(s.searchEngines.length, 6);
  assert.equal(s.settings.activeEngineId, s.searchEngines.at(-1)!.id);
  assert.equal(addSearchEngine(s, '坏搜索', 'https://a.com/search?q=hello world%s'), s);
  assert.equal(addSearchEngine(s, '测试搜索', 'https://other.test/?q=%s'), s);

  // Reduce to one engine and ensure last engine cannot be deleted
  let onlyOne = createDefaultState();
  for (const engine of [...onlyOne.searchEngines].slice(1)) {
    onlyOne = removeSearchEngine(onlyOne, engine.id);
  }
  assert.equal(onlyOne.searchEngines.length, 1);
  assert.equal(removeSearchEngine(onlyOne, onlyOne.searchEngines[0]!.id), onlyOne);

  s = updateSettings(s, { showClock: false, openInNewTab: true });
  assert.equal(s.settings.showClock, false);
  assert.equal(s.settings.openInNewTab, true);
});

test('search engine cycling helper steps forward/backward with wrap-around without losing order', () => {
  let state = createDefaultState();
  assert.equal(state.searchEngines.map((e) => e.name).join(','), 'Google,Bing,百度,GitHub,B站');
  assert.equal(engineBadgeText('百度'), '百');
  assert.equal(engineBadgeText('Google'), 'G');
  const sequence: string[] = [getActiveEngine(state).name];
  for (let i = 0; i < 5; i += 1) {
    const nextId = stepEngineId(state, 1);
    state = setActiveEngine(state, nextId);
    sequence.push(getActiveEngine(state).name);
  }
  assert.deepEqual(sequence, ['Google', 'Bing', '百度', 'GitHub', 'B站', 'Google']);
  const backId = stepEngineId(state, -1);
  assert.equal(getActiveEngine(setActiveEngine(state, backId)).name, 'B站');
});

test('clock formatting is 24-hour, optional seconds and localized date; theme and icon-upload helpers work', () => {
  const morning = new Date(2026, 0, 5, 7, 4, 9);
  assert.deepEqual(formatClock(morning, false), { time: '07:04', date: '2026年1月5日 星期一' });
  assert.deepEqual(formatClock(morning, true), { time: '07:04:09', date: '2026年1月5日 星期一' });
  const night = new Date(2026, 11, 31, 23, 59, 59);
  assert.deepEqual(formatClock(night, true), { time: '23:59:59', date: '2026年12月31日 星期四' });

  assert.equal(resolveTheme('system', true), 'dark');
  assert.equal(resolveTheme('system', false), 'light');
  assert.equal(resolveTheme('light', true), 'light');
  assert.equal(nextThemeMode('system'), 'light');
  assert.equal(nextThemeMode('light'), 'dark');
  assert.equal(nextThemeMode('dark'), 'system');

  assert.equal(validateIconUploadMeta({ type: 'image/png', size: 1024 }), null);
  assert.notEqual(validateIconUploadMeta({ type: 'image/svg+xml', size: 1024 }), null);
  assert.notEqual(validateIconUploadMeta({ type: 'image/gif', size: 1024 }), null);
  assert.notEqual(validateIconUploadMeta({ type: 'image/jpeg', size: 3 * 1024 * 1024 }), null);
});
