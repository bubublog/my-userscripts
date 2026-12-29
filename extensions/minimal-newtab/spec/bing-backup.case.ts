import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_WALLPAPER_MIMES,
  MAX_WALLPAPER_BYTES,
  WALLPAPER_TIMEOUT_MS,
  WallpaperError,
  extractBingImageInfo,
  getLocalDateKey,
  needsWallpaperRefresh,
  normalizeWallpaperMime,
  readLimitedBody,
  sniffImageMime,
  validateBingImageUrl,
} from '../src/core/bing.ts';
import { MAX_BACKUP_BYTES, BackupError, parseBackup, serializeBackup } from '../src/core/backup.ts';
import { createDefaultState } from '../src/core/state.ts';
import type { AppState } from '../src/core/types.ts';

const tinyData = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0ioAAAAASUVORK5CYII=';

test('Bing image URL validation enforces exact HTTPS host, default port, no userinfo and /th path', () => {
  assert.equal(
    validateBingImageUrl('https://www.bing.com/th?id=OHR.Test_1920x1080.jpg'),
    'https://www.bing.com/th?id=OHR.Test_1920x1080.jpg',
  );
  assert.equal(
    validateBingImageUrl('https://cn.bing.com/th?id=OHR.Test_1920x1080.jpg'),
    'https://cn.bing.com/th?id=OHR.Test_1920x1080.jpg',
  );
  assert.equal(
    validateBingImageUrl('/th?id=OHR.Rel_1920x1080.jpg', 'https://cn.bing.com'),
    'https://cn.bing.com/th?id=OHR.Rel_1920x1080.jpg',
  );

  const rejected: unknown[] = [
    'http://www.bing.com/th?id=1',
    'https://user:pw@www.bing.com/th?id=1',
    'https://user@www.bing.com/th?id=1',
    'https://evil.bing.com/th?id=1',
    'https://www.bing.com.evil.com/th?id=1',
    'https://bing.com/th?id=1',
    'https://www.bing.com./th?id=1',
    'https://www.bing.com:8443/th?id=1',
    'https://www.bing.com/images/foo.jpg',
    'https://www.bing.com/th/../admin',
    'https://www.bing.com/th/%2e%2e/admin',
    'https://bing.evil.com/th?id=1',
    '//evil.com/th?id=1',
    'javascript:alert(1)',
    'data:image/png;base64,xxx',
    '',
    '   ',
    'https://www.bing.com/th?id=1 with space',
    null,
    undefined,
    42,
  ];
  for (const item of rejected) {
    assert.equal(validateBingImageUrl(item), null, `expected reject: ${String(item)}`);
  }
  // Untrusted baseOrigin is never trusted for relative URLs.
  assert.equal(validateBingImageUrl('/th?id=1', 'https://evil.com'), null);
  assert.equal(validateBingImageUrl('https://evil.com/th?id=1', 'https://www.bing.com'), null);
});

test('extractBingImageInfo parses real archive shape with urlbase fallback and safe metadata', () => {
  const sample = {
    images: [
      {
        startdate: '20251229',
        enddate: '20251230',
        url: '/th?id=OHR.Penguins_ZH-CN1234567890_1920x1080.jpg&pid=hp&w=1920&h=1080',
        urlbase: '/th?id=OHR.Penguins_ZH-CN1234567890',
        copyright: '南极洲的企鹅 (© Example Nature Photo)',
      },
    ],
  };
  const info = extractBingImageInfo(sample);
  assert.ok(info);
  assert.equal(info.imageUrl, 'https://www.bing.com/th?id=OHR.Penguins_ZH-CN1234567890_1920x1080.jpg&pid=hp&w=1920&h=1080');
  assert.equal(info.imageId, 'OHR.Penguins_ZH-CN1234567890_1920x1080.jpg');
  assert.ok(info.copyright.includes('南极洲'));

  const cnInfo = extractBingImageInfo(sample, 'https://cn.bing.com');
  assert.ok(cnInfo?.imageUrl.startsWith('https://cn.bing.com/th?'));

  const urlbaseOnly = extractBingImageInfo({ images: [{ urlbase: '/th?id=OHR.OnlyBase', copyright: 'Caption' }] });
  assert.equal(urlbaseOnly?.imageUrl, 'https://www.bing.com/th?id=OHR.OnlyBase_1920x1080.jpg');

  assert.equal(extractBingImageInfo(null), null);
  assert.equal(extractBingImageInfo({}), null);
  assert.equal(extractBingImageInfo({ images: [] }), null);
  assert.equal(extractBingImageInfo({ images: [{ url: 'http://www.bing.com/th?id=x' }] }), null);
});

