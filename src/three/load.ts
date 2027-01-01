import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { ColladaLoader } from 'three/examples/jsm/loaders/ColladaLoader.js';
import { TDSLoader } from 'three/examples/jsm/loaders/TDSLoader.js';
import { ThreeMFLoader } from 'three/examples/jsm/loaders/3MFLoader.js';
import { USDLoader } from 'three/examples/jsm/loaders/USDLoader.js';
import { VRMLLoader } from 'three/examples/jsm/loaders/VRMLLoader.js';
import { AMFLoader } from 'three/examples/jsm/loaders/AMFLoader.js';
import { LWOLoader } from 'three/examples/jsm/loaders/LWOLoader.js';
import { Rhino3dmLoader } from 'three/examples/jsm/loaders/3DMLoader.js';
import { KMZLoader } from 'three/examples/jsm/loaders/KMZLoader.js';
import { VTKLoader } from 'three/examples/jsm/loaders/VTKLoader.js';
import { PCDLoader } from 'three/examples/jsm/loaders/PCDLoader.js';
import { XYZLoader } from 'three/examples/jsm/loaders/XYZLoader.js';
import { VOXLoader } from 'three/examples/jsm/loaders/VOXLoader.js';
import { MD2Loader } from 'three/examples/jsm/loaders/MD2Loader.js';
import { GCodeLoader } from 'three/examples/jsm/loaders/GCodeLoader.js';
import { BVHLoader } from 'three/examples/jsm/loaders/BVHLoader.js';
import { PDBLoader } from 'three/examples/jsm/loaders/PDBLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { Ruler, Unit } from '../format.ts';
import FORMATS from '../../shared/formats.json';
import { lang, tr } from '../i18n.ts';
import { appUrl, assetUrl, webBase } from './assets.ts';
import { createManager, TextureContext } from './textures.ts';
import { neutralize, prepareMaterials, type MaterialEntry, type StdMaterial } from './materials.ts';
import type { FbxLink } from './fbxLinks.ts';
import type { ParseMessage, ParseRequest } from './parse.worker.ts';
import { guessUp, samplePoints, type Up, type UpOrigin } from './orient.ts';
import { defaultMaterial, meshFrom, pointsFrom } from './simple.ts';
import { decodeText } from './text.ts';
import { unpackScene } from './transfer.ts';

export interface FormatInfo {
  ext: string;
  name: string;
  engine: string;
  scan: boolean;
  up?: string;
  /** Bir model biriminin metre karşılığı; yoksa dosya birim taşımaz. */
  unit?: number;
  group: string;
}
export const formats = (FORMATS as FormatInfo[]).map((f) => ({ ...f, name: tr(f.name), group: tr(f.group) }));
export const formatOf = (ext: string) => formats.find((f) => f.ext === ext);

export interface LoadedModel extends Ruler {
  root: THREE.Group;
  content: THREE.Object3D;
  clips: THREE.AnimationClip[];
  materials: MaterialEntry[];
  textures: TextureContext;
  bytes: number;
  /** Bir birimin metre karşılığı; kullanıcı ölçeği değiştirdiyse onunki, bilinmiyorsa null. */
  unit: number | null;
  /** Dosyada yazan birim. */
  fileUnit: number | null;
  showIn: Unit | null;
  /** Modelin kendi koordinatlarında yukarıyı gösteren eksen. */
  up: Up;
  upOrigin: UpOrigin;
  meta: [string, string][];
  notes: string[];
}

/** Metni kullanıcıya olduğu gibi gösterilebilen hata. */
export class UserError extends Error {}
/** Dosyanın kendisine ulaşılamadı: başka okuyucu denemek anlamsızdır. */
class FileError extends UserError {}

const MISSING = tr('Dosya bulunamadı. Taşınmış ya da silinmiş olabilir.');
const EMPTY = tr('Dosya boş.');

