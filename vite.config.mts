import { readFile } from 'node:fs/promises';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { exposeFbxInternals, isFbxLoader } from './scripts/fbx-internals.mjs';

const fbxInternals = (): Plugin => ({
  name: 'fbx-internals',
  enforce: 'pre',
  transform: (code, id) => (isFbxLoader(id) ? { code: exposeFbxInternals(code), map: null } : undefined),
});

/** Modeller dış kaynak isteyemez; masaüstünde aynı kuralı main.cjs başlıkla koyar. */
const CSP = "default-src 'self'; script-src 'self' blob: 'unsafe-eval' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self' blob: data:";

/** Web sürümü: Electron köprüsü yerine src/web, dosyalar için service worker. */
const web = (): Plugin => {
  const sw = () => readFile(new URL('./src/web/sw.js', import.meta.url), 'utf8');
  let dev = false;
  return {
    name: 'web',
    configResolved: (c) => void (dev = c.command === 'serve'),
    transformIndexHtml: {
      order: 'pre',
      handler: (html) =>
        html
          .replace('/src/main.tsx', '/src/web/main.ts')
          .replace('/src/thumb/main.ts', '/src/web/thumbFrame.ts')
          .replace('<title>', `${dev ? '' : `<meta http-equiv="Content-Security-Policy" content="${CSP}" />\n    `}<link rel="icon" href="./icon.png" />\n    <title>`),
    },
    configureServer: (server) =>
      void server.middlewares.use('/sw.js', async (_req, res) => {
        res.setHeader('Content-Type', 'text/javascript');
        res.end(await sw());
      }),
    async generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: await sw() });
    },
  };
};

export default defineConfig(({ mode }) => {
  const isWeb = mode === 'web';
  return {
    plugins: [fbxInternals(), react(), ...(isWeb ? [web()] : [])],
    base: isWeb ? './' : '/', // Web sürümü sitenin bir alt klasöründe de durabilir.
    worker: { format: 'es', plugins: () => [fbxInternals()] },
    build: {
      target: 'esnext',
      outDir: isWeb ? 'dist-web' : 'dist',
      chunkSizeWarningLimit: 4000,
      rollupOptions: { input: ['index.html', 'thumb.html'] },
    },
  };
});
