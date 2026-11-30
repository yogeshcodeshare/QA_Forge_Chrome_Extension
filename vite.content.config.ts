import { defineConfig } from 'vite';
import { resolve } from 'path';

// The recorder is injected with chrome.scripting.executeScript({ files }), which needs ONE
// self-contained classic script (no ES-module imports), so it gets its own IIFE build.
export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    sourcemap: true,
    target: 'chrome116',
    lib: {
      entry: resolve(__dirname, 'src/content/recorder.ts'),
      formats: ['iife'],
      name: 'QaForgeRecorder',
      fileName: () => 'recorder.js',
    },
  },
});
