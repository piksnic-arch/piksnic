import { defineConfig } from 'vite';

export default defineConfig({
  server: { allowedHosts: ['.umi.so', 'localhost'] },
  preview: { allowedHosts: ['.umi.so', 'localhost'] },
});
