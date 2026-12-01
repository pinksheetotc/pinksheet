import path from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  root: path.resolve(import.meta.dirname, '../..'),
  build: {
    outDir: '.fake-wallet',
    emptyOutDir: true,
    target: 'es2022',
    lib: { entry: path.resolve(import.meta.dirname, 'entry.js'), formats: ['es'], fileName: () => 'fake-wallet.js' },
  },
});
