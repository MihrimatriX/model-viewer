// Masaüstünde Electron'un verdiği köprünün tarayıcı karşılığı. Dosyalar sunucuya gitmez:
// sayfa onları service worker'a verir, okuyucular oradan alır.
import { tr } from '../i18n.ts';
import { useWebAssets } from '../three/assets.ts';
import { access, addFiles, classify, describe, fileAt, fileLeaf, freeName, fromDrop, known, pickFiles, pickFolder, restore, save, scanFolder, scanTextures, siblings } from './files.ts';
import sampleUrl from './ornek.glb?url';
import { cancelThumb, holdThumbs, onThumb, requestThumb, retryLocked } from './thumbs.ts';

const KEY = 'model-viewer';
const base = new URL('.', document.baseURI).href;
useWebAssets(base);

/** Service worker sayfayı devraldı mı? Devralmadan hiçbir dosya okunamaz. */
export const serving: Promise<boolean> = (async () => {
  const sw = navigator.serviceWorker;
  if (!sw) return false;
  sw.addEventListener('message', async (e: MessageEvent<{ path: string }>) => {
    e.ports[0]?.postMessage(await fileAt(e.data.path).catch(() => null));
  });
  sw.startMessages();
  await sw.register(`${base}sw.js`, { scope: base });
  if (!sw.controller) {
    const taken = new Promise((ok) => sw.addEventListener('controllerchange', ok, { once: true }));
    (await sw.ready).active?.postMessage('claim');
    await Promise.race([taken, new Promise((ok) => setTimeout(ok, 4000))]);
  }
  return !!sw.controller;
})().catch(() => false);

interface SavedState {
  folders?: string[];
  tabs?: string[];
  recents?: { path: string }[];
  favorites?: { path: string }[];
  collections?: { files: { path: string }[] }[];
}

async function loadState(): Promise<Record<string, unknown>> {
  let state: SavedState = {};
  try {
    state = JSON.parse(localStorage.getItem(KEY) ?? '{}') as SavedState;
  } catch {
    // Bozuk kayıt: boş başlanır.
  }
  const { folders = [], tabs = [], recents = [], favorites = [], collections = [] } = state;
  const used = [...folders, ...tabs, ...[...recents, ...favorites, ...collections.flatMap((c) => c.files)].map((f) => f.path)];
  await Promise.all([restore(used).catch(() => {}), serving]);
  // Bu tarayıcının hatırlayamadığı dosyalar listelenmez; etiket ve koleksiyonlar klasör yeniden eklenince yerini bulur.
  const keep = async <T>(list: T[], path: (x: T) => string) => {
    const ok = await Promise.all(list.map((x) => known(path(x))));
    return list.filter((_, i) => ok[i]);
  };
  return { ...state, folders: await keep(folders, (p) => p), tabs: await keep(tabs, (p) => p), recents: await keep(recents, (r) => r.path) };
}

const nothing = () => {};

window.api = {
  loadState,
  saveState: (patch) => {
    try {
      localStorage.setItem(KEY, JSON.stringify(patch));
    } catch (e) {
      console.warn('Ayarlar kaydedilemedi', e);
    }
  },

  pathForFile: () => '',
  pathsFromDrop: fromDrop,
  classify,
  describe: (paths) => Promise.all(paths.map(describe)),
  scanFolder: async (folder) => ((await access(folder, false)) ? scanFolder(folder) : null),
  scanTextures,
  siblings,
  exists: async (p) => !!(await fileAt(p).catch(() => null)),
  reveal: nothing,
  unlock: async (path) => {
    const ok = await access(path, true);
    if (ok) void retryLocked();
    return ok;
  },

  sample: async () => {
    const res = await fetch(sampleUrl);
    if (!res.ok) throw new Error(String(res.status));
    return addFiles([fileLeaf(new File([await res.blob()], `${tr('Koltuk')}.glb`))]);
  },

  pickModels: () => pickFiles('models'),
  pickFolders: pickFolder,
  pickImage: async () => (await pickFiles('image'))[0] ?? null,

  saveImage: (bytes, name) => save(bytes, name, 'image/png'),
  saveModel: async (bytes, near, name) => save(bytes, await freeName(near, name), 'model/gltf-binary'),
  copyImage: (bytes) => void navigator.clipboard.write([new ClipboardItem({ 'image/png': new Blob([bytes as BlobPart], { type: 'image/png' }) })]),
  copyText: (text) => void navigator.clipboard.writeText(text),

  requestThumb,
  cancelThumb,
  holdThumbs,
  onThumb,

  setTheme: nothing,
  setLanguage: () => location.reload(), // Seçim, sayfa kapanırken ayarlarla birlikte kaydedilir.
  onOpenFiles: () => nothing,
  ready: nothing,
  onThumbJob: () => nothing,
  thumbReady: nothing,
  thumbDone: nothing,
};
