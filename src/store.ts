import { create } from 'zustand';
import type * as THREE from 'three';
import { Session, Viewer, type ViewSettings } from './three/viewer.ts';
import { assignTexture, type MaterialEntry, type StdMaterial } from './three/materials.ts';
import { baseName, matchTextures, parseTextureName, type Kind, type Slot } from './three/textureMatch.ts';
import type { Phase } from './three/load.ts';

export interface Tab {
  id: string;
  path: string;
  name: string;
  ext: string;
  size: number;
  status: 'idle' | 'queued' | 'loading' | 'ready' | 'error';
  phase?: Phase;
  error?: string;
  /** Önceki / sonraki ile gezilen liste. */
  playlist?: string[];
}

export interface Recent extends FileInfo {
  opened: number;
}

export type Source = { kind: 'recent' } | { kind: 'favorites' } | { kind: 'folder'; root: string; dir: string };
export type PanelTab = 'info' | 'scene' | 'materials';

export interface Toast {
  id: number;
  text: string;
  level: 'info' | 'error';
}

interface AppSettings extends ViewSettings {
  theme: 'dark' | 'light';
  panel: boolean;
  cardSize: number;
}

interface State {
  ready: boolean;
  tabs: Tab[];
  active: string | null; // null: kütüphane
  settings: AppSettings;
  panelTab: PanelTab;
  uvOpen: boolean;
  uvMaterial: string | null;
  uvTexture: Slot;
  selected: THREE.Object3D | null;
  /** Three.js nesneleri yerinde değişir; arayüz bu sayaçla yenilenir. */
  tick: number;
  time: number;

  folders: string[];
  recents: Recent[];
  favorites: FileInfo[];
  scans: Record<string, { files: FileInfo[]; scanning: boolean }>;
  source: Source;
  toasts: Toast[];
}

export const defaultSettings: AppSettings = {
  mode: 'textured', channel: 'map', uvChannel: 0, wire: false, grid: true, shadow: true, skeleton: false, bounds: false,
  env: 'studio', envRotation: 0, exposure: 1, backdrop: 'auto', ortho: false, autoRotate: false,
  theme: 'dark', panel: true, cardSize: 176,
};

export const useStore = create<State>(() => ({
  ready: false,
  tabs: [],
  active: null,
  settings: defaultSettings,
  panelTab: 'info',
  uvOpen: false,
  uvMaterial: null,
  uvTexture: 'map',
  selected: null,
  tick: 0,
  time: 0,
  folders: [],
  recents: [],
  favorites: [],
  scans: {},
  source: { kind: 'recent' },
  toasts: [],
}));

const get = useStore.getState;
const set = useStore.setState;

/** Three.js tarafı React dışında yaşar. */
export let viewer: Viewer | null = null;
const sessions = new Map<string, Session>();
const closed: string[] = [];
const MAX_BACKGROUND = 8;
const MAX_RECENTS = 300;

export const sessionOf = (id: string | null) => (id ? sessions.get(id) : undefined);
export const activeSession = () => sessionOf(get().active);
export const touch = () => set((s) => ({ tick: s.tick + 1 }));

export function attachViewer(v: Viewer) {
  viewer = v;
  v.events.select = (o) => selectObject(o);
  v.events.time = (time) => set({ time });
  v.events.contextLost = () => toast('Ekran kartı bağlantısı koptu, yeniden kuruluyor…', 'error');
  v.setTheme(get().settings.theme === 'dark');
  pump();
}

// --- Bildirimler ---------------------------------------------------------------

let toastId = 0;
export function toast(text: string, level: Toast['level'] = 'info') {
  const id = ++toastId;
  set((s) => ({ toasts: [...s.toasts.slice(-2), { id, text, level }] }));
  setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), level === 'error' ? 7000 : 3800);
}

// --- Kalıcılık -----------------------------------------------------------------

