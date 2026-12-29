import { build } from 'esbuild';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EXT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)));
const ROOT_DIR = path.resolve(EXT_DIR, '..', '..');
const EXPECTED_OUT_DIR = path.join(ROOT_DIR, 'dist', 'extensions', 'minimal-newtab');
const OUT_DIR = path.resolve(EXPECTED_OUT_DIR);

// Hard guard: only ever clean dist/extensions/minimal-newtab, never dist/ itself.
if (OUT_DIR !== EXPECTED_OUT_DIR || path.basename(OUT_DIR) !== 'minimal-newtab' || path.basename(path.dirname(OUT_DIR)) !== 'extensions') {
  throw new Error(`Refusing to build into unexpected directory: ${OUT_DIR}`);
}

async function main() {
  await fs.rm(OUT_DIR, { recursive: true, force: true });
  await fs.mkdir(OUT_DIR, { recursive: true });

  await build({
    entryPoints: [path.join(EXT_DIR, 'src', 'index.ts')],
    outfile: path.join(OUT_DIR, 'newtab.js'),
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'chrome120',
    minify: true,
    sourcemap: false,
    legalComments: 'none',
    charset: 'utf8',
  });

  await Promise.all([
    fs.copyFile(path.join(EXT_DIR, 'manifest.json'), path.join(OUT_DIR, 'manifest.json')),
    fs.copyFile(path.join(EXT_DIR, 'newtab.html'), path.join(OUT_DIR, 'newtab.html')),
    fs.copyFile(path.join(EXT_DIR, 'styles.css'), path.join(OUT_DIR, 'styles.css')),
    fs.cp(path.join(EXT_DIR, 'icons'), path.join(OUT_DIR, 'icons'), { recursive: true }),
  ]);

  const manifest = JSON.parse(await fs.readFile(path.join(OUT_DIR, 'manifest.json'), 'utf8'));
  if (manifest.manifest_version !== 3 || manifest.chrome_url_overrides?.newtab !== 'newtab.html') {
    throw new Error('Built manifest.json failed newtab override validation');
  }

  console.log(`[minimal-newtab] Built extension to ${path.relative(ROOT_DIR, OUT_DIR)}/`);
}

main().catch((error) => {
  console.error('[minimal-newtab] Build failed:', error);
  process.exitCode = 1;
});
