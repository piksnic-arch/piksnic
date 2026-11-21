import { defineConfig } from 'vite';
import { copyFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

// The server code (worker/index.js) is copied next to the built pages as dist/_worker.js.
const worker = {
  name: 'copy-worker',
  closeBundle() {
    copyFileSync(resolve('worker/index.js'), resolve('dist/_worker.js'));
    writeFileSync(resolve('dist/.assetsignore'), '_worker.js\n');
  },
};

export default defineConfig({
  plugins: [worker],
  server: { allowedHosts: ['.umi.so', 'localhost'] },
  preview: { allowedHosts: ['.umi.so', 'localhost'] },
  build: {
    chunkSizeWarningLimit: 2000,
    rollupOptions: { input: { main: resolve('index.html'), prototype: resolve('prototype.html') } },
  },
});
