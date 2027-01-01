import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    target: 'esnext',
    chunkSizeWarningLimit: 4000,
    rollupOptions: { input: ['index.html', 'thumb.html'] },
  },
});
