import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  metaToHeader,
  buildOnce,
  watchAll,
  normalizeBaseUrl,
  normalizeBuildNumber,
  resolveCliOptions,
} from './build.mjs';

const BUILD_SCRIPT = fileURLToPath(new URL('./build.mjs', import.meta.url));

async function makeTempDir(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'my-userscripts-build-'));
  t.after(async () => {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  return dir;
}

async function pathExists(target) {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function writeScript(scriptsDir, id, meta, source = `console.log(${JSON.stringify(id)});\n`) {
  const dir = path.join(scriptsDir, id);
  await fs.mkdir(path.join(dir, 'src'), { recursive: true });
  await fs.writeFile(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
  await fs.writeFile(path.join(dir, 'src', 'index.ts'), source);
  return dir;
}

async function readDist(distDir, id) {
  return fs.readFile(path.join(distDir, `${id}.user.js`), 'utf8');
}

async function waitFor(check, description, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (err) {
      lastError = err;
    }
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  throw new Error(`Timed out waiting for: ${description}${lastError ? ` (${lastError.message})` : ''}`);
}

test('metaToHeader defaults missing or empty grant to "none" and supports string/array', () => {
  const base = { name: 'Demo', version: '1.0.0', match: ['https://example.com/*'] };

  const missing = metaToHeader(base);
  assert.match(missing, /^\/\/ ==UserScript==\n/);
  assert.match(missing, /\n\/\/ @grant none\n/);
  assert.match(missing, /\n\/\/ ==\/UserScript==$/);
  assert.ok(missing.indexOf('// @name Demo') < missing.indexOf('// @grant none'));

  const strGrant = metaToHeader({ ...base, grant: 'GM_xmlhttpRequest' });
  assert.match(strGrant, /\n\/\/ @grant GM_xmlhttpRequest\n/);
  assert.doesNotMatch(strGrant, /@grant none/);

  const arrGrant = metaToHeader({ ...base, grant: ['GM_setValue', 'GM_getValue'] });
  assert.match(arrGrant, /\/\/ @grant GM_setValue\n\/\/ @grant GM_getValue/);

  const emptyGrant = metaToHeader({ ...base, grant: [] });
  assert.match(emptyGrant, /\n\/\/ @grant none\n/);

  assert.throws(() => metaToHeader({ ...base, grant: ['none', 'GM_setValue'] }), /cannot be combined/);
  assert.throws(() => metaToHeader({ ...base, grant: ['GM_setValue', 'none'] }), /cannot be combined/);
});

test('buildOnce writes default grant headers and removes stale dist outputs', async (t) => {
  const root = await makeTempDir(t);
  const scriptsDir = path.join(root, 'scripts');
  const distDir = path.join(root, 'dist');
  await writeScript(scriptsDir, 'alpha', { name: 'Alpha', version: '1.0.0', match: ['https://example.com/*'] });
  await fs.mkdir(distDir, { recursive: true });
  await fs.writeFile(path.join(distDir, 'removed.user.js'), '// stale');

  await buildOnce({ scriptsDir, distDir });

  const code = await readDist(distDir, 'alpha');
  assert.ok(code.includes('// ==UserScript==\n'));
  assert.ok(code.includes('// @grant none\n'));
  assert.ok(code.includes('// ==/UserScript=='));
  await assert.rejects(fs.access(path.join(distDir, 'removed.user.js')));
});

test('watchAll refreshes headers on meta change, recovers from bad meta/rebuild errors, and handles add/remove', async (t) => {
  const root = await makeTempDir(t);
  const scriptsDir = path.join(root, 'scripts');
  const distDir = path.join(root, 'dist');

  const alphaMeta = { name: 'Alpha', version: '1.0.0', match: ['https://alpha.example/*'] };
  const betaMeta = { name: 'Beta', version: '1.0.0', match: ['https://beta.example/*'] };
  const alphaDir = await writeScript(scriptsDir, 'alpha', alphaMeta, 'console.log("alpha-v1");\n');
  await writeScript(scriptsDir, 'beta', betaMeta);

  const watcher = await watchAll({ scriptsDir, distDir, serve: false, debounceMs: 40 });
  t.after(() => watcher.close());

  await waitFor(async () => {
    const code = await readDist(distDir, 'alpha');
    return code.includes('// @grant none') && code.includes('alpha-v1');
  }, 'initial alpha build');

  // 1. Changing meta.json updates banner without touching source.
  await fs.writeFile(
    path.join(alphaDir, 'meta.json'),
    JSON.stringify({ ...alphaMeta, version: '2.0.0', grant: 'GM_setValue' }),
  );
  await waitFor(async () => {
    const code = await readDist(distDir, 'alpha');
    return code.includes('// @version 2.0.0') && code.includes('// @grant GM_setValue') && !code.includes('// @grant none');
  }, 'meta.json header refresh');

  // 2. Corrupted meta.json does not crash watch or block other scripts; recovers once fixed.
  await fs.writeFile(path.join(alphaDir, 'meta.json'), '{"name": "Alpha", broken');
  await new Promise((resolve) => setTimeout(resolve, 300));
  await fs.writeFile(
    path.join(scriptsDir, 'beta', 'meta.json'),
    JSON.stringify({ ...betaMeta, version: '1.1.0' }),
  );
  await waitFor(async () => {
    const code = await readDist(distDir, 'beta');
    return code.includes('// @version 1.1.0');
  }, 'beta rebuild while alpha meta broken');

  // 2b. Invalid mixed grant in watch also recovers when fixed.
  await fs.writeFile(
    path.join(alphaDir, 'meta.json'),
    JSON.stringify({ ...alphaMeta, version: '2.1.0', grant: ['none', 'GM_setValue'] }),
  );
  await new Promise((resolve) => setTimeout(resolve, 300));
  await fs.writeFile(
    path.join(alphaDir, 'meta.json'),
    JSON.stringify({ ...alphaMeta, version: '2.1.1', grant: [] }),
  );
  await waitFor(async () => {
    const code = await readDist(distDir, 'alpha');
    return code.includes('// @version 2.1.1') && code.includes('// @grant none');
  }, 'recovery after invalid meta.json and invalid grant');

  // 2c. Source rebuild failure releases new context and recovers on next fix.
  await fs.writeFile(path.join(alphaDir, 'src', 'index.ts'), 'import "./does-not-exist.ts";\n');
  await new Promise((resolve) => setTimeout(resolve, 300));
  await fs.writeFile(path.join(alphaDir, 'src', 'index.ts'), 'console.log("alpha-recovered");\n');
  await waitFor(async () => {
    const code = await readDist(distDir, 'alpha');
    return code.includes('alpha-recovered');
  }, 'recovery after failed esbuild rebuild');

  // 3. Adding and removing scripts syncs contexts and dist outputs.
  await writeScript(scriptsDir, 'gamma', { name: 'Gamma', version: '0.1.0', match: ['https://gamma.example/*'] });
  await waitFor(async () => {
    const code = await readDist(distDir, 'gamma');
    return code.includes('// @name Gamma') && code.includes('// @grant none');
  }, 'newly added script built');

  await fs.rm(alphaDir, { recursive: true, force: true });
  await waitFor(async () => {
    try {
      await fs.access(path.join(distDir, 'alpha.user.js'));
      return false;
    } catch {
      return true;
    }
  }, 'deleted script dist output removed');

  await watcher.close();
});

test('normalizeBaseUrl normalizes trailing slash and preserves subpaths and local ports', () => {
  assert.equal(normalizeBaseUrl('https://bubublog.github.io/my-userscripts'), 'https://bubublog.github.io/my-userscripts/');
  assert.equal(
    normalizeBaseUrl('https://bubublog.github.io/my-userscripts/'),
    'https://bubublog.github.io/my-userscripts/',
  );
  assert.equal(normalizeBaseUrl('https://example.com'), 'https://example.com/');
  assert.equal(normalizeBaseUrl('http://127.0.0.1:18423/dev'), 'http://127.0.0.1:18423/dev/');
  assert.equal(normalizeBaseUrl('http://127.0.0.1'), 'http://127.0.0.1/');
});

test('normalizeBaseUrl rejects unsafe protocols, credentials, query, hash, newlines and control chars', () => {
  const badUrls = [
    '',
    'not a url',
    'http://example.com/scripts/',
    'http://localhost:18423/',
    'ftp://example.com/',
    'javascript:alert(1)',
    'https://user:pass@example.com/',
    'https://user@example.com/',
    'https://example.com/scripts?token=1',
    'https://example.com/scripts?',
    'https://example.com/scripts#frag',
    'https://example.com/scripts#',
    'https://example.com/scripts/\n',
    'https://example.com/scripts/\r\nX-Inject: 1',
    '\thttps://example.com/',
    'https://example.com/a\x00b/',
  ];
  for (const value of badUrls) {
    assert.throws(() => normalizeBaseUrl(value), undefined, `expected rejection for ${JSON.stringify(value)}`);
  }
});

test('resolveCliOptions resolves CLI over env and rejects publish flags with --watch', () => {
  const env = {
    USERSCRIPT_BASE_URL: 'https://env.example.com/base/',
    USERSCRIPT_BUILD_NUMBER: '7',
  };
  const fromEnv = resolveCliOptions([], env);
  assert.deepEqual(fromEnv, {
    watch: false,
    site: false,
    baseUrl: 'https://env.example.com/base/',
    buildNumber: '7',
  });

  const fromCli = resolveCliOptions(
    ['--base-url', 'https://cli.example.com/root/', '--build-number', '42', '--site'],
    env,
  );
  assert.deepEqual(fromCli, {
    watch: false,
    site: true,
    baseUrl: 'https://cli.example.com/root/',
    buildNumber: '42',
  });

  assert.throws(() => resolveCliOptions(['--watch', '--base-url', 'https://example.com'], {}), /--watch/);
  assert.throws(() => resolveCliOptions(['--watch', '--site'], {}), /--watch/);
  assert.throws(() => resolveCliOptions(['--watch', '--build-number', '1'], {}), /--watch/);

  for (const extra of [['--base-url', 'https://example.com'], ['--site'], ['--build-number', '3']]) {
    const result = spawnSync(process.execPath, [BUILD_SCRIPT, '--watch', ...extra], {
      encoding: 'utf8',
      timeout: 15000,
    });
    assert.notEqual(result.status, 0, `CLI should exit non-zero for --watch ${extra.join(' ')}`);
    assert.match(result.stderr, /--watch/);
  }
});

test('buildOnce default build stays backward compatible without release metadata or site files', async (t) => {
  const root = await makeTempDir(t);
  const scriptsDir = path.join(root, 'scripts');
  const distDir = path.join(root, 'dist');
  await writeScript(scriptsDir, 'plain', {
    name: 'Plain',
    version: '1.2.3',
    match: ['https://example.com/*'],
  });

  await buildOnce({ scriptsDir, distDir });
  const code = await readDist(distDir, 'plain');
  assert.ok(code.includes('// @version 1.2.3'));
  assert.doesNotMatch(code, /@updateURL/);
  assert.doesNotMatch(code, /@downloadURL/);
  assert.equal(await pathExists(path.join(distDir, 'plain.meta.js')), false);
  assert.equal(await pathExists(path.join(distDir, 'index.html')), false);
  assert.equal(await pathExists(path.join(distDir, '.nojekyll')), false);
});

test('buildOnce release mode bumps 4-part version, injects update URLs, and emits identical .meta.js header', async (t) => {
  const root = await makeTempDir(t);
  const scriptsDir = path.join(root, 'scripts');
  const distDir = path.join(root, 'dist');
  await writeScript(scriptsDir, 'alpha', {
    name: 'Alpha',
    version: '0.3.1',
    description: 'Release test',
    match: ['https://example.com/*'],
  });
  const baseUrl = 'https://bubublog.github.io/my-userscripts/';

  await buildOnce({ scriptsDir, distDir, baseUrl, buildNumber: '42' });

  const code = await readDist(distDir, 'alpha');
  const metaJs = await fs.readFile(path.join(distDir, 'alpha.meta.js'), 'utf8');
  assert.ok(metaJs.startsWith('// ==UserScript==\n'));
  assert.ok(metaJs.endsWith('// ==/UserScript==\n'));
  assert.ok(metaJs.includes('// @version 0.3.1.42\n'));
  assert.ok(metaJs.includes(`// @updateURL ${baseUrl}alpha.meta.js\n`));
  assert.ok(metaJs.includes(`// @downloadURL ${baseUrl}alpha.user.js\n`));
  assert.ok(!metaJs.includes('console.log'));
  assert.ok(code.startsWith(metaJs), '.user.js header must match .meta.js byte-for-byte');
  assert.ok(code.length > metaJs.length, '.user.js should have script body after header');
});

test('buildOnce rejects invalid buildNumber, non-3-part base version, and unsafe dirName', async (t) => {
  const root = await makeTempDir(t);
  const scriptsDir = path.join(root, 'scripts');
  const distDir = path.join(root, 'dist');
  await writeScript(scriptsDir, 'alpha', { name: 'Alpha', version: '1.0.0' });

  for (const bad of ['0', '-1', 'abc', '01', '1.5', '12\n', ' 3']) {
    await assert.rejects(buildOnce({ scriptsDir, distDir, buildNumber: bad }), /buildNumber/);
    assert.throws(() => normalizeBuildNumber(bad));
  }
  assert.equal(normalizeBuildNumber(12), '12');

  await writeScript(scriptsDir, 'badver', { name: 'Bad', version: '1.2' });
  await assert.rejects(
    buildOnce({ scriptsDir, distDir, buildNumber: '1' }),
    /three numeric parts/,
  );
  await fs.rm(path.join(scriptsDir, 'badver'), { recursive: true, force: true });

  await writeScript(scriptsDir, 'bad name!', { name: 'BadDir', version: '1.0.0' });
  await assert.rejects(buildOnce({ scriptsDir, distDir }), /Unsafe script directory name/);
});

test('buildOnce preserves explicit updateURL/downloadURL pair and rejects single URL in release mode', async (t) => {
  const root = await makeTempDir(t);
  const scriptsDir = path.join(root, 'scripts');
  const distDir = path.join(root, 'dist');
  const customUpdate = 'https://cdn.example.com/custom/meta.js';
  const customDownload = 'https://cdn.example.com/custom/script.user.js';

  await writeScript(scriptsDir, 'paired', {
    name: 'Paired',
    version: '2.0.0',
    updateURL: customUpdate,
    downloadURL: customDownload,
  });
  await buildOnce({
    scriptsDir,
    distDir,
    baseUrl: 'https://pages.example.com/repo/',
    buildNumber: '5',
  });
  const metaJs = await fs.readFile(path.join(distDir, 'paired.meta.js'), 'utf8');
  assert.ok(metaJs.includes(`// @updateURL ${customUpdate}\n`));
  assert.ok(metaJs.includes(`// @downloadURL ${customDownload}\n`));
  assert.ok(metaJs.includes('// @version 2.0.0.5\n'));

  await writeScript(scriptsDir, 'only-update', {
    name: 'OnlyUpdate',
    version: '1.0.0',
    updateURL: customUpdate,
  });
  await assert.rejects(
    buildOnce({ scriptsDir, distDir, baseUrl: 'https://pages.example.com/repo/' }),
    /both updateURL and downloadURL/,
  );
  await fs.rm(path.join(scriptsDir, 'only-update'), { recursive: true, force: true });

  await writeScript(scriptsDir, 'only-download', {
    name: 'OnlyDownload',
    version: '1.0.0',
    downloadURL: customDownload,
  });
  await assert.rejects(
    buildOnce({ scriptsDir, distDir, buildNumber: '3' }),
    /both updateURL and downloadURL/,
  );

  await fs.rm(path.join(scriptsDir, 'only-download'), { recursive: true, force: true });
  await writeScript(scriptsDir, 'paired', {
    name: 'Paired',
    version: '2.0.0',
    updateURL: 'javascript:alert(1)',
    downloadURL: customDownload,
  });
  await assert.rejects(buildOnce({ scriptsDir, distDir }), /http/);
});

test('buildOnce --site generates escaped index.html with relative links and .nojekyll', async (t) => {
  const root = await makeTempDir(t);
  const scriptsDir = path.join(root, 'scripts');
  const distDir = path.join(root, 'dist');
  await writeScript(scriptsDir, 'alpha', {
    name: 'Alpha <script>alert("x")</script> & "Q"',
    version: '0.1.0',
    description: 'Desc <b>bold</b> & \'single\'',
    match: ['https://example.com/*', 'https://sub.example.org/path', 'https://example.com/other*'],
  });

  await buildOnce({
    scriptsDir,
    distDir,
    site: true,
    baseUrl: 'https://bubublog.github.io/my-userscripts/',
    buildNumber: '9',
  });

  const html = await fs.readFile(path.join(distDir, 'index.html'), 'utf8');
  assert.ok(!html.includes('<script>alert("x")</script>'));
  assert.ok(html.includes('Alpha &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &quot;Q&quot;'));
  assert.ok(html.includes('Desc &lt;b&gt;bold&lt;/b&gt; &amp; &#39;single&#39;'));
  assert.ok(html.includes('v0.1.0.9'));
  assert.ok(html.includes('href="alpha.user.js"'));
  assert.ok(html.includes('href="alpha.meta.js"'));
  assert.ok(html.includes('example.com'));
  assert.doesNotMatch(html, /<script\s+src=/i);

  const nojekyll = await fs.readFile(path.join(distDir, '.nojekyll'), 'utf8');
  assert.equal(nojekyll, '');
});

test('buildOnce cleans stale release artifacts on empty scripts, deleted scripts, and normal rebuild', async (t) => {
  const root = await makeTempDir(t);
  const scriptsDir = path.join(root, 'scripts');
  const distDir = path.join(root, 'dist');
  await fs.mkdir(scriptsDir, { recursive: true });
  await fs.mkdir(distDir, { recursive: true });
  for (const f of ['ghost.user.js', 'ghost.meta.js', 'index.html', '.nojekyll']) {
    await fs.writeFile(path.join(distDir, f), 'stale');
  }

  // 1. Empty scripts/ cleans all managed stale outputs.
  await buildOnce({ scriptsDir, distDir });
  for (const f of ['ghost.user.js', 'ghost.meta.js', 'index.html', '.nojekyll']) {
    assert.equal(await pathExists(path.join(distDir, f)), false, `${f} should be removed`);
  }

  // 2. Deleted script removes both .user.js and .meta.js in release build.
  await writeScript(scriptsDir, 'alpha', { name: 'Alpha', version: '1.0.0' });
  const betaDir = await writeScript(scriptsDir, 'beta', { name: 'Beta', version: '1.0.0' });
  const release = {
    scriptsDir,
    distDir,
    baseUrl: 'https://bubublog.github.io/my-userscripts/',
    buildNumber: '11',
    site: true,
  };
  await buildOnce(release);
  assert.equal(await pathExists(path.join(distDir, 'alpha.meta.js')), true);

  await fs.rm(betaDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  await buildOnce(release);
  assert.equal(await pathExists(path.join(distDir, 'beta.user.js')), false);
  assert.equal(await pathExists(path.join(distDir, 'beta.meta.js')), false);
  assert.equal(await pathExists(path.join(distDir, 'alpha.user.js')), true);
  assert.equal(await pathExists(path.join(distDir, 'alpha.meta.js')), true);

  // 3. Switching back to normal build removes release-only artifacts.
  await buildOnce({ scriptsDir, distDir });
  assert.equal(await pathExists(path.join(distDir, 'alpha.user.js')), true);
  assert.equal(await pathExists(path.join(distDir, 'alpha.meta.js')), false);
  assert.equal(await pathExists(path.join(distDir, 'index.html')), false);
  assert.equal(await pathExists(path.join(distDir, '.nojekyll')), false);
  const code = await readDist(distDir, 'alpha');
  assert.ok(code.includes('// @version 1.0.0\n'));
  assert.doesNotMatch(code, /@updateURL/);
});