export async function restore() {
  const saved = (await window.api.loadState()) as Partial<{
    settings: AppSettings; folders: string[]; recents: Recent[]; favorites: FileInfo[]; tabs: string[]; source: Source;
  }>;
  const settings = { ...defaultSettings, ...saved.settings, autoRotate: false };
  const folders = saved.folders ?? [];
  const source = saved.source?.kind === 'folder' && !folders.includes(saved.source.root) ? undefined : saved.source;
  set({
    ready: true,
    settings,
    folders,
    recents: saved.recents ?? [],
    favorites: saved.favorites ?? [],
    tabs: (saved.tabs ?? []).map((p) => makeTab(p)),
    source: source ?? (folders[0] && !saved.recents?.length ? { kind: 'folder', root: folders[0], dir: '' } : { kind: 'recent' }),
  });
  for (const f of folders) void rescan(f);
  let timer = 0;
  const persist = () => {
    const s = get();
    const { folders, recents, favorites, settings, source } = s;
    window.api.saveState({ folders, recents, favorites, settings, source, tabs: s.tabs.map((t) => t.path) });
  };
  useStore.subscribe((s, p) => {
    if (s.tabs === p.tabs && s.folders === p.folders && s.recents === p.recents && s.favorites === p.favorites && s.settings === p.settings && s.source === p.source) return;
    clearTimeout(timer);
    timer = window.setTimeout(persist, 400);
  });
  window.addEventListener('beforeunload', persist);
}

export function setSettings(patch: Partial<AppSettings>) {
  const settings = { ...get().settings, ...patch };
  set({ settings });
  viewer?.setSettings(settings);
  if (patch.theme) {
    window.api.setTheme(patch.theme === 'dark');
    viewer?.setTheme(patch.theme === 'dark');
  }
}

// --- Sekmeler ------------------------------------------------------------------

let tabId = 0;
function makeTab(path: string, size = 0): Tab {
  const name = path.split('\\').pop() ?? path;
  return { id: `t${++tabId}`, path, name, ext: name.split('.').pop()!.toLowerCase(), size, status: 'idle' };
}

const patchTab = (id: string, patch: Partial<Tab>) => set((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...patch } : t)) }));

export interface OpenOptions {
  background?: boolean;
  playlist?: string[];
}

/** Dosyaları sekmelerde açar; zaten açık olanın sekmesine geçer. */
export function openFiles(files: FileInfo[], { background, playlist }: OpenOptions = {}) {
  if (!files.length) return;
  const { tabs } = get();
  const byPath = new Map(tabs.map((t) => [t.path.toLowerCase(), t]));
  const fresh: Tab[] = [];
  let first: string | null = null;
  for (const f of files) {
    let t = byPath.get(f.path.toLowerCase());
    if (!t) {
      t = { ...makeTab(f.path, f.size), playlist };
      byPath.set(f.path.toLowerCase(), t);
      fresh.push(t);
    }
    first ??= t.id;
  }
  // Çok sayıda dosya bırakıldığında ilk 8'i hazırlanır, kalanı sekmesine geçilince yüklenir.
  fresh.slice(0, MAX_BACKGROUND).forEach((t) => (t.status = 'queued'));
  set({ tabs: [...tabs, ...fresh] });
  remember(files);
  if (background) void pump();
  else activate(first);
}

function remember(files: FileInfo[]) {
  const now = Date.now();
  const paths = new Set(files.map((f) => f.path.toLowerCase()));
  const recents = [...files.map((f, i) => ({ ...f, opened: now - i })), ...get().recents.filter((r) => !paths.has(r.path.toLowerCase()))];
  set({ recents: recents.slice(0, MAX_RECENTS) });
}

export async function openPaths(paths: string[]) {
  const { models, folders, images, unknown } = await window.api.classify(paths);
  if (models.length) openFiles(models);
  for (const f of folders) await addFolder(f);
  if (images.length && !models.length) await dropTextures(images);
  if (unknown.length && !models.length && !folders.length && !images.length) {
    const exts = [...new Set(unknown.map((p) => p.match(/\.[^.\\]+$/)?.[0] ?? 'bu dosya'))].join(', ');
    toast(`Desteklenmeyen dosya türü: ${exts}`, 'error');
  }
}

export function activate(id: string | null) {
  const tab = get().tabs.find((t) => t.id === id);
  set({ active: tab ? id : null, selected: null, uvMaterial: null, time: 0 });
  const session = sessionOf(id);
  viewer?.setActive(session ?? null);
  if (session) set({ selected: session.selected, time: session.action?.time ?? 0 });
  if (tab && (tab.status === 'idle' || tab.status === 'queued')) {
    patchTab(tab.id, { status: 'queued' });
    void pump();
  }
}

