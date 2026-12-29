import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ItabImportError,
  MAX_ITAB_BYTES,
  MAX_ITAB_DEPTH,
  MAX_ITAB_NODES,
  MAX_ITAB_SHORTCUTS,
  applyItabImport,
  parseItabData,
} from '../src/core/itab.ts';
import { createDefaultState } from '../src/core/state.ts';

function buildRealisticItab(): Record<string, unknown> {
  return {
    appVersion: '2.0.18',
    exportTime: 1767043200000,
    navConfig: [
      {
        id: 'nav-1',
        name: '常用导航',
        children: [
          {
            id: 'ic-google',
            name: 'Google',
            type: 'icon',
            url: 'https://www.google.com/',
            src: 'https://raw.githubusercontent.com/iTab-org/icons/main/google.png',
            iconText: 'G',
            backgroundColor: '#4285F4',
          },
          {
            id: 'txt-blog',
            name: '个人博客文字卡',
            type: 'text',
            url: 'https://blog.example.com/posts/read?lang=zh&utm_source=itab#section-2',
            src: 'https://cdn.iTab.example.com/remote-text-icon.svg',
            backgroundColor: '#abc',
          },
          {
            id: 'txt-badcolor',
            name: '非法底色保留链接',
            type: 'text',
            url: 'https://badcolor.example.com/',
            backgroundColor: 'url(https://evil.example/x)',
            iconText: '很長的圖標文字標籤',
          },
          {
            id: 'add-btn',
            name: '添加快捷方式',
            type: 'icon',
            url: 'itab://add',
            src: 'itab://internal/add.svg',
          },
          {
            id: 'js-url',
            name: '恶意脚本',
            type: 'icon',
            url: 'javascript:alert(document.domain)',
          },
          {
            id: 'cred-url',
            name: '带凭据链接',
            type: 'icon',
            url: 'https://admin:pass@internal.example.com/panel',
          },
          {
            id: 'http-ok',
            name: '内网 HTTP 允许',
            type: 'icon',
            url: 'http://192.168.1.50:8080/dashboard',
          },
          { id: 'missing-url', name: '无链接图标', type: 'icon', src: 'https://cdn.example.com/no-url.png' },
          {
            id: 'comp-weather',
            name: '天气小组件',
            type: 'component',
            component: 'weather',
            url: 'https://weather-url-should-not-import.example/',
          },
          { id: 'comp-todo', name: '待办组件', type: 'component', component: 'todo' },
          { id: 'weird-widget', name: '自定义未知卡片', type: 'customWidget', url: 'itab://widget/x' },
          {
            id: 'folder-1',
            name: '设计工具',
            type: 'folder',
            url: 'https://folder-residual-url-must-never-import.example/',
            src: 'https://folder-icon.example.png',
            children: [
              {
                id: 'figma',
                name: 'Figma',
                type: 'icon',
                url: 'https://www.figma.com/',
                src: 'https://remote-icons.example/figma.svg',
              },
              {
                id: 'folder-2',
                name: '灵感库',
                type: 'folder',
                url: 'https://nested-folder-residual.example/',
                children: [
                  { id: 'dribbble', name: 'Dribbble', type: 'icon', url: 'https://dribbble.com/?s=ui#explore' },
                  { id: 'only-comp-in-folder', name: '组件', type: 'component', url: 'itab://todo' },
                ],
              },
              { id: 'folder-empty', name: '空文件夹', type: 'folder', url: 'https://empty-folder-url.example', children: [{ id: 'c', type: 'component' }] },
            ],
          },
        ],
      },
      {
        id: 'nav-2',
        name: '开发',
        children: [
          { id: 'dev-1', name: '文档A', type: 'icon', url: 'https://DEV.example.com:443/docs?a=1#top' },
          { id: 'dev-2', name: '同组重复规范URL', type: 'icon', url: 'https://dev.example.com/docs?a=1#top' },
          { id: 'dev-3', name: '不同锚点', type: 'icon', url: 'https://dev.example.com/docs?a=1#bottom' },
          { id: 'dev-4', name: '不同参数', type: 'icon', url: 'https://dev.example.com/docs?a=2#top' },
        ],
      },
    ],
    baseConfig: {
      searchEngine: [
        { title: '知乎', href: 'https://www.zhihu.com/search?type=content&q=%s' },
        { title: '拼接搜索', href: 'https://search.example.com/result?q=' },
        { title: '恶意引擎', href: 'javascript:alert(1)' },
        { title: '带账号模板', href: 'https://u:p@example.com/?q=%s' },
      ],
      open: 1,
      theme: 'dark',
      time: { show: true, seconds: true },
    },
  };
}

