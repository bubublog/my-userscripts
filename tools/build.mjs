import { build, context } from 'esbuild';
import { createServer } from 'node:http';
import { existsSync, promises as fs, watch as fsWatch } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPTS_DIR = path.join(ROOT, 'scripts');
const DIST_DIR = path.join(ROOT, 'dist');
const WATCH_HOST = '127.0.0.1';
const WATCH_PORT = 18423;

// Ordered metadata keys for stable ==UserScript== headers.
const META_KEYS = [
  ['name', 'name'],
  ['namespace', 'namespace'],
  ['version', 'version'],
  ['description', 'description'],
  ['author', 'author'],
  ['license', 'license'],
  ['match', 'match'],
  ['include', 'include'],
  ['exclude', 'exclude'],
  ['grant', 'grant'],
  ['connect', 'connect'],
  ['runAt', 'run-at'],
  ['noframes', 'noframes'],
  ['updateURL', 'updateURL'],
  ['downloadURL', 'downloadURL'],
  ['supportURL', 'supportURL'],
];

export function normalizeGrant(grant) {
  const values = (Array.isArray(grant) ? grant : [grant]).filter(
    (item) => item !== undefined && item !== null && item !== '',
  );
  if (values.length === 0) return 'none';
  if (values.includes('none') && values.some((item) => item !== 'none')) {
    throw new Error(`Invalid @grant: "none" cannot be combined with other grants (${values.join(', ')})`);
  }
  return Array.isArray(grant) ? [...new Set(values)] : values[0];
}

export function metaToHeader(meta) {
  const data = { ...meta, grant: normalizeGrant(meta?.grant) };
  const lines = ['// ==UserScript=='];
  const entries = new Map(META_KEYS);
  const keys = [
    ...META_KEYS.map(([key]) => key).filter((key) => key in data),
    ...Object.keys(data).filter((key) => !entries.has(key)),
  ];
  for (const key of keys) {
    const tag = entries.get(key) ?? key;
    const value = data[key];
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item === undefined || item === null || item === '' || item === false) continue;
      lines.push(item === true ? `// @${tag}` : `// @${tag} ${item}`);
    }
  }
  lines.push('// ==/UserScript==');
  return lines.join('\n');
}

export async function findScripts(scriptsDir = SCRIPTS_DIR, { tolerateInvalidMeta = false } = {}) {
  await fs.mkdir(scriptsDir, { recursive: true });
  const entries = await fs.readdir(scriptsDir, { withFileTypes: true });
  const result = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(scriptsDir, entry.name);
    const metaPath = path.join(dir, 'meta.json');
    const entryPath = path.join(dir, 'src', 'index.ts');
    const hasMeta = existsSync(metaPath);
    const hasEntry = existsSync(entryPath);
    if (!hasMeta && !hasEntry) continue;
    if (!hasMeta || !hasEntry) {
      console.warn(`[skip] scripts/${entry.name}: requires both meta.json and src/index.ts`);
      continue;
    }
    let meta;
    try {
      meta = JSON.parse(await fs.readFile(metaPath, 'utf8'));
    } catch (err) {
      if (!tolerateInvalidMeta) throw err;
      console.warn(`[skip] scripts/${entry.name}: invalid meta.json (${err.message})`);
      continue;
    }
    result.push({ id: entry.name, dir, metaPath, entryPath, meta });
  }
  return result.sort((a, b) => a.id.localeCompare(b.id));
}

function esbuildOptions(script, distDir = DIST_DIR, banner = metaToHeader(script.meta)) {
  return {
    entryPoints: [script.entryPath],
    outfile: path.join(distDir, `${script.id}.user.js`),
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    charset: 'utf8',
    legalComments: 'none',
    banner: { js: banner },
    logLevel: 'info',
  };
}

export async function buildOnce({ scriptsDir = SCRIPTS_DIR, distDir = DIST_DIR } = {}) {
  await fs.mkdir(distDir, { recursive: true });
  const scripts = await findScripts(scriptsDir);
  if (scripts.length === 0) {
    console.log('[build] No scripts found under scripts/ yet. Nothing to build.');
  }
  for (const script of scripts) {
    await build(esbuildOptions(script, distDir));
    console.log(`[build] dist/${script.id}.user.js`);
  }
  // Remove stale outputs from scripts that no longer exist.
  const keep = new Set(scripts.map((s) => `${s.id}.user.js`));
  for (const file of await fs.readdir(distDir)) {
    if (file.endsWith('.user.js') && !keep.has(file)) {
      await fs.rm(path.join(distDir, file), { force: true });
    }
  }
}

