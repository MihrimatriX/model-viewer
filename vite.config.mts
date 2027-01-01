import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { exposeFbxInternals, isFbxLoader } from './scripts/fbx-internals.mjs';

const fbxInternals = (): Plugin => ({
  name: 'fbx-internals',
  enforce: 'pre',
  transform: (code, id) => (isFbxLoader(id) ? { code: exposeFbxInternals(code), map: null } : undefined),
});

export default defineConfig({
  plugins: [fbxInternals(), react()],
  worker: { format: 'es', plugins: () => [fbxInternals()] },
  build: {
    target: 'esnext',
    chunkSizeWarningLimit: 4000,
    rollupOptions: { input: ['index.html', 'thumb.html'] },
  },
});