let busy = false;
/** Sıradaki sekmeyi yükler. Açık sekme her zaman önceliklidir. */
async function pump() {
  if (busy || !viewer) return;
  const { tabs, active } = get();
  const next = tabs.find((t) => t.id === active && t.status === 'queued') ?? tabs.find((t) => t.status === 'queued');
  if (!next) return;
  busy = true;
  const { id, path } = next;
  patchTab(id, { status: 'loading', phase: 'read', error: undefined });
  const stillWanted = () => get().tabs.some((t) => t.id === id && t.path === path);
  try {
    const model = await viewer.load(path, (phase) => stillWanted() && patchTab(id, { phase }));
    const session = new Session(model);
    if (!stillWanted()) session.dispose();
    else {
      sessions.set(id, session);
      if (model.clips.length) session.playClip(0);
      patchTab(id, { status: 'ready', phase: undefined, size: model.bytes });
      if (get().active === id) viewer.setActive(session);
      // Adından eşleştirilen texture'lar arkadan gelir; rapor bitince güncellenir.
      void model.textures.settled().then(() => {
        session.refreshReport();
        touch();
      });
    }
  } catch (e) {
    console.error(path, e);
    if (stillWanted()) patchTab(id, { status: 'error', phase: undefined, error: e instanceof Error ? e.message : String(e) });
  }
  busy = false;
  touch();
  void pump();
}

export function closeTab(id: string) {
  const { tabs, active } = get();
  const i = tabs.findIndex((t) => t.id === id);
  if (i < 0) return;
  closed.push(tabs[i].path);
  const rest = tabs.filter((t) => t.id !== id);
  const session = sessions.get(id);
  sessions.delete(id);
  set({ tabs: rest });
  if (active === id) activate(rest[Math.min(i, rest.length - 1)]?.id ?? null);
  if (session) viewer?.disposeSession(session);
}

export function closeOthers(id: string | null) {
  for (const t of get().tabs) if (t.id !== id) closeTab(t.id);
}

export async function reopenClosed() {
  const p = closed.pop();
  if (p) await openPaths([p]);
}

export function cycleTab(step: number) {
  const { tabs, active } = get();
  if (!tabs.length) return;
  const i = tabs.findIndex((t) => t.id === active);
  activate(tabs[(i + step + tabs.length) % tabs.length].id);
}

export function reload(id: string) {
  swap(id, get().tabs.find((t) => t.id === id)!.path);
}

function swap(id: string, path: string) {
  const session = sessions.get(id);
  sessions.delete(id);
  const { playlist } = get().tabs.find((t) => t.id === id)!;
  patchTab(id, { ...makeTab(path), id, playlist, status: 'queued', error: undefined });
  if (get().active === id) activate(id);
  if (session) viewer?.disposeSession(session);
}

/** Aynı sekmede listedeki önceki / sonraki modele geçer. */
export async function step(delta: number) {
  const { active, tabs } = get();
  const tab = tabs.find((t) => t.id === active);
  if (!tab?.playlist || tab.playlist.length < 2) return;
  const i = tab.playlist.findIndex((p) => p.toLowerCase() === tab.path.toLowerCase());
  const path = tab.playlist[(i + delta + tab.playlist.length) % tab.playlist.length];
  const other = tabs.find((t) => t.id !== tab.id && t.path.toLowerCase() === path.toLowerCase());
  if (other) return activate(other.id);
  swap(tab.id, path);
  const [info] = await window.api.describe([path]);
  if (info) remember([info]);
}

export async function ensurePlaylist(id: string) {
  const tab = get().tabs.find((t) => t.id === id);
  if (!tab || tab.playlist) return;
  patchTab(id, { playlist: await window.api.siblings(tab.path) });
}

// --- Seçim ve malzemeler ---------------------------------------------------------

export function selectObject(o: THREE.Object3D | null) {
  viewer?.select(o);
  const entry = o ? activeSession()?.model.materials.find((m) => m.meshes.includes(o as THREE.Mesh)) : undefined;
  set((s) => ({ selected: o, uvMaterial: entry?.id ?? s.uvMaterial }));
}

export function currentMaterial(): MaterialEntry | null {
  const list = activeSession()?.model.materials ?? [];
  const { uvMaterial } = get();
  return list.find((m) => m.id === uvMaterial) ?? list.find((m) => (m.material as StdMaterial).map) ?? list[0] ?? null;
}

