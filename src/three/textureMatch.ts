// Dosya adlarından texture kanalı çıkarma ve malzemelerle eşleştirme.
// Three.js'e bağlı değildir; `npm test` ile doğrudan sınanır.

export type Slot =
  | 'map' | 'normalMap' | 'roughnessMap' | 'metalnessMap' | 'aoMap'
  | 'emissiveMap' | 'alphaMap' | 'bumpMap';

/** Kanalları tek dosyada toplayan paketler (Unity ve Substance çıktıları). */
export type Packed = 'orm' | 'rma' | 'metallicSmoothness' | 'maskMap' | 'gloss';

export type Kind = Slot | Packed;

export interface TextureName {
  /** Sonekler atılmış kök ad: "Chair_Wood_BaseColor_2K.png" → "chair wood" */
  stem: string;
  kind: Kind | null;
  /** DirectX normal haritası: yeşil kanal ters. */
  directX: boolean;
  /** Tek harfli sonek gibi zayıf ipucu. */
  weak: boolean;
}

const KINDS: [Kind, string[]][] = [
  ['metallicSmoothness', ['metallicsmoothness', 'metalsmoothness', 'metalsmooth', 'metallicsmooth', 'metallicgloss', 'metallicglossmap']],
  ['maskMap', ['maskmap', 'mask']],
  ['orm', ['orm', 'arm', 'occlusionroughnessmetallic', 'occlusionroughnessmetalness', 'metallicroughness', 'metalroughness', 'metalrough', 'roughnessmetallic', 'rm']],
  ['rma', ['rma']],
  ['map', ['basecolor', 'basecolour', 'basecolormap', 'basemap', 'base', 'albedo', 'albedom', 'albedotransparency', 'alb', 'diffuse', 'diffusemap', 'diffusecolor', 'diff', 'dif', 'color', 'colour', 'colormap', 'col', 'maintex', 'bc', 'd', 'c']],
  ['normalMap', ['normal', 'normals', 'normalmap', 'normalgl', 'normaldx', 'normalopengl', 'normaldirectx', 'nrm', 'nrml', 'norm', 'nor', 'nmap', 'n']],
  ['roughnessMap', ['roughness', 'roughnessmap', 'rough', 'rgh', 'r']],
  ['gloss', ['gloss', 'glossiness', 'smoothness', 'glossy', 'g']],
  ['metalnessMap', ['metallic', 'metalness', 'metal', 'metallicmap', 'met', 'mtl', 'm']],
  ['aoMap', ['ambientocclusion', 'occlusion', 'ambient', 'ao', 'occ', 'o']],
  ['emissiveMap', ['emissive', 'emission', 'emissivemap', 'emit', 'emi', 'glow', 'e']],
  ['alphaMap', ['opacity', 'alpha', 'transparency', 'opacitymap']],
  ['bumpMap', ['bump', 'height', 'heightmap', 'displacement', 'disp', 'h']],
];
const LOOKUP = new Map(KINDS.flatMap(([kind, words]) => words.map((w) => [w, kind] as const)));

const NOISE = /^(\d{1,2}k|256|512|1024|2048|4096|8192|10\d\d|srgb|raw|linear|gl|dx|opengl|directx|tex|texture|map|t|u\d+v\d+)$/;

export function baseName(path: string): string {
  const file = path.split(/[\\/]/).pop() ?? path;
  return file.replace(/\.[^.]+$/, '');
}

