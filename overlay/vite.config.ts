import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

// The overlay page: one tiny bundle, no code splitting, no source maps in
// the artifact. Preact via the preset (React-style code compiles to Preact).
export default defineConfig({
  plugins: [preact()],
  clearScreen: false,
  // Serve the same local Inter files that Vite embeds in production.
  server: { fs: { allow: ['.', '../ui/src/share/pdf/fonts'] } },
  build: {
    target: ['es2022', 'safari15'],
    minify: 'esbuild',
    sourcemap: false,
    cssCodeSplit: false,
    rollupOptions: { output: { manualChunks: undefined } },
  },
  test: {
    maxWorkers: process.env.CI ? undefined : 2,
    environment: 'jsdom',
    setupFiles: ['src/test-setup.ts'],
  },
});
