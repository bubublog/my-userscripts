import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { metaToHeader, buildOnce, watchAll } from './build.mjs';

async function makeTempDir(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'my-userscripts-build-'));
  t.after(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });
  return dir;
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
