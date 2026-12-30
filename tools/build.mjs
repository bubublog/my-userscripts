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

const SAFE_DIR_NAME = /^[a-zA-Z0-9._-]+$/;
const POSITIVE_INT = /^[1-9]\d*$/;
const THREE_PART_VERSION = /^\d+\.\d+\.\d+$/;
const CONTROL_CHARS = /[\x00-\x1f\x7f]/;

export function normalizeBaseUrl(value) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error('baseUrl must be a non-empty URL string');
  }
  if (CONTROL_CHARS.test(value)) {
    throw new Error('baseUrl must not contain control characters or newlines');
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Invalid baseUrl: ${value}`);
  }
  if (url.username || url.password) {
    throw new Error('baseUrl must not contain credentials (username/password)');
  }
  if (url.search || value.includes('?')) {
    throw new Error('baseUrl must not contain a query string');
  }
  if (url.hash || value.includes('#')) {
    throw new Error('baseUrl must not contain a fragment (hash)');
  }
  const isHttps = url.protocol === 'https:';
  const isLocalHttp = url.protocol === 'http:' && url.hostname === '127.0.0.1';
  if (!isHttps && !isLocalHttp) {
    throw new Error(`baseUrl must use https: or http://127.0.0.1 (got ${url.protocol}//${url.host})`);
  }
  if (!url.pathname.endsWith('/')) {
    url.pathname = `${url.pathname}/`;
  }
  return url.href;
}

export function normalizeBuildNumber(value) {
  const str = String(value);
  // Note: `$` alone matches before a trailing newline; trim equality rejects that.
  if (!POSITIVE_INT.test(str) || str.trim() !== str) {
    throw new Error(`Invalid buildNumber: ${value} (expected a positive integer)`);
  }
  return str;
}

function validateReleaseHttpUrl(value, label) {
  if (typeof value !== 'string' || value.length === 0 || CONTROL_CHARS.test(value)) {
    throw new Error(`${label} must be a valid http(s) URL without control characters or newlines`);
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${label} is not a valid URL: ${value}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`${label} must use http: or https: (got ${url.protocol})`);
  }
}