function allUrls(state: { groups: Array<{ shortcuts: Array<{ url: string }> }> }): string[] {
  return state.groups.flatMap((group) => group.shortcuts.map((shortcut) => shortcut.url));
}

test('real iTab .itabdata: icon/text extraction, remote src strip, itab://add filtering and summary counts', () => {
  const raw = JSON.stringify(buildRealisticItab());
  const parsed = parseItabData(raw);

  const groupNames = parsed.groups.map((group) => group.name);
  assert.deepEqual(groupNames, [
    '常用导航',
    '常用导航 / 设计工具',
    '常用导航 / 设计工具 / 灵感库',
    '开发',
  ]);

  const navUrls = parsed.groups[0]!.shortcuts.map((s) => s.url);
  assert.ok(navUrls.includes('https://www.google.com/'));
  assert.ok(navUrls.includes('https://blog.example.com/posts/read?lang=zh&utm_source=itab#section-2'));
  assert.ok(navUrls.includes('http://192.168.1.50:8080/dashboard'));
  assert.ok(!navUrls.some((u) => u.includes('itab:') || u.includes('javascript:') || u.includes('admin:')));

  const google = parsed.groups[0]!.shortcuts.find((s) => s.name === 'Google')!;
  assert.equal(google.iconText, 'G');
  assert.equal(google.backgroundColor, '#4285f4');
  assert.equal(google.iconData, undefined);
  assert.ok(!('src' in google));
  assert.equal(JSON.stringify(parsed).includes('raw.githubusercontent.com'), false);
  assert.equal(JSON.stringify(parsed).includes('remote-text-icon.svg'), false);
  assert.equal(JSON.stringify(parsed).includes('remote-icons.example'), false);

  const badColor = parsed.groups[0]!.shortcuts.find((s) => s.name === '非法底色保留链接')!;
  assert.equal(badColor.backgroundColor, undefined);
  assert.ok(badColor.iconText && Array.from(badColor.iconText).length <= 4);
  const textCard = parsed.groups[0]!.shortcuts.find((s) => s.name === '个人博客文字卡')!;
  assert.equal(textCard.backgroundColor, '#aabbcc');

  assert.equal(parsed.stats.invalidLinks, 4); // itab://add, javascript:, userinfo, missing url
  assert.equal(parsed.stats.ignoredComponents, 5); // weather, todo, customWidget, nested folder component, empty folder component
  assert.equal(parsed.stats.skippedTotal, parsed.stats.invalidLinks + parsed.stats.ignoredComponents);

  // Folders flattened; folder residual urls never imported as shortcuts.
  const folderGroup = parsed.groups.find((g) => g.name === '常用导航 / 设计工具')!;
  assert.deepEqual(folderGroup.shortcuts.map((s) => s.name), ['Figma']);
  const nestedGroup = parsed.groups.find((g) => g.name === '常用导航 / 设计工具 / 灵感库')!;
  assert.deepEqual(nestedGroup.shortcuts.map((s) => s.url), ['https://dribbble.com/?s=ui#explore']);
  assert.ok(!parsed.groups.some((g) => g.name.includes('空文件夹')));
  const allParsedText = JSON.stringify(parsed);
  assert.ok(!allParsedText.includes('folder-residual-url-must-never-import'));
  assert.ok(!allParsedText.includes('nested-folder-residual'));
  assert.ok(!allParsedText.includes('empty-folder-url'));

  // baseConfig mapping
  assert.deepEqual(parsed.searchEngines.map((e) => [e.name, e.template]), [
    ['知乎', 'https://www.zhihu.com/search?type=content&q=%s'],
    ['拼接搜索', 'https://search.example.com/result?q='],
  ]);
  assert.deepEqual(parsed.settingsPatch, { theme: 'dark', openInNewTab: true, showClock: true, showSeconds: true });
});

test('iTab UTF-8 BOM compatibility and baseConfig variants (boolean time, string open, auto theme)', () => {
  const data = {
    navConfig: [{ id: 'g', name: '默认', children: [{ id: 'a', name: 'A', type: 'text', url: 'https://a.example.com/?q=1#h' }] }],
    baseConfig: { open: false, theme: 'auto', time: false },
  };
  const parsed = parseItabData('\uFEFF' + JSON.stringify(data));
  assert.deepEqual(parsed.settingsPatch, { openInNewTab: false, theme: 'system', showClock: false });
  assert.deepEqual(parsed.searchEngines, []);
});