interface Parsed {
  object: THREE.Object3D;
  clips?: THREE.AnimationClip[];
  unit?: number;
  meta?: [string, string][];
  zUp?: boolean;
  links?: FbxLink[] | null;
}

interface Ctx {
  /** Yalnızca ana iş parçacığında çözülen biçimlerde dolu; diğerlerini worker kendisi okur. */
  buffer: ArrayBuffer;
  url: string;
  bytes: number;
  onPhase: (p: Phase) => void;
  signal?: AbortSignal;
  text: () => string;
  base: string;
  name: string;
  ext: string;
  manager: THREE.LoadingManager;
  textures: TextureContext;
  sidecars: string[];
}

export type Phase = 'read' | 'parse' | 'textures' | 'gpu';

const cachedLoaders = new WeakMap<THREE.WebGLRenderer, { ktx2: KTX2Loader; draco: DRACOLoader }>();
function sharedLoaders(renderer: THREE.WebGLRenderer) {
  let l = cachedLoaders.get(renderer);
  if (!l) {
    l = { ktx2: new KTX2Loader().detectSupport(renderer), draco: new DRACOLoader() };
    cachedLoaders.set(renderer, l);
  }
  return l;
}

const nextPaint = () => new Promise<void>((r) => setTimeout(r, 16));

/** Ana iş parçacığını kilitlemeden ayrı bir worker'da çözülen biçimler. */
const WORKER_EXT = new Set(['fbx', 'obj', 'stl', 'ply']);

export interface LoadOptions {
  onPhase?: (p: Phase) => void;
  /** Sekme kapanınca çözümleme yarıda kesilir; kuyruktaki sıradaki model beklemez. */
  signal?: AbortSignal;
  /** Kullanıcının bu dosya için seçtiği yukarı ekseni. */
  up?: Up;
}

export async function loadModel(path: string, renderer: THREE.WebGLRenderer, { onPhase = () => {}, signal, up: chosen }: LoadOptions = {}): Promise<LoadedModel> {
  const name = path.split(/[\\/]/).pop()!;
  const ext = name.split('.').pop()!.toLowerCase();
  const format = formatOf(ext);
  if (!format) throw new UserError(tr('.{ad} biçimi desteklenmiyor', { ad: ext }));

  onPhase('read');
  const url = assetUrl(path);
  const { ktx2, draco } = sharedLoaders(renderer);
  const textures = new TextureContext(renderer, ktx2);
  const ctx: Ctx = {
    buffer: new ArrayBuffer(0),
    url,
    bytes: 0,
    onPhase,
    signal,
    text: () => decodeText(ctx.buffer),
    base: url.replace(/[^/]*$/, ''),
    name,
    ext,
    manager: createManager(textures),
    textures,
    sidecars: [],
  };
  const scan = self.api.scanTextures(path).then((n) => {
    textures.images = n.images;
    ctx.sidecars = n.sidecars;
    return n;
  });
  const inWorker = format.engine === 'three' && WORKER_EXT.has(ext);
  const early = inWorker ? viaWorker(ctx, scan) : null; // Okuma ve çözümleme hemen başlasın.
  early?.catch(() => {});
  if (!inWorker && format.engine === 'three') {
    const res = await fetch(url, { signal }).catch(() => null);
    if (!res?.ok) throw signal?.aborted ? new Error('iptal') : new FileError(MISSING);
    ctx.buffer = await res.arrayBuffer();
    ctx.bytes = ctx.buffer.byteLength;
    if (!ctx.bytes) throw new FileError(EMPTY);
  }
  const nearby = await scan;
  if (!inWorker) {
    onPhase('parse');
    await nextPaint(); // Çözümleme ana iş parçacığını tutmadan önce yükleniyor ekranı çizilsin.
  }

  let parsed: Parsed;
  const notes: string[] = [];
  try {
    if (format.engine === 'assimp') parsed = await viaAssimp(ctx, draco);
    else if (format.engine === 'occt') parsed = await viaOcct(ctx);
    else if (format.engine === 'ifc') parsed = await viaIfc(ctx);
    else if (early) parsed = await early;
    else parsed = await parsers[ext](ctx, draco);
    if (!hasContent(parsed)) throw new UserError(tr('Dosyada görüntülenebilir geometri yok.'));
  } catch (first) {
    if (signal?.aborted || first instanceof FileError || format.engine !== 'three' || !ASSIMP_FALLBACK.has(ext)) throw friendly(first, ext);
    // Eski FBX sürümleri gibi durumlarda ikinci bir okuyucu denenir.
    try {
      textures.missing.clear();
      parsed = await viaAssimp(ctx, draco);
      if (!hasContent(parsed)) throw first;
      notes.push(tr('Dosya yedek okuyucuyla (assimp) açıldı; bazı malzeme ayrıntıları eksik olabilir.'));
    } catch {
      throw friendly(first, ext);
    }
  }

  ctx.buffer = new ArrayBuffer(0);

  onPhase('textures');
  const content = parsed.object;
  const root = new THREE.Group();
  root.add(content);
  const fileUp: Up = (parsed.zUp ?? format.up === 'z') ? '+z' : '+y';
  let up = chosen ?? fileUp;
  if (!chosen && !TRUSTED_UP.has(ext) && !hasBones(content)) up = guessUp(samplePoints(content), fileUp);

  hideFileLights(content);
  const materials = await prepareMaterials(content, textures, {
    modelName: name,
    soleModel: nearby.modelsInFolder <= 1,
    isGltf: ext === 'glb' || ext === 'gltf' || ext === 'vrm',
    fbxLinks: ext === 'fbx' ? (parsed.links ?? []) : null,
    notes,
  });

  const unit = parsed.unit ?? format.unit ?? null;
  return {
    root,
    content,
    clips: parsed.clips ?? [],
    materials,
    textures,
    bytes: ctx.bytes,
    unit,
    fileUnit: unit,
    showIn: null,
    up,
    upOrigin: chosen ? 'manual' : up === fileUp ? 'file' : 'auto',
    meta: parsed.meta ?? [],
    notes,
  };
}

