import { create } from 'zustand';
import type * as THREE from 'three';
import { Session, Viewer, type Section, type ViewSettings } from './three/viewer.ts';
import { assignTexture, type MaterialEntry, type StdMaterial } from './three/materials.ts';
import { baseName, matchTextures, parseTextureName, type Kind, type Slot } from './three/textureMatch.ts';
import type { LoadedModel, Phase } from './three/load.ts';
import { num, type Unit } from './format.ts';
import { tr, type Lang } from './i18n.ts';
import type { Up } from './three/orient.ts';
import { isNarrow, isWeb } from './platform.ts';
import { cleanTag, groupKey, idOf, plainFile, toggleTag, type Collection, type Group, type Tags } from './library.ts';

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
  /** Hızlı bakış: sekme çubuğunda görünmez, kapanınca iz bırakmaz. */
  peek?: boolean;
}

export interface Recent extends FileInfo {
  opened: number;
}

/** Kullanıcının bir dosya için belirlediği ölçek: bir model biriminin metre karşılığı ve gösterim birimi. */
export interface Scale {
  unit: number;
  showIn: Unit | null;
}

export type Source = { kind: 'recent' } | { kind: 'favorites' } | { kind: 'collection'; id: string } | { kind: 'tag'; tag: string } | { kind: 'folder'; root: string; dir: string };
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
  /** Aynı modelin biçimleri tek kartta toplanır. */
  grouped: boolean;
  /** Seçilmediyse işletim sisteminin ya da tarayıcının dili geçerlidir. */
  language?: Lang;
  /** Yalnızca masaüstü: açılışta yeni sürüm var mı diye GitHub'a sorulur. */
  updates: boolean;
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
  /** Ölçüm noktaları değişti. */
  measured: number;

  folders: string[];
  recents: Recent[];
  favorites: FileInfo[];
  /** `locked`: tarayıcı klasörü okumak için yeniden izin istiyor (yalnızca web). */
  scans: Record<string, { files: FileInfo[]; scanning: boolean; locked?: boolean }>;
  source: Source;
  /** Kullanıcının seçtiği yukarı ekseni, dosya yoluna göre. */
  orient: Record<string, Up>;
  scales: Record<string, Scale>;
  /** Çok biçimli modelin kartında gösterilecek dosya, grup anahtarına göre. */
  covers: Record<string, string>;
  tags: Tags;
  collections: Collection[];

  measuring: boolean;
  section: Section | null;
  /** Etkin modelin yanında gösterilen sekme. */
  compare: string | null;
  /** Karşılaştırmada modeller gerçek boyutlarıyla durur. */
  trueScale: boolean;
  /** Ctrl+K araması; 'compare' karşılaştırılacak modeli seçtirir. */
  palette: 'all' | 'compare' | null;
  exporting: boolean;
  /** Yayımlanmış daha yeni sürümün numarası. */
  update: string | null;
  toasts: Toast[];
}

export const defaultSettings: AppSettings = {
  mode: 'textured', channel: 'map', uvChannel: 0, wire: false, grid: false, shadow: true, reflect: true, skeleton: false, bounds: false,
  env: 'studio', envRotation: 0, exposure: 1, backdrop: 'auto', ortho: false, autoRotate: false,
  theme: 'dark', panel: !isNarrow, cardSize: 196, grouped: true, updates: true,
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
  measured: 0,
  folders: [],
  recents: [],
  favorites: [],
  scans: {},
  source: { kind: 'recent' },
  orient: {},
  scales: {},
  covers: {},
  tags: {},
  collections: [],
  measuring: false,
  section: null,
  compare: null,
  trueScale: false,
  palette: null,
  exporting: false,
  update: null,
  toasts: [],
}));

const get = useStore.getState;
const set = useStore.setState;

/** Three.js tarafı React dışında yaşar. */
export let viewer: Viewer | null = null;
const sessions = new Map<string, Session>();
const closed: string[] = [];
/** Arka plan sekmelerinin toplam belleği bunu aşarsa en uzun süredir bakılmayan boşaltılır. */
const MEMORY_BUDGET = Math.min(3e9, ((navigator as { deviceMemory?: number }).deviceMemory ?? 8) * 4e8);
const MAX_BACKGROUND = 8;
const MAX_RECENTS = 300;