test('iTab dedupe keeps query & hash; merge vs overwrite modes and double confirmation gate', () => {
  const raw = JSON.stringify(buildRealisticItab());
  const parsed = parseItabData(raw);
  const current = createDefaultState();
  current.settings.activeGroupId = current.groups[0]!.id;
  // Put an overlapping group named 常用导航 with existing URL + custom icon, plus overlapping 开发 item.
  current.groups.push({
    id: 'existing-nav',
    name: '常用导航',
    shortcuts: [
      { id: 'ex-g', name: '我的Google自定义', url: 'https://www.google.com', iconData: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0ioAAAAASUVORK5CYII=', useFavicon: true },
    ],
  });

  // Merge without confirmOverwrite succeeds; dedupes canonical URL (https://www.google.com vs / trailing slash)
  const merged = applyItabImport(parsed, current, { mode: 'merge' });
  assert.equal(merged.summary.mode, 'merge');
  assert.equal(merged.summary.duplicates, 2); // google (canonical slash) + dev-2 canonical duplicate within 开发
  // google was existing group match -> addedToGroup still >0 so groupsUpdated >= 1
  assert.ok(merged.summary.groupsUpdated >= 1);
  assert.equal(merged.summary.ignoredComponents, parsed.stats.ignoredComponents);
  assert.equal(merged.summary.invalidLinks, parsed.stats.invalidLinks);

  const mergedNav = merged.nextState.groups.filter((g) => g.name === '常用导航');
  assert.equal(mergedNav.length, 1);
  const customGoogle = mergedNav[0]!.shortcuts.find((s) => s.url === 'https://www.google.com/')!;
  assert.equal(customGoogle.name, '我的Google自定义');
  assert.ok(customGoogle.iconData?.startsWith('data:image/png;base64,'));
  // Query/hash preserved and distinct variants kept.
  const devGroup = merged.nextState.groups.find((g) => g.name === '开发')!;
  assert.deepEqual(devGroup.shortcuts.map((s) => s.url), [
    'https://dev.example.com/docs?a=1#top',
    'https://dev.example.com/docs?a=1#bottom',
    'https://dev.example.com/docs?a=2#top',
  ]);
  assert.equal(merged.nextState.settings.activeGroupId, current.settings.activeGroupId);
  assert.equal(merged.nextState.settings.theme, 'dark');
  assert.equal(merged.nextState.settings.openInNewTab, true);
  assert.ok(merged.nextState.searchEngines.some((e) => e.name === '知乎'));
  assert.ok(merged.nextState.searchEngines.some((e) => e.name === 'Google')); // built-in preserved
  assert.ok(!allUrls(merged.nextState).some((u) => u.includes('folder-residual')));

  // Overwrite without confirmation must be refused.
  assert.throws(
    () => applyItabImport(parsed, current, { mode: 'overwrite' }),
    (error: unknown) => error instanceof ItabImportError && error.code === 'OVERWRITE_NOT_CONFIRMED',
  );
  assert.throws(
    () => applyItabImport(parsed, current, { mode: 'overwrite', confirmOverwrite: false }),
    (error: unknown) => error instanceof ItabImportError && error.code === 'OVERWRITE_NOT_CONFIRMED',
  );

  const overwritten = applyItabImport(parsed, current, { mode: 'overwrite', confirmOverwrite: true });
  assert.equal(overwritten.nextState.groups.length, 4);
  assert.equal(overwritten.summary.added, 9);
  assert.equal(overwritten.summary.duplicates, 1);
});

test('iTab safety limits: 10MiB file size, 10,000 nodes, 5,000 shortcuts and depth 8', () => {
  assert.throws(
    () => parseItabData('{"pad":"' + 'a'.repeat(MAX_ITAB_BYTES) + '"}'),
    (error: unknown) => error instanceof ItabImportError && error.code === 'FILE_TOO_LARGE',
  );

  // Node limit (>10,000 visited nodes)
  const tooManyNodes = Array.from({ length: MAX_ITAB_NODES }, (_, i) => (i === 0 ? { id: 'ok', name: 'ok', type: 'icon', url: 'https://ok.example/' } : null));
  assert.throws(
    () => parseItabData(JSON.stringify({ navConfig: [{ name: 'N', children: tooManyNodes }] })),
    (error: unknown) => error instanceof ItabImportError && error.code === 'LIMIT_EXCEEDED',
  );

  // Shortcut limit (5,000 max) while node count stays < 10,000
  const manyShortcuts = Array.from({ length: MAX_ITAB_SHORTCUTS + 1 }, (_, i) => ({
    id: `s${i}`, name: `S${i}`, type: 'icon', url: `https://site${i}.example.com/`,
  }));
  assert.throws(
    () => parseItabData(JSON.stringify({ navConfig: [{ name: 'M', children: manyShortcuts }] })),
    (error: unknown) => error instanceof ItabImportError && error.code === 'LIMIT_EXCEEDED',
  );
  // Exactly 5,000 shortcuts passes shortcut limit
  const exactShortcuts = manyShortcuts.slice(0, MAX_ITAB_SHORTCUTS);
  const exactParsed = parseItabData(JSON.stringify({ navConfig: [{ name: 'M', children: exactShortcuts }] }));
  assert.equal(exactParsed.stats.shortcutsExtracted, MAX_ITAB_SHORTCUTS);

  // Depth limit: top group is depth 1, its direct items depth 2; k nested folders put leaf at depth k+2.
  const makeNested = (folderCount: number) => {
    let node: Record<string, unknown> = { id: 'leaf', name: '叶子', type: 'icon', url: 'https://leaf.example/' };
    for (let i = 0; i < folderCount; i += 1) {
      node = { id: `f${i}`, name: `F${i}`, type: 'folder', url: 'https://folder-own.example/ignored', children: [node] };
    }
    return { navConfig: [{ id: 'top', name: '顶层', children: [node] }] };
  };
  assert.equal(MAX_ITAB_DEPTH, 8);
  const depthOk = makeNested(6); // leaf depth 8
  const okParsed = parseItabData(JSON.stringify(depthOk));
  assert.equal(okParsed.groups.length, 1);
  assert.equal(okParsed.groups[0]!.name, '顶层 / F5 / F4 / F3 / F2 / F1 / F0');

  const depthBad = makeNested(7); // leaf depth 9
  assert.throws(
    () => parseItabData(JSON.stringify(depthBad)),
    (error: unknown) => error instanceof ItabImportError && error.code === 'LIMIT_EXCEEDED',
  );
});

test('iTab overwrite requires confirmation and never runs on parse failure or zero valid shortcuts', () => {
  const emptySources = [
    { navConfig: [] },
    { navConfig: [{ name: '空', children: [] }] },
    { navConfig: [{ name: '仅组件', children: [{ type: 'component', url: 'https://c.example/' }, { type: 'icon', url: 'itab://add' }, { type: 'text', url: 'javascript:1' }] }] },
    { navConfig: [{ name: '仅文件夹残留链接', children: [{ type: 'folder', name: 'F', url: 'https://folder-only-url.example/', children: [] }] }] },
  ];
  for (const data of emptySources) {
    assert.throws(
      () => parseItabData(JSON.stringify(data)),
      (error: unknown) => error instanceof ItabImportError && error.code === 'NO_VALID_SHORTCUTS',
    );
  }

  assert.throws(() => parseItabData('{broken json'), (e: unknown) => e instanceof ItabImportError && e.code === 'INVALID_JSON');
  assert.throws(() => parseItabData('{"navConfig": "not-array"}'), (e: unknown) => e instanceof ItabImportError && e.code === 'INVALID_STRUCTURE');
  assert.throws(() => parseItabData('[]'), (e: unknown) => e instanceof ItabImportError && e.code === 'INVALID_STRUCTURE');

  // Even a hand-crafted parsed object with 0 shortcuts cannot overwrite.
  const current = createDefaultState();
  const fakeEmpty = {
    groups: [],
    searchEngines: [],
    settingsPatch: {},
    stats: { nodesVisited: 0, foldersExpanded: 0, topGroups: 0, shortcutsExtracted: 0, ignoredComponents: 0, invalidLinks: 0, skippedTotal: 0 },
  };
  assert.throws(
    () => applyItabImport(fakeEmpty, current, { mode: 'overwrite', confirmOverwrite: true }),
    (error: unknown) => error instanceof ItabImportError && error.code === 'NO_VALID_SHORTCUTS',
  );
  assert.equal(current.groups.length, 1);
});

test('exact summary numbers for merge and overwrite are consistent and non-destructive on existing icons', () => {
  const parsed = parseItabData(JSON.stringify(buildRealisticItab()));
  // 开发 group had 4 children -> 3 unique after 1 canonical duplicate.
  // 常用导航 group direct icon/text valid = google, blog, badcolor, http = 4.
  // folder 设计工具 = 1 (figma); nested 灵感库 = 1 (dribbble).
  // Total valid shortcut entries after per-group canonical dedupe = 4 + 1 + 1 + 3 = 9.
  // Within-source duplicates = dev-2 = 1 (plus no other internal duplicates).
  const overwrite = applyItabImport(parsed, createDefaultState(), { mode: 'overwrite', confirmOverwrite: true });
  assert.equal(overwrite.summary.duplicates, 1);
  assert.equal(overwrite.summary.added, 9);
  assert.equal(overwrite.summary.shortcutsTotal, 9);
  assert.equal(overwrite.summary.groupsTotal, 4);
  assert.equal(overwrite.summary.groupsAdded, 4);
  assert.equal(overwrite.summary.groupsUpdated, 0);
  assert.equal(overwrite.summary.ignoredComponents, parsed.stats.ignoredComponents);
  assert.equal(overwrite.summary.invalidLinks, parsed.stats.invalidLinks);
});