export function resolveCliOptions(argv, env = process.env) {
  let watch = false;
  let site = false;
  let cliBaseUrl;
  let cliBuildNumber;
  let hasPublishFlag = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--watch') {
      watch = true;
    } else if (arg === '--site') {
      site = true;
      hasPublishFlag = true;
    } else if (arg === '--base-url' || arg.startsWith('--base-url=')) {
      hasPublishFlag = true;
      if (arg === '--base-url') {
        cliBaseUrl = argv[++i];
        if (cliBaseUrl === undefined) throw new Error('--base-url requires a URL argument');
      } else {
        cliBaseUrl = arg.slice('--base-url='.length);
      }
    } else if (arg === '--build-number' || arg.startsWith('--build-number=')) {
      hasPublishFlag = true;
      if (arg === '--build-number') {
        cliBuildNumber = argv[++i];
        if (cliBuildNumber === undefined) throw new Error('--build-number requires a number argument');
      } else {
        cliBuildNumber = arg.slice('--build-number='.length);
      }
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (watch && hasPublishFlag) {
    throw new Error('--watch cannot be combined with publish options (--base-url, --site, --build-number)');
  }

  const baseUrl = cliBaseUrl !== undefined ? cliBaseUrl : env.USERSCRIPT_BASE_URL || undefined;
  const buildNumber =
    cliBuildNumber !== undefined ? cliBuildNumber : env.USERSCRIPT_BUILD_NUMBER || undefined;

  return { watch, site, baseUrl, buildNumber };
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

function buildReleaseMeta(script, { baseUrl, buildNumber, site }) {
  const id = script.id;
  if (!SAFE_DIR_NAME.test(id)) {
    throw new Error(`Unsafe script directory name: ${id} (must match /^[a-zA-Z0-9._-]+$/)`);
  }
  const meta = { ...script.meta };
  const hasUpdate = meta.updateURL !== undefined && meta.updateURL !== null && meta.updateURL !== '';
  const hasDownload =
    meta.downloadURL !== undefined && meta.downloadURL !== null && meta.downloadURL !== '';

  if (hasUpdate && hasDownload) {
    validateReleaseHttpUrl(meta.updateURL, `scripts/${id} meta.updateURL`);
    validateReleaseHttpUrl(meta.downloadURL, `scripts/${id} meta.downloadURL`);
  } else if (hasUpdate !== hasDownload && (baseUrl || buildNumber !== undefined || site)) {
    throw new Error(
      `scripts/${id}/meta.json must set both updateURL and downloadURL together (or neither) in release builds`,
    );
  } else if (!hasUpdate && !hasDownload && baseUrl) {
    meta.updateURL = `${baseUrl}${id}.meta.js`;
    meta.downloadURL = `${baseUrl}${id}.user.js`;
  }

  if (buildNumber !== undefined) {
    const version = String(meta.version ?? '');
    if (!THREE_PART_VERSION.test(version) || version.trim() !== version) {
      throw new Error(
        `scripts/${id}/meta.json version must be three numeric parts (x.y.z) when --build-number is used (got ${JSON.stringify(meta.version)})`,
      );
    }
    meta.version = `${version}.${buildNumber}`;
  }

  return { meta, version: meta.version, header: metaToHeader(meta) };
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function summarizeHosts(match) {
  const patterns = Array.isArray(match) ? match : match ? [match] : [];
  const hosts = [];
  for (const pattern of patterns) {
    const text = String(pattern);
    const withoutScheme = text.replace(/^(?:https?|\*):\/\//i, '');
    const host = withoutScheme.split('/')[0];
    if (host && !hosts.includes(host)) hosts.push(host);
  }
  return { hosts, total: patterns.length };
}

export function renderIndexHtml(items) {
  const cards = items
    .map(({ id, meta, version }) => {
      const { hosts, total } = summarizeHosts(meta.match);
      const shown = hosts.slice(0, 4);
      const more = hosts.length - shown.length;
      const badges = shown.map((host) => `<span class="tag">${escapeHtml(host)}</span>`).join('');
      const extra =
        more > 0
          ? `<span class="tag">+${more} 更多</span>`
          : total === 0
            ? '<span class="tag">无匹配站点</span>'
            : '';
      return `      <article class="card">
        <div class="card-head">
          <h2>${escapeHtml(meta.name)}</h2>
          <span class="version">v${escapeHtml(version)}</span>
        </div>
        <p class="desc">${escapeHtml(meta.description || '暂无简介')}</p>
        <div class="tags">${badges}${extra}</div>
        <div class="actions">
          <a class="install" href="${escapeHtml(id)}.user.js">一键安装</a>
          <a class="meta-link" href="${escapeHtml(id)}.meta.js">.meta.js</a>
        </div>
      </article>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>my-userscripts · 油猴脚本安装页</title>
  <style>
    :root { color-scheme: light dark; --bg: #f6f7fb; --card: #ffffff; --text: #1f2430; --muted: #5d6678; --border: #e4e7ef; --accent: #3b6ef6; }
    @media (prefers-color-scheme: dark) { :root { --bg: #12151c; --card: #1b202b; --text: #edf0f7; --muted: #a3adc2; --border: #2c3342; } }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; background: var(--bg); color: var(--text); line-height: 1.6; }
    main { max-width: 1040px; margin: 0 auto; padding: 40px 20px 64px; }
    header h1 { margin: 0 0 8px; font-size: 1.8rem; }
    header p { margin: 0 0 28px; color: var(--muted); }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(290px, 1fr)); gap: 18px; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 20px; display: flex; flex-direction: column; gap: 12px; }
    .card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
    h2 { margin: 0; font-size: 1.08rem; word-break: break-word; }
    .version { flex-shrink: 0; font-size: 0.8rem; color: var(--muted); font-family: ui-monospace, SFMono-Regular, Consolas, monospace; }
    .desc { margin: 0; color: var(--muted); font-size: 0.92rem; flex: 1; }
    .tags { display: flex; flex-wrap: wrap; gap: 6px; }
    .tag { font-size: 0.75rem; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--border); color: var(--muted); word-break: break-all; }
    .actions { display: flex; align-items: center; gap: 14px; margin-top: 4px; }
    .install { background: var(--accent); color: #fff; text-decoration: none; font-weight: 600; font-size: 0.92rem; padding: 8px 18px; border-radius: 9px; }
    .install:hover { opacity: 0.9; }
    .meta-link { color: var(--muted); font-size: 0.85rem; text-decoration: none; }
    .meta-link:hover { text-decoration: underline; }
    .empty { color: var(--muted); }
  </style>
</head>
<body>
  <main>
    <header>
      <h1>my-userscripts 脚本安装</h1>
      <p>使用 Violentmonkey 打开下方「一键安装」即可安装并订阅自动更新。</p>
    </header>
    <section class="grid">
${cards || '      <p class="empty">暂无已发布脚本。</p>'}
    </section>
  </main>
</body>
</html>
`;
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

export async function buildOnce({
  scriptsDir = SCRIPTS_DIR,
  distDir = DIST_DIR,
  baseUrl,
  buildNumber,
  site = false,
} = {}) {
  const normalizedBaseUrl = baseUrl !== undefined ? normalizeBaseUrl(baseUrl) : undefined;
  const normalizedBuildNumber =
    buildNumber !== undefined ? normalizeBuildNumber(buildNumber) : undefined;
  const releaseOpts = {
    baseUrl: normalizedBaseUrl,
    buildNumber: normalizedBuildNumber,
    site: Boolean(site),
  };

  const scripts = await findScripts(scriptsDir);
  const plans = scripts.map((script) => ({
    id: script.id,
    script,
    ...buildReleaseMeta(script, releaseOpts),
  }));

  await fs.mkdir(distDir, { recursive: true });
  if (plans.length === 0) {
    console.log('[build] No scripts found under scripts/ yet. Nothing to build.');
  }
  for (const { script, header } of plans) {
    await build(esbuildOptions(script, distDir, header));
    if (normalizedBaseUrl) {
      await fs.writeFile(path.join(distDir, `${script.id}.meta.js`), `${header}\n`, 'utf8');
      console.log(`[build] dist/${script.id}.meta.js`);
    }
    console.log(`[build] dist/${script.id}.user.js`);
  }

  if (site) {
    await fs.writeFile(path.join(distDir, 'index.html'), renderIndexHtml(plans), 'utf8');
    await fs.writeFile(path.join(distDir, '.nojekyll'), '', 'utf8');
    console.log('[build] dist/index.html');
    console.log('[build] dist/.nojekyll');
  }

  // Remove stale outputs from deleted scripts or a previous release build.
  const keep = new Set();
  for (const { script } of plans) {
    keep.add(`${script.id}.user.js`);
    if (normalizedBaseUrl) keep.add(`${script.id}.meta.js`);
  }
  if (site) {
    keep.add('index.html');
    keep.add('.nojekyll');
  }
  for (const file of await fs.readdir(distDir)) {
    const isManaged =
      file.endsWith('.user.js') ||
      file.endsWith('.meta.js') ||
      file === 'index.html' ||
      file === '.nojekyll';
    if (isManaged && !keep.has(file)) {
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
  try {
    const options = resolveCliOptions(process.argv.slice(2), process.env);
    if (options.watch) {
      await watchAll({ handleSignals: true });
    } else {
      await buildOnce(options);
    }
  } catch (err) {
    console.error(`[build] Error: ${err.message}`);
    process.exit(1);
  }
}
