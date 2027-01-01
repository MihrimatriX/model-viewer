// Kütüphanenin arayüzden bağımsız mantığı: biçim grupları, etiketler, arama.

/** Aynı modelin farklı biçimlerdeki dosyaları; tek biçim varsa tek dosyalık grup. */
export interface Group {
  key: string;
  main: FileInfo;
  files: FileInfo[];
}

export interface Collection {
  id: string;
  name: string;
  files: FileInfo[];
}

export type Tags = Record<string, string[]>;

export const idOf = (path: string) => path.toLowerCase();

/** Kartta önce gösterilecek biçim: malzeme ve sahne bilgisini en iyi taşıyan başta. */
const PREFERENCE = ['glb', 'gltf', 'vrm', 'fbx', 'usdz', 'usd', 'usdc', 'usda', 'blend', 'dae', 'obj', '3ds', 'lwo', '3mf', 'step', 'stp', '3dm', 'iges', 'igs', 'wrl', 'ply', 'stl', 'dxf'];
const rank = (f: FileInfo) => {
  const i = PREFERENCE.indexOf(f.ext);
  return i < 0 ? PREFERENCE.length : i;
};

/** Addan, dosyanın kendi biçimini söyleyen sözcüğü atar: "HDM 06 004 FBX" → "hdm 06 004". */
const strips = new Map<string, RegExp>();
function withoutExt(name: string, ext: string): string {
  let r = strips.get(ext);
  if (!r) strips.set(ext, (r = new RegExp(`(^|[\\s._()\\[\\]-])${ext}(?=$|[\\s._()\\[\\]-])`, 'g')));
  return name.toLowerCase().replace(r, '$1').replace(/[\s._()[\]-]+/g, ' ').trim();
}

const folderKeys = new Map<string, string>();
const fileKeys = new WeakMap<FileInfo, string>();

/** Aynı klasörde ya da yalnızca biçim adıyla ayrılan kardeş klasörlerde duran aynı adlı dosyalar tek modeldir. */
export function groupKey(f: FileInfo): string {
  let key = fileKeys.get(f);
  if (key) return key;
  const cut = f.path.lastIndexOf('\\');
  const dir = f.path.slice(0, Math.max(0, cut));
  const memo = `${f.ext}|${dir}`;
  let folder = folderKeys.get(memo);
  if (folder === undefined) {
    folder = dir.split('\\').map((s) => withoutExt(s, f.ext)).filter(Boolean).join('\\');
    folderKeys.set(memo, folder);
  }
  const name = f.name.replace(/\.[^.]+$/, '');
  const stem = withoutExt(name, f.ext) || name.toLowerCase();
  // "obj\McLaren 650S\McLaren 650S.obj": dosyanın adını taşıyan son klasör ayrım sayılmaz.
  key = `${folder.endsWith(`\\${stem}`) ? folder.slice(0, -stem.length - 1) : folder}|${stem}`;
  fileKeys.set(f, key);
  return key;
}

/**
 * Dosyaları modele göre toplar; grupların sırası ilk dosyalarının sırasıdır.
 * `covers`, kullanıcının bir model için kartta görmek istediği dosyadır. `latest` ise listedeki ilk dosya öne çıkar.
 */
export function groupFiles(files: FileInfo[], covers: Record<string, string>, latest = false): Group[] {
  const groups = new Map<string, Group>();
  for (const f of files) {
    const key = groupKey(f);
    const g = groups.get(key);
    if (!g) groups.set(key, { key, main: f, files: [f] });
    else g.files.push(f);
  }
  const out = [...groups.values()];
  for (const g of out) {
    if (g.files.length < 2) continue;
    const first = g.files[0];
    g.files.sort((a, b) => rank(a) - rank(b) || a.path.length - b.path.length);
    g.main = latest ? first : (g.files.find((f) => idOf(f.path) === covers[g.key]) ?? g.files[0]);
  }
  return out;
}

export const singles = (files: FileInfo[]): Group[] => files.map((f) => ({ key: idOf(f.path), main: f, files: [f] }));

// --- Arama ------------------------------------------------------------------------

const haystacks = new WeakMap<FileInfo, string>();
function haystack(f: FileInfo): string {
  let h = haystacks.get(f);
  if (h === undefined) haystacks.set(f, (h = f.path.toLocaleLowerCase('tr')));
  return h;
}

/** Sözcüklerin hepsi yolda ya da etiketlerde geçmeli; "#kırmızı" yalnızca etikette aranır. */
export function searcher(query: string, tags: Tags): ((f: FileInfo) => boolean) | null {
  const words = query.toLocaleLowerCase('tr').split(/\s+/).filter((w) => w && w !== '#');
  if (!words.length) return null;
  return (f) => {
    const own = tags[idOf(f.path)];
    return words.every((w) => {
      if (w[0] === '#') return !!own?.some((t) => t.toLocaleLowerCase('tr').startsWith(w.slice(1)));
      return haystack(f).includes(w) || !!own?.some((t) => t.toLocaleLowerCase('tr').includes(w));
    });
  };
}

// --- Etiketler ---------------------------------------------------------------------

export const cleanTag = (t: string) => t.replace(/^#+/, '').replace(/\s+/g, ' ').trim();

export function tagCounts(tags: Tags): [string, number][] {
  const m = new Map<string, number>();
  for (const list of Object.values(tags)) for (const t of list) m.set(t, (m.get(t) ?? 0) + 1);
  return [...m].sort((a, b) => a[0].localeCompare(b[0], 'tr'));
}

/** Dosyalara etiketi ekler; hepsinde zaten varsa kaldırır. */
export function toggleTag(tags: Tags, paths: string[], tag: string): Tags {
  const ids = paths.map(idOf);
  const all = ids.every((id) => tags[id]?.includes(tag));
  const next = { ...tags };
  for (const id of ids) {
    const rest = (next[id] ?? []).filter((t) => t !== tag);
    const list = all ? rest : [...rest, tag].sort((a, b) => a.localeCompare(b, 'tr'));
    if (list.length) next[id] = list;
    else delete next[id];
  }
  return next;
}

/** Etikete adından türeyen sabit bir renk tonu verir. */
export function tagHue(tag: string): number {
  let h = 0;
  for (const c of tag) h = (h * 31 + c.codePointAt(0)!) % 360;
  return h;
}

/** Yalnızca saklanması gereken alanlar. */
export const plainFile = ({ path, name, ext, size, mtime }: FileInfo): FileInfo => ({ path, name, ext, size, mtime });
