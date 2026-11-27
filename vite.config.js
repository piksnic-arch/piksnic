import { defineConfig } from 'vite';
import { writeFileSync, readFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildSync } from 'esbuild';
import { resolve } from 'node:path';

// Publishing uploads one Worker module: bundle all local helpers into it.
let outputDir = resolve('dist');
const hash = createHash('sha256');
function fingerprint(path) {
  for (const entry of readdirSync(path, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name))) {
    const file = resolve(path, entry.name);
    if (entry.isDirectory()) fingerprint(file);
    else if (entry.isFile()) { hash.update(file.replace(process.cwd(), '')); hash.update(readFileSync(file)); }
  }
}
for (const folder of ['src', 'worker', 'migrations', 'public']) fingerprint(resolve(folder));
for (const file of ['index.html', 'vite.config.js', 'package-lock.json']) { hash.update(file); hash.update(readFileSync(file)); }
hash.update(process.env.PIKSNIC_RELEASE_TAG || '');
const buildId = hash.digest('hex').slice(0, 32);
let priorAssets = new Map(), currentAssets = [];
const worker = {
  name: 'bundle-worker',
  configResolved(config) {
    outputDir = resolve(config.root, config.build.outDir);
    // Retain the immediately previous asset set for tabs already open during rollout.
    if (existsSync(resolve(outputDir, 'assets'))) {
      const manifest = resolve(outputDir, 'release-assets.json');
      const names = existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8')).current : readdirSync(resolve(outputDir, 'assets')).map(n => 'assets/' + n);
      priorAssets = new Map(names.filter(n => /^assets\/[A-Za-z0-9_.-]+\.(js|css)$/.test(n) && existsSync(resolve(outputDir, n))).map(n => [n, readFileSync(resolve(outputDir, n))]));
    }
  },
  transformIndexHtml() {
    return [{ tag: 'meta', attrs: { name: 'piksnic-release', content: buildId }, injectTo: 'head-prepend' }];
  },
  generateBundle(_options, bundle) {
    currentAssets = Object.keys(bundle).filter(n => /^assets\/.*\.(js|css)$/.test(n));
  },
  closeBundle() {
    buildSync({
      entryPoints: [resolve('worker/index.js')],
      outfile: resolve(outputDir, '_worker.js'),
      bundle: true,
      format: 'esm',
      platform: 'neutral',
      target: 'es2022',
      external: ['node:*'],
      define: { __PIKSNIC_BUILD_ID__: JSON.stringify(buildId) },
    });
    writeFileSync(resolve(outputDir, '.assetsignore'), '_worker.js\n');
    mkdirSync(resolve(outputDir, 'assets'), { recursive: true });
    for (const [name, bytes] of priorAssets) if (!existsSync(resolve(outputDir, name))) writeFileSync(resolve(outputDir, name), bytes);
    writeFileSync(resolve(outputDir, 'release-assets.json'), JSON.stringify({ release: buildId, current: currentAssets }));
  },
};

export default defineConfig({
  plugins: [worker],
  define: { __PIKSNIC_BUILD_ID__: JSON.stringify(buildId) },
  server: { allowedHosts: ['.umi.so', 'localhost'] },
  preview: { allowedHosts: ['.umi.so', 'localhost'] },
  build: {
    chunkSizeWarningLimit: 2000,
    rollupOptions: { input: { main: resolve('index.html'), prototype: resolve('prototype.html') } },
  },
});
