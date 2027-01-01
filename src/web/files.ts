// Tarayıcının verdiği dosya ve klasörler. Uygulamanın geri kalanı değişmesin diye masaüstündeki gibi
// ters bölülü yollarla anılırlar: "Arabalar\Audi\a5.fbx". Dosyalar bilgisayardan çıkmaz.
import FORMATS from '../../shared/formats.json';
import { createScanner, extOf, IMAGE_EXT } from '../../shared/scan.mjs';
import { tr } from '../i18n.ts';
import * as db from './db.ts';

// TypeScript'in DOM tanımlarında henüz olmayanlar (Chrome ve Edge).
interface Permitted {
  queryPermission(o: { mode: 'read' }): Promise<PermissionState>;
  requestPermission(o: { mode: 'read' }): Promise<PermissionState>;
}
type FolderHandle = FileSystemDirectoryHandle & Permitted & { values(): AsyncIterable<FileSystemDirectoryHandle | FileSystemFileHandle> };
type FileHandle = FileSystemFileHandle & Permitted;

export interface Leaf {
  name: string;
  open(): Promise<File>;
  handle?: FileHandle;
}
type Item = { name: string; leaf: Leaf; dir?: undefined } | { name: string; dir: Dir; leaf?: undefined };

/** Klasör: içeriği istenince okunur ya da (sürüklenen tek dosyalarda) doğrudan eklenir. */
class Dir {
  private index: Map<string, Item> | null;
  private readonly read?: () => Promise<Item[]>;

  constructor(read?: () => Promise<Item[]>) {
    this.read = read;
    this.index = read ? null : new Map();
  }

  async list(): Promise<Item[]> {
    if (this.read) {
      const before = this.index;
      const items = await this.read();
      // Alt klasörler eski nesneleriyle kalır: bilinen içerikleri yeniden okunmasın.
      this.index = new Map(items.map((i) => [i.name.toLowerCase(), i.dir ? { name: i.name, dir: before?.get(i.name.toLowerCase())?.dir ?? i.dir } : i]));
    }
    return [...this.index!.values()];
  }

  async get(name: string): Promise<Item | undefined> {
    const key = name.toLowerCase();
    if (!this.index?.has(key) && this.read) await this.list();
    return this.index!.get(key);
  }

  add(item: Item) {
    (this.index ??= new Map()).set(item.name.toLowerCase(), item);
  }
}

const liveLeaf = (handle: FileHandle): Leaf => ({ name: handle.name, handle, open: () => handle.getFile() });

const liveDir = (handle: FolderHandle): Dir =>
  new Dir(async () => {
    const items: Item[] = [];
    for await (const h of handle.values()) items.push(h.kind === 'directory' ? { name: h.name, dir: liveDir(h as FolderHandle) } : { name: h.name, leaf: liveLeaf(h as FileHandle) });
    return items;
  });

/** Klasör izni vermeyen tarayıcılarda (Firefox, Safari) sürüklenen klasör. */
const entryDir = (entry: FileSystemDirectoryEntry): Dir =>
  new Dir(async () => {
    const reader = entry.createReader();
    const items: Item[] = [];
    for (;;) {
      const part = await new Promise<FileSystemEntry[]>((ok, fail) => reader.readEntries(ok, fail)); // Parça parça gelir.
      if (!part.length) return items;
      for (const e of part) items.push(e.isDirectory ? { name: e.name, dir: entryDir(e as FileSystemDirectoryEntry) } : { name: e.name, leaf: entryLeaf(e as FileSystemFileEntry) });
    }
  });
const entryLeaf = (e: FileSystemFileEntry): Leaf => ({ name: e.name, open: () => new Promise((ok, fail) => e.file(ok, fail)) });
export const fileLeaf = (f: File): Leaf => ({ name: f.name, open: async () => f });

