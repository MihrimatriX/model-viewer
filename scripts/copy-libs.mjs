// wasm tabanlı dönüştürücüleri, çalışma anında yüklenebilmeleri için public/libs altına kopyalar.
import { cpSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const files = [
  'assimpjs/dist/assimpjs.js',
  'assimpjs/dist/assimpjs.wasm',
  'occt-import-js/dist/occt-import-js.js',
  'occt-import-js/dist/occt-import-js.wasm',
  'web-ifc/web-ifc-api-iife.js',
  'web-ifc/web-ifc.wasm',
  'rhino3dm/rhino3dm.js',
  'rhino3dm/rhino3dm.wasm',
];
mkdirSync(`${root}public/libs`, { recursive: true });
for (const f of files) cpSync(`${root}node_modules/${f}`, `${root}public/libs/${f.split('/').pop()}`);
