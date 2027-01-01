import { readFile } from 'node:fs/promises';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { exposeFbxInternals, isFbxLoader } from './scripts/fbx-internals.mjs';
import { collectPackages, licenseText } from './scripts/licenses.mjs';
import pkg from './package.json' with { type: 'json' };

const fbxInternals = (): Plugin => ({
  name: 'fbx-internals',
  enforce: 'pre',
  transform: (code, id) => (isFbxLoader(id) ? { code: exposeFbxInternals(code), map: null } : undefined),
});

const packages = collectPackages();
/** Kullanılan kütüphanelerin lisansları uygulamayla birlikte dağıtılır. */
const licenses = (): Plugin => ({
  name: 'licenses',
  enforce: 'post',
  generateBundle: {
    order: 'post',
    handler() {
      this.emitFile({ type: 'asset', fileName: 'lisanslar.txt', source: licenseText(packages.found) });
    },
  },
});

/** Modeller dış kaynak isteyemez; masaüstünde aynı kuralı main.cjs başlıkla koyar. */
const CSP = "default-src 'self'; script-src 'self' blob: 'unsafe-eval' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self' blob: data:";

const MANIFEST = {
  name: 'Model Viewer',
  short_name: 'Model Viewer',
  description: pkg.description,
  lang: 'tr',
  start_url: './',
  scope: './',
  display: 'standalone',
  background_color: '#1d1e20',
  theme_color: '#1d1e20',
  icons: [{ src: './icon.png', sizes: '512x512', type: 'image/png' }],
};
const HEAD = [
  '<link rel="icon" href="./icon.png" />',
  '<link rel="apple-touch-icon" href="./icon.png" />',
  '<link rel="manifest" href="./manifest.webmanifest" />',
  '<meta name="theme-color" content="#1d1e20" />',
  '<meta name="description" content="FBX, OBJ, glTF, STEP, BLEND ve daha fazlasını tarayıcıda aç. Dosyaların cihazından çıkmaz." />',
].join('\n    ');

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
          .replace('<title>', `${dev ? '' : `<meta http-equiv="Content-Security-Policy" content="${CSP}" />\n    `}${HEAD}\n    <title>`),
    },
    configureServer: (server) =>
      void server.middlewares.use('/sw.js', async (_req, res) => {
        res.setHeader('Content-Type', 'text/javascript');
        res.end(await sw());
      }),
    async generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: await sw() });
      this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: JSON.stringify(MANIFEST, null, 2) });
    },
  };
};

export default defineConfig(({ mode }) => {
  const isWeb = mode === 'web';
  return {
    plugins: [fbxInternals(), react(), ...(isWeb ? [web()] : []), packages.plugin(), licenses()],
    define: { __VERSION__: JSON.stringify(pkg.version) },
    base: isWeb ? './' : '/', // Web sürümü sitenin bir alt klasöründe de durabilir.
    worker: { format: 'es', plugins: () => [fbxInternals(), packages.plugin()] },
    build: {
      target: 'esnext',
      outDir: isWeb ? 'dist-web' : 'dist',
      chunkSizeWarningLimit: 4000,
      rollupOptions: { input: ['index.html', 'thumb.html'] },
    },
  };
});