function startStaticServer({ distDir = DIST_DIR, host = WATCH_HOST, port = WATCH_PORT } = {}) {
  const server = createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
      const match = /^\/([A-Za-z0-9._-]+)\.user\.js$/.exec(pathname);
      if (!match || match[1].startsWith('.')) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      const filePath = path.join(distDir, `${match[1]}.user.js`);
      if (!filePath.startsWith(distDir + path.sep) || !existsSync(filePath)) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      const content = await fs.readFile(filePath);
      res.writeHead(200, {
        'content-type': 'text/javascript; charset=utf-8',
        'cache-control': 'no-store',
        'access-control-allow-origin': '*',
      });
      res.end(content);
    } catch {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Internal Server Error');
    }
  });
  server.on('error', (err) => {
    console.error(`[dev] Static server error: ${err.message}`);
    process.exitCode = 1;
  });
  server.listen(port, host, () => {
    console.log(`[dev] Local userscript server: http://${host}:${port}/<name>.user.js`);
  });
  return server;
}

export async function watchAll({
  scriptsDir = SCRIPTS_DIR,
  distDir = DIST_DIR,
  serve = true,
  host = WATCH_HOST,
  port = WATCH_PORT,
  debounceMs = 100,
  handleSignals = false,
} = {}) {
  await fs.mkdir(distDir, { recursive: true });
  /** @type {Map<string, { ctx: import('esbuild').BuildContext, banner: string }>} */
  const contexts = new Map();
  let closed = false;

  async function syncContexts() {
    const scripts = await findScripts(scriptsDir, { tolerateInvalidMeta: true });
    const nextIds = new Set(scripts.map((s) => s.id));
    for (const [id, entry] of contexts) {
      const scriptDir = path.join(scriptsDir, id);
      const stillPresent =
        existsSync(path.join(scriptDir, 'meta.json')) && existsSync(path.join(scriptDir, 'src', 'index.ts'));
      if (!nextIds.has(id) && !stillPresent) {
        contexts.delete(id);
        await entry.ctx.dispose();
        await fs.rm(path.join(distDir, `${id}.user.js`), { force: true });
        console.log(`[dev] Removed scripts/${id}`);
      }
    }
    for (const script of scripts) {
      if (closed) break;
      let banner;
      try {
        banner = metaToHeader(script.meta);
      } catch (err) {
        console.error(`[dev] Invalid metadata for scripts/${script.id}: ${err.message}`);
        continue;
      }
      const existing = contexts.get(script.id);
      if (existing && existing.banner === banner) continue;
      if (existing) {
        contexts.delete(script.id);
        await existing.ctx.dispose();
      }
      let nextCtx = null;
      try {
        nextCtx = await context(esbuildOptions(script, distDir, banner));
        await nextCtx.rebuild();
        await nextCtx.watch();
        contexts.set(script.id, { ctx: nextCtx, banner });
        console.log(`[dev] Watching scripts/${script.id} -> dist/${script.id}.user.js`);
      } catch (err) {
        if (nextCtx) await nextCtx.dispose().catch(() => {});
        console.error(`[dev] Failed to rebuild scripts/${script.id}: ${err.message}`);
      }
    }
    if (scripts.length === 0 && contexts.size === 0) {
      console.log('[dev] No scripts under scripts/ yet. Watching for new scripts...');
    }
  }

  let timer = null;
  let running = null;
  let dirty = false;
  let waiters = [];

  function drain() {
    if (running) return running;
    running = (async () => {
      try {
        while (dirty && !closed) {
          dirty = false;
          await syncContexts();
        }
      } catch (err) {
        console.error('[dev] Sync failed:', err);
      } finally {
        running = null;
        if (!dirty || closed) {
          const done = waiters;
          waiters = [];
          for (const resolve of done) resolve();
        }
      }
    })();
    return running;
  }

  function requestSync({ immediate = false } = {}) {
    if (closed) return Promise.resolve();
    dirty = true;
    const done = new Promise((resolve) => waiters.push(resolve));
    clearTimeout(timer);
    if (immediate) {
      timer = null;
      void drain();
    } else {
      timer = setTimeout(() => {
        timer = null;
        void drain();
      }, debounceMs);
    }
    return done;
  }

  await syncContexts();
  const server = serve ? startStaticServer({ distDir, host, port }) : null;

  const scriptsWatcher = fsWatch(scriptsDir, { recursive: true }, () => {
    void requestSync();
  });
  scriptsWatcher.on('error', (err) => console.error('[dev] Directory watch error:', err));

  const close = async () => {
    if (closed) return;
    closed = true;
    dirty = false;
    clearTimeout(timer);
    scriptsWatcher.close();
    if (server) server.close();
    const pending = running;
    if (pending) await pending.catch(() => {});
    const done = waiters;
    waiters = [];
    for (const resolve of done) resolve();
    for (const { ctx } of contexts.values()) await ctx.dispose();
    contexts.clear();
  };

  if (handleSignals) {
    const shutdown = () => {
      close().then(() => process.exit(0));
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  }

  return { close, sync: () => requestSync({ immediate: true }), syncContexts };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (process.argv.includes('--watch')) {
    await watchAll({ handleSignals: true });
  } else {
    await buildOnce();
  }
}
