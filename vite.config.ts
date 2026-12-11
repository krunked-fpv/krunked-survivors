import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    // Compatible with Safari iOS 14+, Tesla Chromium, and Desktop Chrome
    target: ['es2020', 'chrome87', 'safari14'],
    sourcemap: true,
    assetsInlineLimit: 0,
  },
  server: {
    strictPort: false,
  },
});