/** Yönü biçimin kuralıyla kesin olan ya da yönün anlam taşımadığı dosyalarda tahmin yapılmaz. */
const TRUSTED_UP = new Set(['glb', 'gltf', 'vrm', 'usdz', 'usd', 'usda', 'usdc', 'ifc', 'step', 'stp', 'iges', 'igs', 'brep', '3dm', '3mf', 'amf', 'gcode', 'bvh', 'vox', 'pdb', 'md2', 'md3', 'md5mesh', 'pcd', 'xyz', 'kmz']);

function hasBones(root: THREE.Object3D) {
  let found = false;
  root.traverse((o) => (found ||= (o as THREE.Bone).isBone === true));
  return found;
}

function hasContent(p: Parsed) {
  let ok = (p.clips?.length ?? 0) > 0;
  p.object.traverse((o) => {
    const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    if (g?.attributes?.position?.count) ok = true;
  });
  return ok;
}

function hideFileLights(root: THREE.Object3D) {
  root.traverse((o) => {
    if ((o as THREE.Light).isLight) o.visible = false;
  });
}

function friendly(e: unknown, ext: string): Error {
  if (ext === 'blend') {
    return new UserError(tr('Bu .blend dosyası okunamadı. Yeni Blender sürümlerinin dosyaları her zaman çözülemiyor; Blender’dan GLB ya da FBX olarak dışa aktarırsan açılır.'));
  }
  if (e instanceof UserError) return e;
  const msg = e instanceof Error ? e.message : String(e);
  console.warn(msg);
  if (/version not supported/i.test(msg)) return new UserError(tr('FBX sürümü çok eski ({ad}).', { ad: msg.match(/\d{4}/)?.[0] ?? '?' }));
  if (/Invalid array length|allocation failed|out of memory/i.test(msg)) return new UserError(tr('Model belleğe sığmadı.'));
  return new UserError(tr('Dosya bozuk ya da .{ad} biçiminin desteklenmeyen bir türü.', { ad: ext }));
}

