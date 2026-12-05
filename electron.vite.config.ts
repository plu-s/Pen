import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'

const shared = fileURLToPath(new URL('./shared', import.meta.url))
const alias = { '@shared': shared }
const root = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig({
  main: {
    resolve: { alias },
    build: {
      rollupOptions: {
        input: fileURLToPath(new URL('./electron/main/index.ts', import.meta.url)),
        output: {
          format: 'cjs',
          entryFileNames: 'index.cjs',
        },
      },
    },
  },
  preload: {
    resolve: { alias },
    build: {
      // Each preload must stay a single self-contained file: both windows run
      // sandboxed renderers, whose limited `require` cannot load shared
      // chunks. Building entries in isolation inlines @shared/protocol into
      // each bundle instead of splitting it out.
      isolatedEntries: true,
      rollupOptions: {
        input: {
          index: fileURLToPath(
            new URL('./electron/preload/index.ts', import.meta.url),
          ),
          overlay: fileURLToPath(
            new URL('./electron/preload/overlay.ts', import.meta.url),
          ),
        },
        output: {
          format: 'cjs',
          entryFileNames: '[name].cjs',
        },
      },
    },
  },
  renderer: {
    root,
    base: './',
    resolve: { alias },
    plugins: [react()],
    build: {
      outDir: fileURLToPath(new URL('./out/renderer', import.meta.url)),
      emptyOutDir: true,
      minify: true,
      rollupOptions: {
        input: {
          index: fileURLToPath(new URL('./index.html', import.meta.url)),
          overlay: fileURLToPath(new URL('./overlay.html', import.meta.url)),
        },
      },
    },
  },
})