interface Root {
  name: string;
  dir: Dir;
  handle?: FolderHandle;
}
/** Tek tek açılan dosyaların durduğu sanal klasör; birlikte açılanlar aynı alt klasördedir. */
const LOOSE = 'Tek dosyalar';
const loose: Root = { name: LOOSE, dir: new Dir() };
const roots = new Map<string, Root>([[LOOSE.toLowerCase(), loose]]);

export const dirname = (p: string) => (p.includes('\\') ? p.slice(0, p.lastIndexOf('\\')) : p);
export const join = (dir: string, name: string) => `${dir}\\${name}`;
const stem = (name: string) => name.replace(/\.[^.]*$/, '');
export const isLoose = (path: string) => path.startsWith(`${LOOSE}\\`);

async function find(path: string): Promise<Item | undefined> {
  const [first, ...rest] = path.split('\\');
  const root = roots.get(first.toLowerCase());
  let item: Item | undefined = root && { name: root.name, dir: root.dir };
  for (const part of rest) item = await item?.dir?.get(part);
  return item;
}

export async function fileAt(path: string): Promise<File | null> {
  return (await (await find(path))?.leaf?.open()) ?? null;
}

async function readDir(path: string) {
  const items = await find(path).then((i) => i?.dir?.list()).catch(() => undefined); // İzin yok ya da silinmiş: tarama durmasın.
  return (items ?? []).map((i) => ({ name: i.name, dir: !!i.dir }));
}

export async function describe(path: string): Promise<FileInfo | null> {
  const f = await fileAt(path).catch(() => null);
  return f && { path, name: path.split('\\').pop()!, ext: extOf(path), size: f.size, mtime: f.lastModified };
}

export const { MODEL_EXT, scanFolder, siblings, scanTextures } = createScanner(FORMATS, { readDir, describe, join, dirname });

export async function classify(paths: string[]) {
  const out = { models: [] as FileInfo[], folders: [] as string[], images: [] as string[], unknown: [] as string[] };
  for (const p of paths) {
    const item = await find(p).catch(() => undefined);
    const info = item?.leaf && MODEL_EXT.has(extOf(p)) ? await describe(p) : null;
    if (item?.dir) out.folders.push(p);
    else if (info) out.models.push(info);
    else if (item && IMAGE_EXT.has(extOf(p))) out.images.push(p);
    else out.unknown.push(p);
  }
  return out;
}

// --- Ekleme -------------------------------------------------------------------------

/** Klasörü kütüphanenin köklerine ekler ve adını döndürür. */
export async function addFolder(name: string, source: FolderHandle | Dir): Promise<string> {
  const handle = source instanceof Dir ? undefined : source;
  if (handle) for (const r of roots.values()) if (await r.handle?.isSameEntry(handle)) return r.name;
  // İzin hatırlanamayan tarayıcıda aynı adla gelen klasör, önceki oturumdakinin yerine geçer.
  let free = name;
  for (let i = 2; roots.get(free.toLowerCase())?.handle || free.toLowerCase() === LOOSE.toLowerCase(); i++) free = `${name} (${i})`;
  roots.set(free.toLowerCase(), { name: free, handle, dir: source instanceof Dir ? source : liveDir(source) });
  if (handle) await db.write('roots', free, handle);
  return free;
}

/** Birlikte açılan dosyaları aynı sanal klasöre koyar: model, yanındaki texture'ları bulabilsin. */
export async function addFiles(leaves: Leaf[]): Promise<string[]> {
  if (!leaves.length) return [];
  const model = leaves.find((l) => MODEL_EXT.has(extOf(l.name)));
  const name = model ? stem(model.name) : 'Görseller';
  let dir = (await loose.dir.get(name))?.dir;
  if (!dir) loose.dir.add({ name, dir: (dir = new Dir()) });
  return Promise.all(
    leaves.map(async (leaf) => {
      dir.add({ name: leaf.name, leaf });
      const path = `${LOOSE}\\${name}\\${leaf.name}`;
      if (leaf.handle) await db.write('loose', path, leaf.handle);
      return path;
    }),
  );
}