function tokens(name: string): string[] {
  return name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/(\d)([A-Z][a-z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

export function parseTextureName(path: string): TextureName {
  const all = tokens(baseName(path));
  const directX = all.some((t) => t === 'dx' || t === 'directx' || t === 'normaldx' || t === 'normaldirectx');
  const parts = [...all];
  while (parts.length > 1 && NOISE.test(parts[parts.length - 1])) parts.pop();

  // En uzun eşleşme önce: "base color", "metallic smoothness", "occlusion roughness metallic".
  for (let len = Math.min(3, parts.length); len >= 1; len--) {
    const word = parts.slice(-len).join('');
    const kind = LOOKUP.get(word);
    if (!kind) continue;
    // "d.png" gibi tek harfli bir dosya adı sonek değildir.
    if (word.length <= 2 && parts.length === len) continue;
    // "Metal_Roughness": kök ad kalmıyorsa kısa sonek denenir (Metal malzemesinin roughness'ı).
    if (len > 1 && len === parts.length && LOOKUP.has(parts[len - 1]) && parts[len - 1].length > 2) continue;
    const stem = parts.slice(0, -len).filter((t, i) => !(i === 0 && t === 't'));
    return { stem: stem.join(' '), kind, directX, weak: word.length === 1 };
  }
  // Cerberus_A.jpg: "a" hem albedo hem alpha olabilir; albedo varsayılır ama zayıftır.
  if (parts.length > 1 && parts[parts.length - 1] === 'a') {
    return { stem: parts.slice(0, -1).join(' '), kind: 'map', directX, weak: true };
  }
  return { stem: parts.join(' '), kind: null, directX, weak: true };
}

/** Malzeme / mesh / model adını dosya kökleriyle karşılaştırılabilir hale getirir. */
export function normalizeName(name: string): string {
  const t = tokens(name.replace(/\.\d{3}$/, ''));
  while (t.length > 1 && /^(m|mat|mtl|material|mi|sm|sk|tex|t)$/.test(t[0])) t.shift();
  while (t.length > 1 && /^(m|mat|mtl|material|sg|lambert\d*|phong\d*|blinn\d*)$/.test(t[t.length - 1])) t.pop();
  return t.join(' ');
}

export interface MaterialQuery {
  name: string;
  meshNames: string[];
  /** Dosyadan gelen ve bulunabilmiş texture'ların yolları. */
  existing: Partial<Record<Slot, string>>;
}

export type Assignment = Partial<Record<Kind, string>>;

interface Group {
  stem: string;
  files: Partial<Record<Kind, string>>;
}

const compact = (s: string) => s.replace(/ /g, '');

function buildGroups(files: string[]): Map<string, Group> {
  const groups = new Map<string, Group>();
  const weakness = new Map<string, boolean>();
  const plain: { file: string; stem: string }[] = [];
  for (const file of files) {
    const info = parseTextureName(file);
    if (!info.kind) {
      plain.push({ file, stem: info.stem });
      continue;
    }
    const g = groups.get(info.stem) ?? { stem: info.stem, files: {} };
    const id = `${info.stem}|${info.kind}`;
    if (!g.files[info.kind] || (weakness.get(id) && !info.weak)) {
      g.files[info.kind] = file;
      weakness.set(id, info.weak);
    }
    groups.set(info.stem, g);
  }
  // Soneksiz görsel ("wood.png") renk haritası sayılır; açıkça adlandırılmış olan önceliklidir.
  for (const { file, stem } of plain) {
    const g = groups.get(stem) ?? { stem, files: {} };
    if (!g.files.map) g.files.map = file;
    groups.set(stem, g);
  }
  return groups;
}

/** 0 = ilgisiz, büyük = daha iyi. */
function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 100;
  const ca = compact(a);
  const cb = compact(b);
  if (ca === cb) return 95;
  const [short, long] = ca.length < cb.length ? [ca, cb] : [cb, ca];
  if (short.length < 3) return 0;
  // Sözcük sınırında kapsama: "chair" ↔ "chair wood", ama "arm" ↔ "farmhouse" değil.
  const [shortWords, longWords] = ca.length < cb.length ? [a.split(' '), b.split(' ')] : [b.split(' '), a.split(' ')];
  if (shortWords.every((w) => longWords.includes(w))) return 50 + (40 * short.length) / long.length;
  return 0;
}

export interface MatchOptions {
  modelName: string;
  /** Model klasöründe tek model varsa isimsiz eşleştirmeye izin verilir. */
  soleModel: boolean;
}

/** Her malzeme için, eksik kanallarına atanabilecek dosyaları döndürür. */
export function matchTextures(materials: MaterialQuery[], files: string[], opts: MatchOptions): Assignment[] {
  const groups = [...buildGroups(files).values()];
  const model = normalizeName(baseName(opts.modelName));

  return materials.map((mat) => {
    let best: Group | null = null;
    let bestScore = 0;
    const consider = (g: Group, score: number) => {
      // Eşitlikte daha çok kanalı olan grup kazanır.
      const total = score && score + Object.keys(g.files).length * 0.1;
      if (total > bestScore) {
        best = g;
        bestScore = total;
      }
    };

    if (mat.existing.map) {
      // Renk haritası zaten biliniyor: yalnızca aynı kökten gelen kanallar güvenlidir.
      const stem = parseTextureName(mat.existing.map).stem;
      for (const g of groups) if (g.stem === stem) consider(g, 100);
    } else {
      const names = [normalizeName(mat.name), ...mat.meshNames.map(normalizeName)];
      for (const g of groups) {
        names.forEach((n, i) => consider(g, similarity(n, g.stem) * (i === 0 ? 1 : 0.8)));
        if (materials.length === 1) consider(g, similarity(model, g.stem) * 0.7);
      }
      if (!best && opts.soleModel && materials.length === 1) {
        const usable = groups.filter((g) => g.files.map);
        if (usable.length === 1) consider(usable[0], 10);
      }
    }
    if (!best) return {};

    const out: Assignment = {};
    for (const [kind, file] of Object.entries((best as Group).files) as [Kind, string][]) {
      if (mat.existing[kind as Slot]) continue;
      if (Object.values(mat.existing).includes(file)) continue;
      out[kind] = file;
    }
    return prunePacked(out, mat.existing);
  });
}

/** Aynı kanalı hem paket hem tekil dosya dolduruyorsa tek kaynağa indirger. */
function prunePacked(a: Assignment, existing: MaterialQuery['existing']): Assignment {
  const hasRough = a.roughnessMap || existing.roughnessMap;
  const hasMetal = a.metalnessMap || existing.metalnessMap;
  const packs: Packed[] = ['orm', 'rma', 'maskMap', 'metallicSmoothness'];
  const pack = packs.find((p) => a[p]);
  if (hasRough && hasMetal) for (const p of packs) delete a[p];
  else if (pack) {
    delete a.roughnessMap;
    delete a.metalnessMap;
    delete a.gloss;
    for (const p of packs) if (p !== pack) delete a[p];
  }
  if (a.roughnessMap) delete a.gloss;
  if (a.normalMap || existing.normalMap) delete a.bumpMap;
  return a;
}

/** Modelin istediği dosya adını, diskte bulunan görsellerle eşleştirir. */
export function findReferenced(ref: string, files: string[]): string | null {
  const norm = (s: string) => s.replace(/\\/g, '/').toLowerCase();
  const wanted = norm(ref);
  const file = wanted.split('/').pop() ?? wanted;
  const wantedDirs = wanted.split('/').reverse();

  const shared = (p: string) => {
    const parts = norm(p).split('/').reverse();
    let n = 0;
    while (n < parts.length && n < wantedDirs.length && parts[n] === wantedDirs[n]) n++;
    return n;
  };
  const byName = files.filter((f) => norm(f).split('/').pop() === file);
  if (byName.length) return byName.reduce((a, b) => (shared(b) > shared(a) ? b : a));

  // Aynı ad, farklı uzantı: "Wood.tga" istenmiş ama klasörde "Wood.png" var.
  const stem = file.replace(/\.[^.]+$/, '');
  return files.find((f) => baseName(f).toLowerCase() === stem) ?? null;
}
