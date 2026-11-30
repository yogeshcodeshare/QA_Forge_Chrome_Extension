import { defineConfig } from 'vite';
import { resolve } from 'path';

// Content scripts are injected with chrome.scripting.executeScript({ files }), which needs ONE
// self-contained classic script per file (no ES-module imports), so each gets its own IIFE build.
// QF_ENTRY picks which: recorder (default) or player. See the "build" script in package.json.
const entry = process.env.QF_ENTRY === 'player' ? 'player' : 'recorder';

export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    sourcemap: true,
    target: 'chrome116',
    lib: {
      entry: resolve(__dirname, `src/content/${entry}.ts`),
      formats: ['iife'],
      name: entry === 'player' ? 'QaForgePlayer' : 'QaForgeRecorder',
      fileName: () => `${entry}.js`,
    },
  },
});