// ---------------------------------------------------------------------------

const ASSIMP_FALLBACK = new Set(['fbx', 'obj', 'dae', '3ds', 'stl', 'ply', 'lwo', '3mf', 'amf', 'md2']);

type Parser = (c: Ctx, draco: DRACOLoader) => Promise<Parsed> | Parsed;

const parseGltf: Parser = async (c, draco) => {
  c.textures.flipY = false;
  return gltfResult(await gltfLoader(c, draco).parseAsync(c.buffer, c.base));
};

function gltfLoader(c: Ctx, draco: DRACOLoader) {
  return new GLTFLoader(c.manager).setDRACOLoader(draco).setKTX2Loader(c.textures.ktx2).setMeshoptDecoder(MeshoptDecoder);
}

interface GltfJson {
  extensionsUsed?: string[];
  materials?: { emissiveTexture?: object; pbrMetallicRoughness?: { baseColorTexture?: object; metallicRoughnessTexture?: object } }[];
}

function gltfResult(gltf: Awaited<ReturnType<GLTFLoader['parseAsync']>>): Parsed {
  const asset = gltf.asset as { generator?: string; version?: string; copyright?: string };
  const json = (gltf.parser as { json?: GltfJson }).json;
  // Yükleyici bulunamayan texture'ı sessizce atlar ama çarpanını (ör. beyaz ışıma) bırakır.
  for (const [object, ref] of gltf.parser.associations as Map<object, { materials?: number }>) {
    const m = object as StdMaterial;
    const def = m.isMeshStandardMaterial && ref?.materials !== undefined ? json?.materials?.[ref.materials] : undefined;
    if (def?.emissiveTexture && !m.emissiveMap) neutralize(m, 'emissiveMap');
    if (def?.pbrMetallicRoughness?.baseColorTexture && !m.map) neutralize(m, 'map');
    if (def?.pbrMetallicRoughness?.metallicRoughnessTexture && !m.metalnessMap) {
      neutralize(m, 'metalnessMap');
      neutralize(m, 'roughnessMap');
    }
  }
  const meta: [string, string][] = [];
  if (asset.version) meta.push([tr('glTF sürümü'), asset.version]);
  if (asset.generator) meta.push([tr('Oluşturan'), asset.generator]);
  if (asset.copyright) meta.push([tr('Telif'), asset.copyright]);
  if (json?.extensionsUsed?.length) meta.push([tr('Uzantılar'), json.extensionsUsed.join(', ')]);
  return { object: gltf.scene, clips: gltf.animations, unit: 1, meta };
}

const parseUsd: Parser = (c) =>
  new Promise((ok, fail) => {
    const group = new USDLoader(c.manager).parse(c.ext === 'usda' ? c.text() : c.buffer, c.base, () => {}, fail);
    ok({ object: group, clips: group.animations, unit: 1 }); // Okuyucu metersPerUnit ölçeğini uygular.
  });

