import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, unlinkSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EXT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT_DIR = path.resolve(EXT_DIR, '..', '..');
const DIST_EXT_DIR = path.join(ROOT_DIR, 'dist', 'extensions', 'minimal-newtab');

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

function assertCleanMarkupAndScript(content: string, label: string): void {
  for (const banned of ['inner' + 'HTML', 'outer' + 'HTML', 'insertAdjacent' + 'HTML', 'document.' + 'write']) {
    assert.equal(content.includes(banned), false, `${label} contains forbidden sink token: ${banned}`);
  }
}

test('source code and built output contain zero dangerous DOM/HTML sinks, inline scripts/styles or handlers', () => {
  const srcFiles = walkFiles(path.join(EXT_DIR, 'src')).filter((file) => file.endsWith('.ts'));
  assert.ok(srcFiles.length >= 10);
  for (const file of srcFiles) {
    const text = readFileSync(file, 'utf8');
    assertCleanMarkupAndScript(text, file);
    assert.equal(/setAttribute\s*\(\s*['"`]style['"`]/i.test(text), false, `${file} uses setAttribute(style)`);
    assert.equal(/\.cssText\s*=/.test(text), false, `${file} assigns cssText`);
    assert.equal(/\.innerHTML\b|\.outerHTML\b/.test(text), false, file);
  }

  const html = readFileSync(path.join(EXT_DIR, 'newtab.html'), 'utf8');
  assertCleanMarkupAndScript(html, 'newtab.html');
  assert.equal(/<style\b/i.test(html), false, 'newtab.html must not contain <style>');
  assert.equal(/\sstyle\s*=/i.test(html), false, 'newtab.html must not contain HTML style="..."');
  assert.equal(/\son[a-z]+\s*=/i.test(html), false, 'newtab.html must not contain inline on* handlers');

  const scriptTags = Array.from(html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi));
  assert.equal(scriptTags.length, 1);
  for (const match of scriptTags) {
    assert.match(match[1]!, /\bsrc\s*=\s*["']\.\/newtab\.js["']/);
    assert.equal(match[2]!.trim(), '', 'script tag body must be empty (external script only)');
  }
  assert.equal((html.match(/<script\b/gi) ?? []).length, scriptTags.length);

  const css = readFileSync(path.join(EXT_DIR, 'styles.css'), 'utf8');
  assertCleanMarkupAndScript(css, 'styles.css');
  assert.equal(/@import\b/i.test(css), false, 'styles.css must not @import');
  assert.equal(/url\s*\(\s*['"]?https?:/i.test(css), false, 'styles.css must not load remote URLs');
  assert.equal(/transition\s*:\s*all\b/i.test(css), false, 'styles.css must not use transition: all');

  // Icon strategy never touches third-party remote icon services.
  for (const file of srcFiles) {
    const text = readFileSync(file, 'utf8');
    assert.equal(text.includes('/s2/favicons'), false, file);
    assert.equal(text.includes('icons.duckduckgo.com'), false, file);
  }
});

test('manifest.json strictly conforms to MV3 newtab override, exact permissions, CSP and valid PNG icons', () => {
  const manifest = JSON.parse(readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8')) as Record<string, unknown>;
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.chrome_url_overrides, { newtab: 'newtab.html' });
  assert.deepEqual(manifest.permissions, ['storage', 'favicon']);
  assert.deepEqual(manifest.host_permissions, ['https://www.bing.com/*', 'https://cn.bing.com/*']);
  assert.equal('background' in manifest, false);
  assert.equal('content_scripts' in manifest, false);
  assert.equal('web_accessible_resources' in manifest, false);
  assert.equal('content_security_policy' in manifest, true);
  const csp = (manifest.content_security_policy as Record<string, unknown>).extension_pages;
  assert.equal(
    csp,
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src https://www.bing.com https://cn.bing.com; object-src 'none'; base-uri 'none'; frame-src 'none'",
  );

  const icons = manifest.icons as Record<string, string>;
  assert.deepEqual(Object.keys(icons).sort(), ['128', '16', '32', '48']);
  for (const rel of Object.values(icons)) {
    const bytes = readFileSync(path.join(EXT_DIR, rel));
    assert.deepEqual(Array.from(bytes.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10], `${rel} must be valid PNG`);
    assert.ok(bytes.length > 60);
  }
});

test('build.mjs only cleans dist/extensions/minimal-newtab, outputs complete loadable extension and clean bundle', () => {
  const distDir = path.join(ROOT_DIR, 'dist');
  mkdirSync(distDir, { recursive: true });
  mkdirSync(DIST_EXT_DIR, { recursive: true });
  const sentinel = path.join(distDir, '__newtab_build_sentinel_keep__.txt');
  const staleFile = path.join(DIST_EXT_DIR, '__stale_marker__.tmp');
  writeFileSync(sentinel, 'keep');
  writeFileSync(staleFile, 'stale');

  try {
    execFileSync(process.execPath, [path.join(EXT_DIR, 'build.mjs')], { cwd: ROOT_DIR, stdio: 'pipe' });
    assert.equal(existsSync(sentinel), true, 'build must not wipe other files in dist/');
    assert.equal(existsSync(staleFile), false, 'build must clean stale files inside dist/extensions/minimal-newtab');

    for (const rel of ['manifest.json', 'newtab.html', 'styles.css', 'newtab.js', 'icons/icon16.png', 'icons/icon32.png', 'icons/icon48.png', 'icons/icon128.png']) {
      assert.equal(existsSync(path.join(DIST_EXT_DIR, rel)), true, `missing built artifact ${rel}`);
    }

    const bundle = readFileSync(path.join(DIST_EXT_DIR, 'newtab.js'), 'utf8');
    assertCleanMarkupAndScript(bundle, 'built newtab.js');
    assert.equal(/setAttribute\s*\(\s*['"`]style['"`]/i.test(bundle), false);
    assert.ok(bundle.includes('/_favicon/'), 'bundle uses chrome runtime favicon endpoint');
    assert.equal(bundle.includes('/s2/favicons'), false);

    const builtHtml = readFileSync(path.join(DIST_EXT_DIR, 'newtab.html'), 'utf8');
    assertCleanMarkupAndScript(builtHtml, 'built newtab.html');
    assert.equal(/<style\b|\sstyle\s*=/i.test(builtHtml), false);

    const builtManifest = JSON.parse(readFileSync(path.join(DIST_EXT_DIR, 'manifest.json'), 'utf8')) as Record<string, unknown>;
    assert.deepEqual(builtManifest.permissions, ['storage', 'favicon']);
  } finally {
    if (existsSync(sentinel)) unlinkSync(sentinel);
  }
});
