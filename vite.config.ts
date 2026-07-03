import { defineConfig } from 'vite'

// The plugin is a plain web app: Vite serves it during `dev` (loaded by the
// Even App WebView on the phone) and produces a static bundle in `dist/` for
// `evenhub pack`. No framework plugins needed.
export default defineConfig({
  base: './',
  server: {
    host: '0.0.0.0',
    port: 5173,
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    emptyOutDir: true,
  },
})