const parsers: Record<string, Parser> = {
  glb: parseGltf,
  gltf: parseGltf,
  vrm: parseGltf,

  dae: (c) => {
    const text = c.text();
    const result = new ColladaLoader(c.manager).parse(text, c.base);
    if (!result?.scene) throw new UserError(tr('Collada dosyası çözümlenemedi.'));
    const tool = text.match(/<authoring_tool>([^<]*)</)?.[1];
    // Yükleyici ölçek ve yukarı ekseni düzeltmesini kendisi uygular; sonuç metredir.
    return { object: result.scene, clips: result.scene.animations, unit: 1, meta: tool ? [[tr('Oluşturan'), tool]] : [] };
  },

  '3ds': (c) => ({ object: new TDSLoader(c.manager).parse(c.buffer, c.base) }),
  '3mf': (c) => {
    const units: Record<string, number> = { micron: 1e-6, millimeter: 1e-3, centimeter: 1e-2, inch: 0.0254, foot: 0.3048, meter: 1 };
    const object = new ThreeMFLoader(c.manager).parse(c.buffer);
    const unit = object.userData.unit as string | undefined;
    return { object, unit: (unit && units[unit]) || 0.001 };
  },
  amf: (c) => ({ object: new AMFLoader().parse(c.buffer) }),
  usdz: parseUsd,
  usd: parseUsd,
  usda: parseUsd,
  usdc: parseUsd,
  wrl: (c) => ({ object: new VRMLLoader(c.manager).parse(c.text(), c.base) }),

  lwo: (c) => {
    const group = new THREE.Group();
    group.add(...new LWOLoader(c.manager).parse(c.buffer, c.base, c.name.replace(/\.[^.]+$/, '')).meshes);
    return { object: group };
  },

  '3dm': async (c) => {
    const loader = new Rhino3dmLoader(c.manager).setLibraryPath(appUrl('libs/'));
    try {
      return { object: await loader.parseAsync(c.buffer) };
    } finally {
      loader.dispose();
    }
  },

  kmz: (c) => ({ object: new KMZLoader(c.manager).parse(c.buffer).scene }),
  vtk: (c) => ({ object: meshFrom(new VTKLoader().parse(c.buffer as never, c.base), c.name) }),
  vtp: (c) => ({ object: meshFrom(new VTKLoader().parse(c.buffer as never, c.base), c.name) }),
  pcd: (c) => ({ object: pointsFrom(new PCDLoader().parse(c.buffer).geometry, c.name), zUp: false }),
  xyz: (c) => ({ object: pointsFrom(new XYZLoader().parse(c.text(), undefined as never) as never, c.name) }),

  vox: (c) => {
    const result = new VOXLoader().parse(c.buffer) as unknown as { scene?: THREE.Object3D } | undefined;
    if (!result?.scene) throw new UserError(tr('VOX dosyası çözümlenemedi.'));
    return { object: result.scene };
  },

  md2: (c) => {
    const geometry = new MD2Loader().parse(c.buffer) as THREE.BufferGeometry & { animations: THREE.AnimationClip[] };
    return { object: meshFrom(geometry, c.name), clips: geometry.animations };
  },

  gcode: (c) => ({ object: new GCodeLoader().parse(c.text()) }),

  bvh: (c) => {
    const { skeleton, clip } = new BVHLoader().parse(c.text());
    const group = new THREE.Group();
    group.add(skeleton.bones[0]);
    clip.name ||= 'Hareket';
    return { object: group, clips: [clip] };
  },

  drc: async (c, draco) => {
    const g = await new Promise<THREE.BufferGeometry>((ok, fail) => draco.parse(c.buffer.slice(0), ok, fail));
    return { object: meshFrom(g, c.name) };
  },

  pdb: (c) => {
    const { geometryAtoms, geometryBonds } = new PDBLoader().parse(c.text());
    const group = new THREE.Group();
    const pos = geometryAtoms.attributes.position;
    const col = geometryAtoms.attributes.color;
    const atoms = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.4, 4), defaultMaterial('Atomlar', { color: 0xffffff }), pos.count);
    const m = new THREE.Matrix4();
    const color = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      atoms.setMatrixAt(i, m.makeTranslation(pos.getX(i), pos.getY(i), pos.getZ(i)));
      atoms.setColorAt(i, color.fromBufferAttribute(col, i));
    }
    atoms.name = 'Atomlar';
    const bonds = new THREE.LineSegments(geometryBonds, new THREE.LineBasicMaterial({ name: tr('Bağlar'), color: 0x9a9da4 }));
    bonds.name = tr('Bağlar');
    group.add(atoms, bonds);
    return { object: group };
  },
};

// --- Worker üzerinden dönüştürme ---------------------------------------------