/** `<input webkitdirectory>` ile seçilen klasör. */
function folderFromList(files: File[]): { name: string; dir: Dir } | null {
  const top = new Dir();
  let name = '';
  const known = new Map<string, Dir>([['', top]]);
  for (const f of files) {
    const [root, ...parts] = f.webkitRelativePath.split('/');
    name = root;
    let at = '';
    let dir = top;
    for (const p of parts.slice(0, -1)) {
      at += `/${p}`;
      let next = known.get(at);
      if (!next) {
        known.set(at, (next = new Dir()));
        dir.add({ name: p, dir: next });
      }
      dir = next;
    }
    dir.add({ name: f.name, leaf: fileLeaf(f) });
  }
  return name ? { name, dir: top } : null;
}

/** Sürüklenenler. Tarayıcı bu listeyi olay bitince boşaltır; ilk okuma beklemeden yapılmalı. */
export async function fromDrop(data: DataTransfer): Promise<string[]> {
  const items = [...data.items].filter((i) => i.kind === 'file');
  const wanted = items.map((i) => {
    const entry = i.webkitGetAsEntry();
    const handle = (i as unknown as { getAsFileSystemHandle?(): Promise<FolderHandle | FileHandle | null> }).getAsFileSystemHandle?.();
    return { entry, file: i.getAsFile(), handle: handle?.catch(() => null) };
  });
  const paths: string[] = [];
  const leaves: Leaf[] = [];
  for (const w of wanted) {
    const handle = await w.handle;
    if (handle?.kind === 'directory') paths.push(await addFolder(handle.name, handle as FolderHandle));
    else if (handle) leaves.push(liveLeaf(handle as FileHandle));
    else if (w.entry?.isDirectory) paths.push(await addFolder(w.entry.name, entryDir(w.entry as FileSystemDirectoryEntry)));
    else if (w.file) leaves.push(fileLeaf(w.file));
  }
  return [...paths, ...(await addFiles(leaves))];
}

// --- Seçme pencereleri ------------------------------------------------------------------

interface Pickers {
  showOpenFilePicker?(o: object): Promise<FileHandle[]>;
  showDirectoryPicker?(o: object): Promise<FolderHandle>;
  showSaveFilePicker?(o: object): Promise<FileHandle>;
}
const pickers = self as unknown as Pickers;
/** Klasör izinleri sonraki açılışta da hatırlanabiliyor mu? */
export const remembers = !!pickers.showDirectoryPicker;

/** Kullanıcı pencereyi kapattıysa null. */
const unlessCancelled = <T>(p: Promise<T>) =>
  p.catch((e: unknown) => {
    if (e instanceof DOMException && e.name === 'AbortError') return null;
    throw e;
  });

function inputFiles(setup: (input: HTMLInputElement) => void): Promise<File[]> {
  return new Promise((ok) => {
    const input = document.createElement('input');
    input.type = 'file';
    setup(input);
    input.onchange = () => ok([...(input.files ?? [])]);
    input.oncancel = () => ok([]);
    input.click();
  });
}

const dots = (exts: Iterable<string>) => [...exts].map((e) => `.${e}`);

export async function pickFiles(kind: 'models' | 'image'): Promise<string[]> {
  const exts = dots(kind === 'image' ? IMAGE_EXT : [...MODEL_EXT, ...IMAGE_EXT, 'mtl', 'bin']);
  if (!pickers.showOpenFilePicker) return addFiles((await inputFiles((i) => ((i.multiple = kind === 'models'), (i.accept = exts.join()))) ).map(fileLeaf));
  const picked = await unlessCancelled(
    pickers.showOpenFilePicker({ id: kind, multiple: kind === 'models', types: [{ description: kind === 'image' ? tr('Görseller') : tr('3B modeller ve texture’ları'), accept: { 'application/octet-stream': exts } }] }),
  );
  return addFiles((picked ?? []).map(liveLeaf));
}