const SLOT_LABEL: Record<Kind, string> = {
  map: 'renk', normalMap: 'normal', roughnessMap: 'roughness', metalnessMap: 'metallic', aoMap: 'AO', emissiveMap: 'emissive',
  alphaMap: 'opaklık', bumpMap: 'bump', orm: 'ORM', rma: 'RMA', maskMap: 'mask map', metallicSmoothness: 'metallic-smoothness', gloss: 'gloss',
};

export async function setTexture(entry: MaterialEntry, kind: Kind, file: string) {
  const s = activeSession();
  if (!s) return;
  try {
    await assignTexture(entry.material as StdMaterial, kind, file, s.model.textures, 'manual');
    s.refreshReport();
    viewer?.refresh();
  } catch {
    toast(`${baseName(file)} okunamadı`, 'error');
  }
  touch();
}

/** Model açıkken bırakılan görseller, adlarına göre doğru kanala bağlanır. */
async function dropTextures(images: string[]) {
  const s = activeSession();
  if (!s) return toast('Texture uygulamak için önce bir model aç.', 'error');
  const list = s.model.materials.filter((m) => (m.material as StdMaterial).isMeshStandardMaterial);
  const picked = get().uvMaterial ? currentMaterial() : null;
  const targets = picked ? [picked] : list;
  const result = matchTextures(
    targets.map((m) => ({ name: m.name, meshNames: m.meshes.map((x) => x.name), existing: {} })),
    images,
    { modelName: s.model.content.name || get().tabs.find((t) => t.id === get().active)!.name, soleModel: true },
  );
  const jobs: [MaterialEntry, Kind, string][] = [];
  targets.forEach((m, i) => (Object.entries(result[i]) as [Kind, string][]).forEach(([k, f]) => jobs.push([m, k, f])));
  if (!jobs.length) {
    const target = picked ?? (list.length === 1 ? list[0] : null);
    if (!target) return toast('Hangi malzemeye uygulanacağı anlaşılamadı. Önce modelde bir parça seç, sonra görseli bırak.', 'error');
    for (const f of images) jobs.push([target, parseTextureName(f).kind ?? 'map', f]);
  }
  for (const j of jobs) await setTexture(...j);
  const names = [...new Set(jobs.map(([m]) => m.name))];
  toast(`${[...new Set(jobs.map(([, k]) => SLOT_LABEL[k]))].join(', ')} → ${names.length > 2 ? `${names.length} malzeme` : names.join(', ')}`);
}

// --- Kütüphane -------------------------------------------------------------------

export async function addFolder(path: string) {
  const { folders } = get();
  const known = folders.find((f) => f.toLowerCase() === path.toLowerCase());
  if (!known) set({ folders: [...folders, path] });
  activate(null);
  set({ source: { kind: 'folder', root: known ?? path, dir: '' } });
  await rescan(known ?? path);
  const n = get().scans[known ?? path]?.files.length ?? 0;
  toast(n ? `${n.toLocaleString('tr')} model bulundu` : 'Bu klasörde desteklenen model bulunamadı.', n ? 'info' : 'error');
}

export function removeFolder(path: string) {
  set((s) => {
    const { [path]: _gone, ...scans } = s.scans;
    return {
      folders: s.folders.filter((f) => f !== path),
      scans,
      source: s.source.kind === 'folder' && s.source.root === path ? { kind: 'recent' } : s.source,
    };
  });
}

export async function rescan(root: string) {
  set((s) => ({ scans: { ...s.scans, [root]: { files: s.scans[root]?.files ?? [], scanning: true } } }));
  const files = await window.api.scanFolder(root);
  if (!get().folders.includes(root)) return;
  set((s) => ({ scans: { ...s.scans, [root]: { files, scanning: false } } }));
}

export function toggleFavorite(f: FileInfo) {
  set((s) => {
    const has = s.favorites.some((x) => x.path === f.path);
    const { path, name, ext, size, mtime } = f;
    return { favorites: has ? s.favorites.filter((x) => x.path !== f.path) : [{ path, name, ext, size, mtime }, ...s.favorites] };
  });
}

export const forgetRecent = (path: string) => set((s) => ({ recents: s.recents.filter((r) => r.path !== path) }));