/** FBX, OBJ, STL ve PLY: okuma, çözümleme ve köşe birleştirme worker'da; burada yalnızca nesneler kurulur. */
function viaWorker(c: Ctx, scan: Promise<{ sidecars: string[] }>): Promise<Parsed> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./parse.worker.ts', import.meta.url), { type: 'module', name: lang });
    const stop = () => {
      worker.terminate(); // Okuyucunun yüzlerce MB'lık ara belleği anında geri verilir.
      c.signal?.removeEventListener('abort', abort);
    };
    const abort = () => {
      stop();
      reject(new Error('iptal'));
    };
    if (c.signal?.aborted) return abort();
    c.signal?.addEventListener('abort', abort);
    worker.onerror = (e) => {
      stop();
      reject(new Error(e.message || tr('Okuyucu çöktü.')));
    };
    worker.onmessage = (e: MessageEvent<ParseMessage>) => {
      const m = e.data;
      if (m.type === 'read') {
        c.bytes = m.bytes;
        return c.onPhase('parse');
      }
      stop();
      if (m.type === 'error') {
        return reject(m.code === 'missing' ? new FileError(MISSING) : m.code === 'empty' ? new FileError(EMPTY) : new Error(m.message));
      }
      // Gömülü texture'lar worker'dan ham veri olarak gelir; adresleri ancak burada kalıcıdır.
      void scan.then(() => {
        const urls = m.blobs.map((b) => URL.createObjectURL(b));
        m.missing.forEach((x) => c.textures.missing.add(x));
        const { object, clips } = unpackScene(m.scene, (request) => {
          const embedded = /^embedded:(\d+)$/.exec(request);
          return c.textures.load(embedded ? urls[+embedded[1]] : request);
        });
        void c.textures.settled().then(() => urls.forEach((u) => URL.revokeObjectURL(u)));
        resolve({ object, clips, unit: m.unit, meta: m.meta, links: m.links });
      }, reject);
    };
    worker.postMessage({ url: c.url, base: c.base, name: c.name, ext: c.ext, web: webBase() } satisfies ParseRequest);
    void scan.then((n) => worker.postMessage({ sidecars: n.sidecars }));
  });
}

function convert<T>(c: Ctx, engine: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(appUrl('workers/convert.js'));
    const done = (fn: () => void) => {
      worker.terminate(); // wasm belleği geri verilsin.
      c.signal?.removeEventListener('abort', abort);
      fn();
    };
    const abort = () => done(() => reject(new Error('iptal')));
    if (c.signal?.aborted) return abort();
    c.signal?.addEventListener('abort', abort);
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.read) c.bytes = m.read;
      else done(() => (m.ok ? resolve(m) : reject(m.code === 'missing' ? new FileError(MISSING) : m.code === 'empty' ? new FileError(EMPTY) : new UserError(tr('Dosya bu okuyucuyla çözümlenemedi.')))));
    };
    worker.onerror = (e) => done(() => reject(new Error(e.message || tr('Dönüştürücü çöktü.'))));
    worker.postMessage({ engine, name: c.name, url: c.url, baseUrl: c.base });
  });
}

async function viaAssimp(c: Ctx, draco: DRACOLoader): Promise<Parsed> {
  const { glb } = await convert<{ glb: ArrayBuffer }>(c, 'assimp');
  c.textures.flipY = false;
  const { object, clips } = gltfResult(await gltfLoader(c, draco).parseAsync(glb, c.base));
  // Bu biçimlerde yüzey yönü güvenilir değildir; ters yüzler kaybolmasın.
  object.traverse((o) => {
    const m = (o as THREE.Mesh).material;
    if (m) for (const x of Array.isArray(m) ? m : [m]) x.side = THREE.DoubleSide;
  });
  return { object, clips };
}

interface OcctNode {
  name: string;
  meshes: number[];
  children: OcctNode[];
}
interface OcctMesh {
  name: string;
  color?: [number, number, number];
  brep_faces: { first: number; last: number; color: [number, number, number] | null }[];
  attributes: { position: { array: Float32Array }; normal?: { array: Float32Array } };
  index: { array: Uint32Array };
}

