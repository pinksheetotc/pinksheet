import { createRequire } from 'node:module';
import path from 'node:path';
import { defineConfig } from 'vite';

// Privy bundles Coinbase's SDK, whose Solana helpers want @solana/kit 8 but resolve the SDK's own kit 5, which lacks this
// entry. The site never runs Solana code; pointing the one missing entry at the kit 8 this package depends on lets it build.
const kitDist = path.dirname(createRequire(import.meta.url).resolve('@solana/kit'));

// The site's pages are plain ES modules. Only the wallet, signing and API code needs a bundler, so this builds the one
// module the pages import (live/pink.js) and, when a Privy app id is set, a lazy chunk for Privy.
export default defineConfig({
  resolve: { alias: { '@solana/kit/program-client-core': path.join(kitDist, 'program-client-core.browser.mjs') } },
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    outDir: 'live',
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    lib: { entry: path.resolve('src/index.js'), formats: ['es'], fileName: () => 'pink.js' },
    rollupOptions: { output: { chunkFileNames: 'chunk-[name]-[hash].js' } },
  },
  server: {
    proxy: {
      '/api': { target: process.env.API_ORIGIN || 'http://127.0.0.1:8787', changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, '') },
    },
  },
});