export const sessionOf = (id: string | null) => (id ? sessions.get(id) : undefined);
export const activeSession = () => sessionOf(get().active);
export const touch = () => set((s) => ({ tick: s.tick + 1 }));

export function attachViewer(v: Viewer) {
  viewer = v;
  v.events.measure = () => set((s) => ({ measured: s.measured + 1 }));
  v.events.select = (o) => selectObject(o);
  // Zaman göstergesi saniyede 30 kez yenilenir; 164 Hz ekranda arayüzü her karede çalıştırmaya değmez.
  let shown = 0;
  v.events.time = (time) => {
    const now = performance.now();
    if (now - shown < 33) return;
    shown = now;
    set({ time });
  };
  v.events.contextLost = () => toast(tr('Ekran kartı bağlantısı koptu, yeniden kuruluyor…'), 'error');
  v.setTheme(get().settings.theme === 'dark');
  void v.warmUp();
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

/** Uygulama kapanınca saklananlar (açık sekmeler ayrıca yazılır). */
const SAVED = ['settings', 'folders', 'recents', 'favorites', 'source', 'orient', 'scales', 'covers', 'tags', 'collections'] as const;

export async function restore() {
  const saved = (await window.api.loadState()) as Partial<Pick<State, (typeof SAVED)[number]> & { tabs: string[] }>;
  const settings = { ...defaultSettings, ...saved.settings, autoRotate: false };
  const folders = saved.folders ?? [];
  const from = saved.source;
  const gone = (from?.kind === 'folder' && !folders.includes(from.root)) || (from?.kind === 'collection' && !saved.collections?.some((c) => c.id === from.id));
  const source = gone ? undefined : from;
  set({
    ready: true,
    settings,
    folders,
    recents: saved.recents ?? [],
    favorites: saved.favorites ?? [],
    orient: saved.orient ?? {},
    scales: saved.scales ?? {},
    covers: saved.covers ?? {},
    tags: saved.tags ?? {},
    collections: saved.collections ?? [],
    tabs: (saved.tabs ?? []).map((p) => makeTab(p)),
    source: source ?? (folders[0] && !saved.recents?.length ? { kind: 'folder', root: folders[0], dir: '' } : { kind: 'recent' }),
  });
  for (const f of folders) void rescan(f);
  let timer = 0;
  const persist = () => {
    const s = get();
    window.api.saveState({ ...Object.fromEntries(SAVED.map((k) => [k, s[k]])), tabs: s.tabs.filter((t) => !t.peek).map((t) => t.path) });
  };
  let held = false;
  useStore.subscribe((s) => {
    const wait = s.tabs.some((t) => t.id === s.active && (t.status === 'queued' || t.status === 'loading'));
    if (wait !== held) window.api.holdThumbs((held = wait));
  });
  useStore.subscribe((s, p) => {
    if (s.tabs === p.tabs && SAVED.every((k) => s[k] === p[k])) return;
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

export function setLanguage(language: Lang) {
  setSettings({ language });
  window.api.setLanguage(language); // Metinler yeni dille kurulsun diye sayfayı yeniden yükler.
}

/** Yeni sürüm varsa kenar çubuğunda gösterilir. Açılışı yavaşlatmasın diye biraz sonra sorulur. */
export function watchUpdates() {
  const ask = async () => set({ update: get().settings.updates ? ((await window.api.checkUpdate?.()) ?? null) : null });
  setTimeout(ask, 4000);
  useStore.subscribe((s, p) => {
    if (s.settings.updates !== p.settings.updates) void ask();
  });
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
  peek?: boolean;
  playlist?: string[];
}

/** Dosyaları sekmelerde açar; zaten açık olanın sekmesine geçer. */
export function openFiles(files: FileInfo[], { background, playlist, peek }: OpenOptions = {}) {
  if (!files.length) return;
  if (!background) closePeek(false);
  const byPath = new Map(get().tabs.map((t) => [t.path.toLowerCase(), t]));
  const fresh: Tab[] = [];
  let first: string | null = null;
  for (const f of files) {
    let t = byPath.get(f.path.toLowerCase());
    if (!t) {
      t = { ...makeTab(f.path, f.size), playlist, peek };
      byPath.set(f.path.toLowerCase(), t);
      fresh.push(t);
    }
    first ??= t.id;
  }
  // Çok sayıda dosya bırakıldığında ilk 8'i hazırlanır, kalanı sekmesine geçilince yüklenir.
  fresh.slice(0, MAX_BACKGROUND).forEach((t) => (t.status = 'queued'));
  set((s) => ({ tabs: [...s.tabs, ...fresh] }));
  if (!peek) remember(files);
  if (background) pump();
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
  if (isWeb && images.length) reloadUntextured(models); // Açık model bu kez görselleriyle birlikte bırakıldı.
  for (const f of folders) await addFolder(f);
  if (images.length && !models.length) await dropTextures(images);
  if (unknown.length && !models.length && !folders.length && !images.length) {
    const exts = [...new Set(unknown.map((p) => p.match(/\.[^.\\]+$/)?.[0] ?? tr('bu dosya')))].join(', ');
    toast(tr('Desteklenmeyen dosya türü: {ad}', { ad: exts }), 'error');
  }
}

/** Web: siteyle gelen örnek modeli indirip açar. */
export async function openSample() {
  toast(tr('Örnek model indiriliyor…'));
  try {
    await openPaths(await window.api.sample!());
  } catch {
    toast(tr('Örnek model indirilemedi. Bağlantını denetleyip yeniden dene.'), 'error');
  }
}

/** Yeni yazılan dosyayı açar; aynı dosya zaten açıksa sekmesi yeni haliyle yenilenir. */
export async function openSaved(path: string) {
  const old = get().tabs.find((t) => idOf(t.path) === idOf(path));
  await openPaths([path]);
  if (old) reload(old.id);
}

function reloadUntextured(models: FileInfo[]) {
  const paths = new Set(models.map((m) => idOf(m.path)));
  for (const t of get().tabs) if (paths.has(idOf(t.path)) && sessions.get(t.id)?.model.textures.missing.size) reload(t.id);
}

export function activate(id: string | null) {
  const before = get();
  const tab = before.tabs.find((t) => t.id === id);
  const same = before.active === id;
  set({ active: tab ? id : null, selected: null, uvMaterial: null, time: 0, ...(same ? {} : { section: null, compare: null }) });
  if (!same) {
    setMeasuring(false);
    viewer?.setCompare(null);
  }
  if (!same && before.tabs.some((t) => t.id === before.active && t.peek)) closeTab(before.active!);
  const session = sessionOf(id);
  if (session) set({ selected: session.selected, time: session.action?.time ?? 0 });
  if (session && tab) void show(tab.id, session);
  else void viewer?.setActive(null);
  if (tab && (tab.status === 'idle' || tab.status === 'queued')) {
    patchTab(tab.id, { status: 'queued' });
    pump();
  }
}

/** Modeli ekrana getirir; ilk gösterimde ekran kartına yüklenene kadar sekme hazırlanıyor görünür. */
async function show(id: string, session: Session) {
  used.delete(id);
  used.add(id);
  if (!session.warm) patchTab(id, { status: 'loading', phase: 'gpu' });
  await viewer?.setActive(session);
  if (sessions.get(id) === session) patchTab(id, { status: 'ready', phase: undefined });
}

/** Kütüphaneden ayrılmadan modele bakar; boşluk tuşuyla açılıp kapanır. */
export function peekFile(file: FileInfo, playlist: string[]) {
  const known = get().tabs.find((t) => t.path.toLowerCase() === file.path.toLowerCase());
  if (known) return activate(known.id);
  openFiles([file], { playlist, peek: true });
}

export const peeking = (s: State) => s.tabs.find((t) => t.id === s.active)?.peek === true;

/** Hızlı bakışı kapatır ya da (`keep`) kalıcı sekmeye çevirir. */
export function closePeek(keep: boolean) {
  const s = get();
  const tab = s.tabs.find((t) => t.peek);
  if (!tab) return;
  if (!keep) return closeTab(tab.id);
  patchTab(tab.id, { peek: false });
  void window.api.describe([tab.path]).then(([f]) => f && remember([f]));
}

/** Etkin modelin yanına ikinci bir model koyar. */
export function compareWith(target: FileInfo | string | null) {
  const { active } = get();
  if (!target) {
    set({ compare: null });
    viewer?.setCompare(null);
    return;
  }
  let tab = typeof target === 'string' ? get().tabs.find((t) => t.id === target) : get().tabs.find((t) => t.path.toLowerCase() === target.path.toLowerCase());
  if (!tab && typeof target !== 'string') {
    openFiles([target], { background: true });
    tab = get().tabs.find((t) => t.path.toLowerCase() === target.path.toLowerCase());
  }
  if (!tab || tab.id === active) return;
  if (!active) {
    activate(tab.id);
    return toast(tr('Karşılaştırmak için ikinci bir model seç.'));
  }
  setSection(null);
  set({ compare: tab.id });
  const session = sessions.get(tab.id);
  if (session) return void showCompare(tab.id, session);
  viewer?.setCompare(null);
  if (tab.status !== 'loading') patchTab(tab.id, { status: 'queued' });
  pump();
}

/** Kütüphanede seçilen iki modeli yan yana açar. */
export function comparePair(a: FileInfo, b: FileInfo) {
  openFiles([a]);
  compareWith(b);
}

async function showCompare(id: string, session: Session) {
  used.delete(id);
  used.add(id);
  await viewer?.setCompare(session);
  touch();
}

export function setMeasuring(on: boolean) {
  set({ measuring: on });
  viewer?.setMeasuring(on);
}

export function setSection(section: Section | null) {
  if (section && get().compare) compareWith(null);
  set({ section });
  viewer?.setSection(section);
}

export function setTrueScale(on: boolean) {
  set({ trueScale: on });
  viewer?.setTrueScale(on);
}

/** Süren yüklemeler: sekme → iptal. Arka planda tek dosya çözülür; açık sekme onu beklemeden başlar. */
const jobs = new Map<string, AbortController>();
/** Sekmelerin bakılma sırası, en son bakılan sonda. */
const used = new Set<string>();
/** Bellek için boşaltılan sekmelerin bakış açısı. */
const views = new Map<string, Pick<Session, 'position' | 'target' | 'orthoZoom' | 'orthoHeight'>>();

function pump() {
  if (!viewer) return;
  const { tabs, active } = get();
  const own = tabs.find((t) => t.id === active && t.status === 'queued') ?? tabs.find((t) => t.id === get().compare && t.status === 'queued');
  const next = own ?? tabs.find((t) => t.status === 'queued');
  if (!next || jobs.size >= (own ? 2 : 1)) return;
  void loadTab(next).finally(() => {
    touch();
    pump();
  });
}

async function loadTab({ id, path }: Tab) {
  const job = new AbortController();
  jobs.set(id, job);
  const { signal } = job;
  patchTab(id, { status: 'loading', phase: 'read', error: undefined });
  try {
    if (window.api.unlock && !(await window.api.unlock(path))) throw new Error(tr('Tarayıcı bu dosyayı okumak için izin istiyor. “Yeniden dene”ye basıp izin ver; olmazsa dosyayı ya da klasörünü yeniden ekle.'));
    const model = await viewer!.load(path, { signal, up: get().orient[idOf(path)], onPhase: (phase) => !signal.aborted && patchTab(id, { phase }) });
    applyScale(model, get().scales[idOf(path)]);
    const session = new Session(model);
    if (signal.aborted) return session.dispose();
    sessions.set(id, session);
    session.start();
    const view = views.get(id);
    if (view) {
      Object.assign(session, view, { framed: true });
      views.delete(id);
    }
    patchTab(id, { size: model.bytes });
    if (get().active === id) await show(id, session);
    else patchTab(id, { status: 'ready', phase: undefined });
    if (get().compare === id) await showCompare(id, session);
    trim();
    // Adından eşleştirilen texture'lar arkadan gelir; rapor bitince güncellenir.
    void model.textures.settled().then(() => {
      session.refreshReport();
      touch();
      // Tarayıcı, tek açılan dosyanın yanındakileri gösteremez.
      if (isWeb && model.textures.missing.size && !get().folders.some((f) => path.startsWith(`${f}\\`))) toast(tr('Texture’ları görmek için modeli görselleriyle birlikte ya da klasörüyle bırak.'));
    });
  } catch (e) {
    if (signal.aborted) return;
    console.error(path, e);
    patchTab(id, { status: 'error', phase: undefined, error: e instanceof Error ? e.message : String(e) });
  } finally {
    if (jobs.get(id) === job) jobs.delete(id);
  }
}

function cancel(id: string) {
  jobs.get(id)?.abort();
  jobs.delete(id);
  used.delete(id);
  views.delete(id);
}

/** Bellek bütçesi aşılırsa arka plandaki en eski sekmeyi boşaltır; sekmeye dönülünce yeniden yüklenir. */
function trim() {
  const { active } = get();
  let total = 0;
  for (const s of sessions.values()) total += s.bytes;
  const order = [...sessions.keys()].sort((a, b) => [...used].indexOf(a) - [...used].indexOf(b));
  for (const id of order) {
    if (total <= MEMORY_BUDGET) return;
    const s = sessions.get(id)!;
    if (id === active || id === get().compare || s.edited) continue;
    total -= s.bytes;
    sessions.delete(id);
    if (s.framed) views.set(id, { position: s.position, target: s.target, orthoZoom: s.orthoZoom, orthoHeight: s.orthoHeight });
    viewer?.disposeSession(s);
    patchTab(id, { status: 'idle' });
  }
}

export function closeTab(id: string) {
  const { tabs, active } = get();
  const i = tabs.findIndex((t) => t.id === id);
  if (i < 0) return;
  if (!tabs[i].peek) closed.push(tabs[i].path);
  cancel(id);
  if (get().compare === id) compareWith(null);
  const rest = tabs.filter((t) => t.id !== id);
  const session = sessions.get(id);
  sessions.delete(id);
  set({ tabs: rest });
  // Hızlı bakış kapanınca kütüphanede kalınır.
  if (active === id) activate(tabs[i].peek ? null : (rest[Math.min(i, rest.length - 1)]?.id ?? null));
  if (session) viewer?.disposeSession(session);
  pump();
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
  cancel(id);
  const session = sessions.get(id);
  sessions.delete(id);
  const { playlist, peek } = get().tabs.find((t) => t.id === id)!;
  patchTab(id, { ...makeTab(path), id, playlist, peek, status: 'queued', error: undefined });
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
  if (info && !tab.peek) remember([info]);
}

/** Aynı sekmede modelin başka bir biçimini açar. */
export async function switchFormat(path: string) {
  const { active, tabs } = get();
  const tab = tabs.find((t) => t.id === active);
  if (!tab || tab.path.toLowerCase() === path.toLowerCase()) return;
  const other = tabs.find((t) => t.id !== tab.id && t.path.toLowerCase() === path.toLowerCase());
  if (other) return activate(other.id);
  swap(tab.id, path);
  const [info] = await window.api.describe([path]);
  if (info && !tab.peek) remember([info]);
}

export async function ensurePlaylist(id: string) {
  const tab = get().tabs.find((t) => t.id === id);
  if (!tab || tab.playlist) return;
  patchTab(id, { playlist: await window.api.siblings(tab.path) });
}

export function setUp(up: Up | null) {
  const s = activeSession();
  const tab = get().tabs.find((t) => t.id === get().active);
  if (!s || !tab) return;
  const { [idOf(tab.path)]: _old, ...rest } = get().orient;
  set({ orient: up ? { ...rest, [idOf(tab.path)]: up } : rest });
  if (!up) return reload(tab.id); // Otomatik yöne dönüş: dosya yeniden değerlendirilir.
  set({ section: null });
  s.setUp(up);
  viewer?.rebuildGround();
  viewer?.view('home');
  touch();
}

function applyScale(model: LoadedModel, scale?: Scale | null) {
  model.unit = scale?.unit ?? model.fileUnit;
  model.showIn = scale?.showIn ?? null;
}

/** Etkin modelin ölçeğini değiştirir; null dosyadaki ölçüye döner. Köşeler değil birim değişir: dosyaya dokunulmaz. */
export function setScale(scale: Scale | null) {
  const s = activeSession();
  const tab = get().tabs.find((t) => t.id === get().active);
  if (!s || !tab) return;
  const { [idOf(tab.path)]: _old, ...rest } = get().scales;
  set({ scales: scale ? { ...rest, [idOf(tab.path)]: scale } : rest });
  applyScale(s.model, scale);
  viewer?.rescaled();
  touch();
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
  map: tr('renk'), normalMap: 'normal', roughnessMap: 'roughness', metalnessMap: 'metallic', aoMap: 'AO', emissiveMap: 'emissive',
  alphaMap: tr('opaklık'), bumpMap: 'bump', orm: 'ORM', rma: 'RMA', maskMap: 'mask map', metallicSmoothness: 'metallic-smoothness', gloss: 'gloss',
};

export async function setTexture(entry: MaterialEntry, kind: Kind, file: string) {
  const s = activeSession();
  if (!s) return;
  try {
    await assignTexture(entry.material as StdMaterial, kind, file, s.model.textures, 'manual');
    s.edited = true;
    s.refreshReport();
    viewer?.refresh();
  } catch {
    toast(tr('{ad} okunamadı', { ad: baseName(file) }), 'error');
  }
  touch();
}

/** Model açıkken bırakılan görseller, adlarına göre doğru kanala bağlanır. */
async function dropTextures(images: string[]) {
  const s = activeSession();
  if (!s) return toast(tr('Texture uygulamak için önce bir model aç.'), 'error');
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
    if (!target) return toast(tr('Hangi malzemeye uygulanacağı anlaşılamadı. Önce modelde bir parça seç, sonra görseli bırak.'), 'error');
    for (const f of images) jobs.push([target, parseTextureName(f).kind ?? 'map', f]);
  }
  for (const j of jobs) await setTexture(...j);
  const names = [...new Set(jobs.map(([m]) => m.name))];
  toast(`${[...new Set(jobs.map(([, k]) => SLOT_LABEL[k]))].join(', ')} → ${names.length > 2 ? tr('{n} malzeme', { n: names.length }) : names.join(', ')}`);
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
  toast(n ? tr('{n} model bulundu', { n: num(n) }) : tr('Bu klasörde desteklenen model bulunamadı.'), n ? 'info' : 'error');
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
  set((s) => ({ scans: { ...s.scans, [root]: { files: files ?? [], scanning: false, locked: !files } } }));
}

/** İzin bekleyen klasörleri tek tıklamayla açar. */
export async function unlockFolders() {
  const locked = get().folders.filter((f) => get().scans[f]?.locked);
  for (const f of locked) if (await window.api.unlock?.(f)) await rescan(f);
}

/** Modelin biçimlerinden biri bile favoriyse hepsi çıkarılır; değilse karttaki dosya eklenir. */
export function toggleFavorite(f: FileInfo, variants: FileInfo[] = [f]) {
  set((s) => {
    const own = new Set(variants.map((v) => v.path));
    const rest = s.favorites.filter((x) => !own.has(x.path));
    return { favorites: rest.length < s.favorites.length ? rest : [plainFile(f), ...s.favorites] };
  });
}

export function setCover(group: Group, f: FileInfo) {
  set((s) => ({ covers: { ...s.covers, [group.key]: idOf(f.path) } }));
}

export function tagFiles(files: FileInfo[], raw: string) {
  const tag = cleanTag(raw);
  if (tag && files.length) set((s) => ({ tags: toggleTag(s.tags, files.map((f) => f.path), tag) }));
}

/** Etiketi her dosyadan kaldırır ya da (`to`) yeniden adlandırır. */
export function renameTag(tag: string, to = '') {
  const next = cleanTag(to);
  set((s) => {
    const tags: Tags = {};
    for (const [id, list] of Object.entries(s.tags)) {
      const own = [...new Set(list.map((t) => (t === tag ? next : t)).filter(Boolean))];
      if (own.length) tags[id] = own;
    }
    const shown = s.source.kind === 'tag' && s.source.tag === tag;
    return { tags, source: shown ? (next ? { kind: 'tag', tag: next } : { kind: 'recent' }) : s.source };
  });
}

export function createCollection(name: string, files: FileInfo[] = []): string {
  const id = crypto.randomUUID();
  set((s) => ({ collections: [...s.collections, { id, name: name.trim() || tr('Yeni koleksiyon'), files: files.map(plainFile) }] }));
  return id;
}

export function patchCollection(id: string, patch: Partial<Collection>) {
  set((s) => ({ collections: s.collections.map((c) => (c.id === id ? { ...c, ...patch } : c)) }));
}

export function removeCollection(id: string) {
  set((s) => ({
    collections: s.collections.filter((c) => c.id !== id),
    source: s.source.kind === 'collection' && s.source.id === id ? { kind: 'recent' } : s.source,
  }));
}

export function addToCollection(id: string, files: FileInfo[]) {
  const c = get().collections.find((x) => x.id === id);
  if (!c) return;
  const known = new Set(c.files.map((f) => idOf(f.path)));
  const fresh = files.filter((f) => !known.has(idOf(f.path))).map(plainFile);
  if (fresh.length) patchCollection(id, { files: [...c.files, ...fresh] });
  toast(tr(fresh.length ? '“{ad}” koleksiyonuna eklendi' : 'Zaten “{ad}” koleksiyonunda', { ad: c.name }));
}

export function removeFromCollection(id: string, files: FileInfo[]) {
  const gone = new Set(files.map((f) => idOf(f.path)));
  const c = get().collections.find((x) => x.id === id);
  if (c) patchCollection(id, { files: c.files.filter((f) => !gone.has(idOf(f.path))) });
}

/** Bilinen bütün dosyalar: arşiv klasörleri, son açılanlar, favoriler, koleksiyonlar. */
let indexOf: { from: unknown[]; files: FileInfo[] } | null = null;
export function allFiles(): FileInfo[] {
  const s = get();
  const from = [s.scans, s.recents, s.favorites, s.collections];
  if (indexOf && from.every((x, i) => x === indexOf!.from[i])) return indexOf.files;
  const seen = new Map<string, FileInfo>();
  const add = (list: FileInfo[]) => {
    for (const f of list) if (!seen.has(idOf(f.path))) seen.set(idOf(f.path), f);
  };
  for (const x of Object.values(s.scans)) add(x.files);
  add(s.recents);
  add(s.favorites);
  for (const c of s.collections) add(c.files);
  indexOf = { from, files: [...seen.values()] };
  return indexOf.files;
}

/** Açık dosyanın, arşivde bulunan biçimleri (kendisi dahil). */
let variants: { from: FileInfo[]; map: Map<string, FileInfo[]> } | null = null;
export function formatsOf(tab: Tab): FileInfo[] {
  const files = allFiles();
  if (variants?.from !== files) {
    const map = new Map<string, FileInfo[]>();
    for (const f of files) {
      const k = groupKey(f);
      const list = map.get(k);
      if (list) list.push(f);
      else map.set(k, [f]);
    }
    variants = { from: files, map };
  }
  return variants.map.get(groupKey({ path: tab.path, name: tab.name, ext: tab.ext, size: tab.size, mtime: 0 })) ?? [];
}

export const forgetRecent = (path: string) => set((s) => ({ recents: s.recents.filter((r) => r.path !== path) }));