async function viaOcct(c: Ctx): Promise<Parsed> {
  const { root, meshes } = await convert<{ root: OcctNode; meshes: OcctMesh[] }>(c, 'occt');
  const palette = new Map<string, THREE.MeshStandardMaterial>();
  const materialFor = (rgb?: [number, number, number] | null) => {
    const key = rgb?.join() ?? 'default';
    let m = palette.get(key);
    if (!m) {
      m = defaultMaterial(rgb ? tr('Renk {no}', { no: palette.size + 1 }) : tr('Varsayılan'));
      if (rgb) m.color.setRGB(...rgb, THREE.SRGBColorSpace);
      palette.set(key, m);
    }
    return m;
  };
  const build = (i: number) => {
    const src = meshes[i];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(src.attributes.position.array, 3));
    g.setIndex(new THREE.BufferAttribute(src.index.array, 1));
    if (src.attributes.normal) g.setAttribute('normal', new THREE.BufferAttribute(src.attributes.normal.array, 3));
    else g.computeVertexNormals();
    const base = materialFor(src.color);
    const list = [base];
    if (src.brep_faces.some((f) => f.color)) {
      // Yüzey bazında renk: art arda aynı renkli yüzeyler tek grupta toplanır.
      for (const f of src.brep_faces) {
        const m = f.color ? materialFor(f.color) : base;
        if (!list.includes(m)) list.push(m);
        const idx = list.indexOf(m);
        const last = g.groups[g.groups.length - 1];
        const count = (f.last - f.first + 1) * 3;
        if (last?.materialIndex === idx) last.count += count;
        else g.addGroup(f.first * 3, count, idx);
      }
    }
    const mesh = new THREE.Mesh(g, g.groups.length ? list : base);
    mesh.name = src.name;
    return mesh;
  };
  const walk = (n: OcctNode): THREE.Object3D => {
    const o = new THREE.Group();
    o.name = n.name;
    o.add(...n.meshes.map(build), ...n.children.map(walk));
    return o;
  };
  return { object: walk(root) };
}

interface IfcElement {
  name: string;
  type: string;
  parts: { vertices: Float32Array; indices: Uint32Array; color: [number, number, number, number]; matrix: number[] }[];
}

async function viaIfc(c: Ctx): Promise<Parsed> {
  const { elements } = await convert<{ elements: IfcElement[] }>(c, 'ifc');
  const palette = new Map<string, THREE.MeshStandardMaterial>();
  const root = new THREE.Group();
  root.name = c.name.replace(/\.[^.]+$/, '');
  for (const e of elements) {
    const meshes = e.parts.map((p) => {
      const key = p.color.join();
      let m = palette.get(key);
      if (!m) {
        m = defaultMaterial(tr('Renk {no}', { no: palette.size + 1 }));
        m.color.setRGB(p.color[0], p.color[1], p.color[2], THREE.SRGBColorSpace);
        m.opacity = p.color[3];
        m.transparent = p.color[3] < 1;
        m.depthWrite = !m.transparent;
        palette.set(key, m);
      }
      const g = new THREE.BufferGeometry();
      const data = new THREE.InterleavedBuffer(p.vertices, 6);
      g.setAttribute('position', new THREE.InterleavedBufferAttribute(data, 3, 0));
      g.setAttribute('normal', new THREE.InterleavedBufferAttribute(data, 3, 3));
      g.setIndex(new THREE.BufferAttribute(p.indices, 1));
      const mesh = new THREE.Mesh(g, m);
      mesh.applyMatrix4(new THREE.Matrix4().fromArray(p.matrix));
      mesh.name = e.name;
      return mesh;
    });
    if (meshes.length === 1) root.add(meshes[0]);
    else {
      const group = new THREE.Group();
      group.name = e.name;
      group.add(...meshes);
      root.add(group);
    }
  }
  return { object: root, meta: [[tr('Yapı elemanı'), String(elements.length)]] };
}