export async function pickFolder(): Promise<string[]> {
  if (pickers.showDirectoryPicker) {
    const handle = await unlessCancelled(pickers.showDirectoryPicker({ id: 'arsiv', mode: 'read' }));
    return handle ? [await addFolder(handle.name, handle)] : [];
  }
  const folder = folderFromList(await inputFiles((i) => (i.webkitdirectory = true)));
  return folder ? [await addFolder(folder.name, folder.dir)] : [];
}

/** `near` ile aynı klasörde bulunmayan bir ad: "a.glb" varsa "a (2).glb". Masaüstündeki kaydetme penceresi de böyle önerir. */
export async function freeName(near: string, name: string): Promise<string> {
  const dir = (await find(dirname(near)).catch(() => undefined))?.dir;
  let free = name;
  for (let i = 2; await dir?.get(free); i++) free = `${stem(name).replace(/ \(\d+\)$/, '')} (${i}).${extOf(name)}`;
  return free;
}

/** Kaydeder ve dosyayı uygulamada açılabilir kılar; vazgeçilirse null. Pencere açamayan tarayıcı indirir. */
export async function save(bytes: Uint8Array, name: string, type: string): Promise<string | null> {
  const blob = new Blob([bytes as BlobPart], { type });
  if (pickers.showSaveFilePicker) {
    const handle = await unlessCancelled(pickers.showSaveFilePicker({ id: 'kayit', suggestedName: name, types: [{ accept: { [type]: [`.${extOf(name)}`] } }] }));
    if (!handle) return null;
    const out = await handle.createWritable();
    await out.write(blob);
    await out.close();
    return (await addFiles([liveLeaf(handle)]))[0];
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  return (await addFiles([fileLeaf(new File([blob], name))]))[0];
}

// --- İzinler ----------------------------------------------------------------------------

const asking = new Map<object, Promise<boolean>>();

/**
 * Dosya ya da klasör okunabiliyor mu? Tarayıcı izni her oturumda yeniden isteyebilir;
 * `ask` ile sorulur ve bu yalnızca bir tıklamanın ardından çalışır.
 */
export async function access(path: string, ask: boolean): Promise<boolean> {
  const root = roots.get(path.split('\\')[0].toLowerCase());
  if (!root) return false;
  const handle = root.handle ?? (root === loose ? (await find(path))?.leaf?.handle : undefined);
  if (!handle) return root !== loose || !!(await find(path));
  const mode = { mode: 'read' as const };
  if ((await handle.queryPermission(mode)) === 'granted') return true;
  if (!ask) return false;
  let answer = asking.get(handle);
  if (!answer) {
    answer = handle.requestPermission(mode).then((s) => s === 'granted', () => false);
    asking.set(handle, answer);
    void answer.then(() => asking.delete(handle));
  }
  return answer;
}

/** Önceki oturumun klasörleri ve dosyaları. `used`, kütüphanede hâlâ anılan yollardır; kalanların izni unutulur. */
export async function restore(used: string[]) {
  if (!remembers) return;
  const tops = new Set(used.map((p) => p.split('\\')[0].toLowerCase()));
  for (const [name, handle] of await db.entries<FolderHandle>('roots')) {
    if (tops.has(name.toLowerCase())) roots.set(name.toLowerCase(), { name, handle, dir: liveDir(handle) });
    else void db.remove('roots', name);
  }
  const dirs = new Set(used.filter(isLoose).map((p) => dirname(p).toLowerCase()));
  for (const [path, handle] of await db.entries<FileHandle>('loose')) {
    if (!dirs.has(dirname(path).toLowerCase())) {
      void db.remove('loose', path);
      continue;
    }
    const name = path.split('\\')[1];
    let dir = (await loose.dir.get(name))?.dir;
    if (!dir) loose.dir.add({ name, dir: (dir = new Dir()) });
    dir.add({ name: handle.name, leaf: liveLeaf(handle) });
  }
}

/** Yolun başındaki klasör ya da dosya bu oturumda biliniyor mu? */
export const known = async (path: string) => (isLoose(path) ? !!(await find(path)) : roots.has(path.split('\\')[0].toLowerCase()));
