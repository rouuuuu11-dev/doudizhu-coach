import { defineConfig } from 'vite';
export default defineConfig({
  base: process.env.BASE_PATH ? process.env.BASE_PATH.replace(/\/?$/, '/') : './',
  worker: { format: 'iife' },
  build: { target: 'es2020', assetsInlineLimit: 0, chunkSizeWarningLimit: 800 },
  test: { testTimeout: 120000, pool: 'forks' },
} as never);
