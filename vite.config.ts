import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';

// Two entry points: the side panel page and the MV3 service worker.
// public/manifest.json and icons are copied as-is into dist/.
export default defineConfig({
  plugins: [react()],
  // The folder this build came from, so the panel can show the exact runner install command.
  define: { __QF_EXT_DIR__: JSON.stringify(process.cwd()) },
  base: '',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
    target: 'chrome116',
    rollupOptions: {
      input: {
        sidepanel: resolve(__dirname, 'sidepanel.html'),
        mic: resolve(__dirname, 'mic.html'),
        sw: resolve(__dirname, 'src/sw/index.ts'),
      },
      output: {
        entryFileNames: (chunk) => (chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js'),
      },
    },
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/unit/**/*.test.ts'],
  },
});