test('Bing local date & staleness checks use local calendar day and reject invalid dates', () => {
  assert.equal(WALLPAPER_TIMEOUT_MS, 8000);
  assert.equal(MAX_WALLPAPER_BYTES, 8 * 1024 * 1024);

  const now = new Date(2025, 11, 31, 23, 59, 30);
  assert.equal(getLocalDateKey(now), '2025-12-31');
  const justAfterMidnight = new Date(2026, 0, 1, 0, 0, 1);
  assert.equal(getLocalDateKey(justAfterMidnight), '2026-01-01');

  // Early local morning may differ from UTC date (in UTC+ timezones); must use local getters.
  const earlyMorning = new Date(2025, 2, 1, 0, 15, 0);
  assert.equal(getLocalDateKey(earlyMorning), '2025-03-01');

  assert.equal(needsWallpaperRefresh({ localDate: '2025-12-31' }, now), false);
  assert.equal(needsWallpaperRefresh({ localDate: '2025-12-30' }, now), true);
  assert.equal(needsWallpaperRefresh({ localDate: '2025-12-31' }, justAfterMidnight), true);
  assert.equal(needsWallpaperRefresh(null, now), true);
  assert.equal(needsWallpaperRefresh(undefined, now), true);
  assert.equal(needsWallpaperRefresh({ localDate: 'not-a-date' }, now), true);
  assert.equal(needsWallpaperRefresh({ localDate: '2025-1-1' }, now), true);
});

test('wallpaper MIME allowlist and magic-byte sniffing block SVG/HTML/gif spoofing', () => {
  assert.deepEqual(ALLOWED_WALLPAPER_MIMES, ['image/jpeg', 'image/png', 'image/webp']);
  assert.equal(normalizeWallpaperMime('image/jpeg; charset=binary'), 'image/jpeg');
  assert.equal(normalizeWallpaperMime(' IMAGE/WEBP '), 'image/webp');
  assert.equal(normalizeWallpaperMime('image/png'), 'image/png');
  assert.equal(normalizeWallpaperMime('image/svg+xml'), null);
  assert.equal(normalizeWallpaperMime('text/html'), null);
  assert.equal(normalizeWallpaperMime('image/gif'), null);
  assert.equal(normalizeWallpaperMime(null), null);

  assert.equal(sniffImageMime(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0])), 'image/jpeg');
  assert.equal(
    sniffImageMime(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0])),
    'image/png',
  );
  assert.equal(
    sniffImageMime(new TextEncoder().encode('RIFF\x00\x00\x00\x00WEBPVP8 ')),
    'image/webp',
  );
  assert.equal(sniffImageMime(new TextEncoder().encode('<svg onload=alert(1)>')), null);
  assert.equal(sniffImageMime(new TextEncoder().encode('GIF89a')), null);
  assert.equal(sniffImageMime(new Uint8Array([0xff, 0xd8])), null);
});

