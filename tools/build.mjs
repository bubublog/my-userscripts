import { build, context } from 'esbuild';
import { createServer } from 'node:http';
import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPTS_DIR = path.join(ROOT, 'scripts');
const DIST_DIR = path.join(ROOT, 'dist');
const isWatch = process.argv.includes('--watch');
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

function metaToHeader(meta) {
  const lines = ['// ==UserScript=='];
  const entries = new Map(META_KEYS);
  const keys = [
    ...META_KEYS.map(([key]) => key).filter((key) => key in meta),
    ...Object.keys(meta).filter((key) => !entries.has(key)),
  ];
  const data = { grant: ['none'], ...meta };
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

async function findScripts() {
  await fs.mkdir(SCRIPTS_DIR, { recursive: true });
  const entries = await fs.readdir(SCRIPTS_DIR, { withFileTypes: true });
  const result = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(SCRIPTS_DIR, entry.name);
    const metaPath = path.join(dir, 'meta.json');
    const entryPath = path.join(dir, 'src', 'index.ts');
    const hasMeta = existsSync(metaPath);
    const hasEntry = existsSync(entryPath);
    if (!hasMeta && !hasEntry) continue;
    if (!hasMeta || !hasEntry) {
      console.warn(`[skip] scripts/${entry.name}: requires both meta.json and src/index.ts`);
      continue;
    }
    const meta = JSON.parse(await fs.readFile(metaPath, 'utf8'));
    result.push({ id: entry.name, dir, metaPath, entryPath, meta });
  }
  return result.sort((a, b) => a.id.localeCompare(b.id));
}

function esbuildOptions(script) {
  return {
    entryPoints: [script.entryPath],
    outfile: path.join(DIST_DIR, `${script.id}.user.js`),
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    charset: 'utf8',
    legalComments: 'none',
    banner: { js: metaToHeader(script.meta) },
    logLevel: 'info',
  };
}

async function buildOnce() {
  await fs.mkdir(DIST_DIR, { recursive: true });
  const scripts = await findScripts();
  if (scripts.length === 0) {
    console.log('[build] No scripts found under scripts/ yet. Nothing to build.');
    return;
  }
  for (const script of scripts) {
    await build(esbuildOptions(script));
    console.log(`[build] dist/${script.id}.user.js`);
  }
}

function startStaticServer() {
  const server = createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
      const match = /^\/([A-Za-z0-9._-]+)\.user\.js$/.exec(pathname);
      if (!match || match[1].startsWith('.')) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      const filePath = path.join(DIST_DIR, `${match[1]}.user.js`);
      if (!filePath.startsWith(DIST_DIR + path.sep) || !existsSync(filePath)) {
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
  server.listen(WATCH_PORT, WATCH_HOST, () => {
    console.log(`[dev] Local userscript server: http://${WATCH_HOST}:${WATCH_PORT}/<name>.user.js`);
  });
}

async function watchAll() {
  await fs.mkdir(DIST_DIR, { recursive: true });
  const contexts = new Map();

  async function syncContexts() {
    const scripts = await findScripts();
    const nextIds = new Set(scripts.map((s) => s.id));
    for (const [id, ctx] of contexts) {
      if (!nextIds.has(id)) {
        await ctx.dispose();
        contexts.delete(id);
      }
    }
    for (const script of scripts) {
      if (!contexts.has(script.id)) {
        const ctx = await context(esbuildOptions(script));
        await ctx.rebuild();
        await ctx.watch();
        contexts.set(script.id, ctx);
        console.log(`[dev] Watching scripts/${script.id} -> dist/${script.id}.user.js`);
      }
    }
    if (scripts.length === 0) {
      console.log('[dev] No scripts under scripts/ yet. Watching for new scripts...');
    }
  }

  await syncContexts();
  startStaticServer();

  // Re-scan on directory/meta changes so newly added scripts and meta.json edits are picked up.
  let timer = null;
  const scheduleSync = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      syncContexts().catch((err) => console.error('[dev] Sync failed:', err));
    }, 200);
  };
  const scriptsWatcher = (await import('node:fs')).watch(SCRIPTS_DIR, { recursive: true }, scheduleSync);
  scriptsWatcher.on('error', (err) => console.error('[dev] Directory watch error:', err));

  const shutdown = async () => {
    scriptsWatcher.close();
    for (const ctx of contexts.values()) await ctx.dispose();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (isWatch) {
  await watchAll();
} else {
  await buildOnce();
}