test('readLimitedBody enforces byte caps on streams and arrayBuffer, cancels oversized streams early', async () => {
  const okStream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array([1, 2, 3]));
      controller.enqueue(new Uint8Array([4, 5]));
      controller.close();
    },
  });
  const merged = await readLimitedBody({ body: okStream, async arrayBuffer() { return new ArrayBuffer(0); } }, 5);
  assert.deepEqual(Array.from(merged), [1, 2, 3, 4, 5]);

  let cancelled = false;
  const overStream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(6).fill(1));
      controller.enqueue(new Uint8Array(6).fill(2));
    },
    cancel() {
      cancelled = true;
    },
  });
  await assert.rejects(
    () => readLimitedBody({ body: overStream, async arrayBuffer() { return new ArrayBuffer(0); } }, 10),
    (error: unknown) => error instanceof WallpaperError && error.code === 'TOO_LARGE',
  );
  assert.equal(cancelled, true);

  // Content-Length pre-check rejects before touching body.
  let arrayBufferCalled = false;
  await assert.rejects(
    () =>
      readLimitedBody(
        {
          body: null,
          headers: { get: (name: string) => (name.toLowerCase() === 'content-length' ? String(MAX_WALLPAPER_BYTES + 1) : null) },
          async arrayBuffer() {
            arrayBufferCalled = true;
            return new ArrayBuffer(8);
          },
        },
        MAX_WALLPAPER_BYTES,
      ),
    (error: unknown) => error instanceof WallpaperError && error.code === 'TOO_LARGE',
  );
  assert.equal(arrayBufferCalled, false);

  // arrayBuffer fallback cap
  await assert.rejects(
    () => readLimitedBody({ body: null, async arrayBuffer() { return new Uint8Array(12).buffer; } }, 8),
    (error: unknown) => error instanceof WallpaperError && error.code === 'TOO_LARGE',
  );
});

test('backup serialize/parse round-trip keeps local data icons, excludes wallpaper cache, rejects invalid payloads', () => {
  const base = createDefaultState();
  base.settings.theme = 'dark';
  base.settings.openInNewTab = true;
  base.groups[0]!.shortcuts.push({
    id: 'local-icon',
    name: '本地图标站',
    url: 'https://localicon.example/',
    iconData: tinyData,
    iconText: '本',
    backgroundColor: '#112233',
    useFavicon: true,
  });
  // Simulate stray wallpaper fields in input: must never be exported.
  const dirty = { ...base, wallpaperCache: { blob: 'WALLPAPER_BLOB_SENTINEL' }, blob: 'WALLPAPER_BLOB_SENTINEL' } as unknown as AppState;
  const json = serializeBackup(dirty);
  assert.ok(!json.includes('WALLPAPER_BLOB_SENTINEL'));
  const parsedRaw = JSON.parse(json) as Record<string, unknown>;
  assert.deepEqual(Object.keys(parsedRaw), ['schemaVersion', 'settings', 'groups', 'searchEngines']);
  assert.equal(parsedRaw.schemaVersion, 1);

  const roundTrip = parseBackup(json);
  assert.deepEqual(roundTrip, base);
  assert.deepEqual(parseBackup('\uFEFF' + json), roundTrip);

  // Tampered fields are sanitized or stripped.
  const tampered = JSON.parse(json) as Record<string, unknown>;
  (tampered.groups as Array<Record<string, unknown>>)[0]!.shortcuts = [
    ...( (tampered.groups as Array<{ shortcuts: unknown[] }>)[0]!.shortcuts as unknown[]),
    { id: 'evil', name: 'evil', url: 'javascript:alert(1)' },
    { id: 'src', name: 'src', url: 'https://good.example/', src: 'https://evil-cdn.example/x.png' },
  ];
  tampered.wallpaperCache = { localDate: '2025-01-01', blob: 'INJECTED' };
  const cleaned = parseBackup(JSON.stringify(tampered));
  assert.equal(cleaned.groups[0]!.shortcuts.some((s) => s.url.startsWith('javascript:')), false);
  assert.ok(!('src' in cleaned.groups[0]!.shortcuts.at(-1)!));
  assert.ok(!('wallpaperCache' in cleaned));
  assert.equal(cleaned.groups[0]!.shortcuts.find((s) => s.id === 'local-icon')?.iconData, tinyData);

  const expectCode = (text: string, code: string) => {
    assert.throws(
      () => parseBackup(text),
      (error: unknown) => error instanceof BackupError && error.code === code,
    );
  };
  expectCode('{not json', 'INVALID_JSON');
  expectCode('[]', 'INVALID_BACKUP');
  expectCode('{"schemaVersion":2}', 'UNSUPPORTED_VERSION');
  expectCode('{"schemaVersion":1,"searchEngines":[1]}', 'INVALID_BACKUP');
  expectCode('{"schemaVersion":1,"groups":[1],"searchEngines":[]}', 'INVALID_BACKUP');
  expectCode(' '.repeat(MAX_BACKUP_BYTES + 1), 'FILE_TOO_LARGE');
});
