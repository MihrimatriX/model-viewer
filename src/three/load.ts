import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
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
import FORMATS from '../../shared/formats.json';
import { assetUrl, createManager, TextureContext } from './textures.ts';
import { neutralize, prepareMaterials, type MaterialEntry, type StdMaterial } from './materials.ts';
import { parseFbxLinks } from './fbxLinks.ts';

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
export const formats = FORMATS as FormatInfo[];
export const formatOf = (ext: string) => formats.find((f) => f.ext === ext);

export interface LoadedModel {
  root: THREE.Group;
  content: THREE.Object3D;
  clips: THREE.AnimationClip[];
  materials: MaterialEntry[];
  textures: TextureContext;
  bytes: number;
  /** Bir birimin metre karşılığı; bilinmiyorsa null. */
  unit: number | null;
  zUp: boolean;
  meta: [string, string][];
  notes: string[];
}

/** Metni kullanıcıya olduğu gibi gösterilebilen hata. */
export class UserError extends Error {}

interface Parsed {
  object: THREE.Object3D;
  clips?: THREE.AnimationClip[];
  unit?: number;
  meta?: [string, string][];
  zUp?: boolean;
}

interface Ctx {
  buffer: ArrayBuffer;
  text: () => string;
  base: string;
  name: string;
  ext: string;
  manager: THREE.LoadingManager;
  textures: TextureContext;
  sidecars: string[];
}

export type Phase = 'read' | 'parse' | 'textures';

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

export async function loadModel(path: string, renderer: THREE.WebGLRenderer, onPhase?: (p: Phase) => void): Promise<LoadedModel> {
  const name = path.split(/[\\/]/).pop()!;
  const ext = name.split('.').pop()!.toLowerCase();
  const format = formatOf(ext);
  if (!format) throw new UserError(`.${ext} biçimi desteklenmiyor`);

  onPhase?.('read');
  const [res, nearby] = await Promise.all([fetch(assetUrl(path)), window.api.scanTextures(path)]);
  if (!res.ok) throw new UserError('Dosya bulunamadı. Taşınmış ya da silinmiş olabilir.');
  const buffer = await res.arrayBuffer();
  if (!buffer.byteLength) throw new UserError('Dosya boş.');

  onPhase?.('parse');
  await nextPaint(); // Çözümleme ana iş parçacığını tutmadan önce yükleniyor ekranı çizilsin.

  const { ktx2, draco } = sharedLoaders(renderer);
  const textures = new TextureContext(renderer, ktx2);
  textures.images = nearby.images;
  const manager = createManager(textures);
  let text: string | undefined;
  const ctx: Ctx = {
    buffer,
    text: () => (text ??= decodeText(buffer)),
    base: assetUrl(path).replace(/[^/]*$/, ''),
    name,
    ext,
    manager,
    textures,
    sidecars: nearby.sidecars,
  };

  let parsed: Parsed;
  const notes: string[] = [];
  try {
    if (format.engine === 'assimp') parsed = await viaAssimp(ctx, draco);
    else if (format.engine === 'occt') parsed = await viaOcct(ctx);
    else if (format.engine === 'ifc') parsed = await viaIfc(ctx);
    else parsed = await parsers[ext](ctx, draco);
    if (!hasContent(parsed)) throw new UserError('Dosyada görüntülenebilir geometri yok.');
  } catch (first) {
    if (format.engine !== 'three' || !ASSIMP_FALLBACK.has(ext)) throw friendly(first, ext);
    // Eski FBX sürümleri gibi durumlarda ikinci bir okuyucu denenir.
    try {
      textures.missing.clear();
      parsed = await viaAssimp(ctx, draco);
      if (!hasContent(parsed)) throw first;
      notes.push('Dosya yedek okuyucuyla (assimp) açıldı; bazı malzeme ayrıntıları eksik olabilir.');
    } catch {
      throw friendly(first, ext);
    }
  }

  onPhase?.('textures');
  const content = parsed.object;
  const root = new THREE.Group();
  root.add(content);
  const zUp = parsed.zUp ?? format.up === 'z';

  hideFileLights(content);
  const materials = await prepareMaterials(content, textures, {
    modelName: name,
    soleModel: nearby.modelsInFolder <= 1,
    isGltf: ext === 'glb' || ext === 'gltf' || ext === 'vrm',
    fbxLinks: ext === 'fbx' ? parseFbxLinks(buffer) : null,
    notes,
  });

  return {
    root,
    content,
    clips: parsed.clips ?? [],
    materials,
    textures,
    bytes: buffer.byteLength,
    unit: parsed.unit ?? format.unit ?? null,
    zUp,
    meta: parsed.meta ?? [],
    notes,
  };
}

function decodeText(buffer: ArrayBuffer) {
  const b = new Uint8Array(buffer);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(buffer);
  const utf8 = new TextDecoder('utf-8').decode(buffer);
  // Eski araçlar Türkçe adları Windows-1254 ile yazar.
  return utf8.slice(0, 200_000).includes('�') ? new TextDecoder('windows-1254').decode(buffer) : utf8;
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
    return new UserError('Bu .blend dosyası okunamadı. Yeni Blender sürümlerinin dosyaları her zaman çözülemiyor; Blender’dan GLB ya da FBX olarak dışa aktarırsan açılır.');
  }
  if (e instanceof UserError) return e;
  const msg = e instanceof Error ? e.message : String(e);
  console.warn(msg);
  if (/version not supported/i.test(msg)) return new UserError(`FBX sürümü çok eski (${msg.match(/\d{4}/)?.[0] ?? '?'}).`);
  if (/Invalid array length|allocation failed|out of memory/i.test(msg)) return new UserError('Model belleğe sığmadı.');
  return new UserError(`Dosya bozuk ya da .${ext} biçiminin desteklenmeyen bir türü.`);
}

// ---------------------------------------------------------------------------

const ASSIMP_FALLBACK = new Set(['fbx', 'obj', 'dae', '3ds', 'stl', 'ply', 'lwo', '3mf', 'amf', 'md2']);

function defaultMaterial(name: string, extra: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({ name, color: 0xb9bcc2, roughness: 0.65, metalness: 0, side: THREE.DoubleSide, ...extra });
}

function meshFrom(geometry: THREE.BufferGeometry, name: string): THREE.Object3D {
  const stem = name.replace(/\.[^.]+$/, '');
  const colored = !!geometry.attributes.color;
  if (!geometry.attributes.normal) geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, defaultMaterial(stem, colored ? { vertexColors: true, color: 0xffffff } : {}));
  mesh.name = stem;
  return mesh;
}

function pointsFrom(geometry: THREE.BufferGeometry, name: string): THREE.Object3D {
  geometry.computeBoundingSphere();
  const r = geometry.boundingSphere?.radius || 1;
  const material = new THREE.PointsMaterial({
    name: 'Noktalar',
    size: r / 220,
    vertexColors: !!geometry.attributes.color,
    color: geometry.attributes.color ? 0xffffff : 0xc9ccd2,
  });
  const p = new THREE.Points(geometry, material);
  p.name = name;
  return p;
}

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
  if (asset.version) meta.push(['glTF sürümü', asset.version]);
  if (asset.generator) meta.push(['Oluşturan', asset.generator]);
  if (asset.copyright) meta.push(['Telif', asset.copyright]);
  if (json?.extensionsUsed?.length) meta.push(['Uzantılar', json.extensionsUsed.join(', ')]);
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

  fbx: (c) => {
    const object = new FBXLoader(c.manager).parse(c.buffer, c.base);
    const cm = Number(object.userData.unitScaleFactor) || 1;
    return { object, clips: object.animations, unit: cm / 100, meta: fbxMeta(c.buffer) };
  },

  obj: async (c) => {
    const loader = new OBJLoader(c.manager);
    const text = c.text();
    const refs = [...text.matchAll(/^mtllib\s+(.+?)\s*$/gm)].map((m) => m[1]);
    const stem = c.name.replace(/\.[^.]+$/, '').toLowerCase();
    const lower = (p: string) => p.split(/[\\/]/).pop()!.toLowerCase();
    const mtls = c.sidecars.filter((p) => p.toLowerCase().endsWith('.mtl'));
    const mtl = mtls.find((p) => refs.some((r) => lower(r) === lower(p))) ?? mtls.find((p) => lower(p) === `${stem}.mtl`);
    if (mtl) {
      const body = decodeText(await (await fetch(assetUrl(mtl))).arrayBuffer());
      const materials = new MTLLoader(c.manager).parse(body, assetUrl(mtl).replace(/[^/]*$/, ''));
      materials.preload();
      loader.setMaterials(materials);
    } else if (refs.length) {
      c.textures.missing.add(refs[0]);
    }
    return { object: loader.parse(text) };
  },

  stl: (c) => ({ object: meshFrom(new STLLoader().parse(c.buffer), c.name) }),

  ply: (c) => {
    const g = new PLYLoader().parse(c.buffer);
    return { object: g.index || /element\s+face\s+[1-9]/.test(headerText(c.buffer)) ? meshFrom(g, c.name) : pointsFrom(g, c.name) };
  },

  dae: (c) => {
    const text = c.text();
    const result = new ColladaLoader(c.manager).parse(text, c.base);
    if (!result?.scene) throw new UserError('Collada dosyası çözümlenemedi.');
    const tool = text.match(/<authoring_tool>([^<]*)</)?.[1];
    // Yükleyici ölçek ve yukarı ekseni düzeltmesini kendisi uygular; sonuç metredir.
    return { object: result.scene, clips: result.scene.animations, unit: 1, meta: tool ? [['Oluşturan', tool]] : [] };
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
    const loader = new Rhino3dmLoader(c.manager).setLibraryPath('/libs/');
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
    if (!result?.scene) throw new UserError('VOX dosyası çözümlenemedi.');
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
    const bonds = new THREE.LineSegments(geometryBonds, new THREE.LineBasicMaterial({ name: 'Bağlar', color: 0x9a9da4 }));
    bonds.name = 'Bağlar';
    group.add(atoms, bonds);
    return { object: group };
  },
};

function headerText(buffer: ArrayBuffer) {
  return new TextDecoder('latin1').decode(new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 4096)));
}

/** FBX başlığından sürüm ve dışa aktaran program. */
function fbxMeta(buffer: ArrayBuffer): [string, string][] {
  const meta: [string, string][] = [];
  const head = new TextDecoder('latin1').decode(new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 16384)));
  const binary = head.startsWith('Kaydara FBX Binary');
  const version = binary ? new DataView(buffer).getUint32(23, true) : Number(head.match(/FBXVersion:\s*(\d+)/)?.[1]);
  if (version) meta.push(['FBX sürümü', `${(version / 1000).toFixed(1)} ${binary ? '(ikili)' : '(metin)'}`]);
  let creator: string | undefined;
  if (binary) {
    // "Creator" düğümünün değeri: 'S' + uint32 uzunluk + metin.
    const at = head.indexOf('CreatorS');
    if (at > 0) {
      const len = new DataView(buffer).getUint32(at + 8, true);
      if (len < 200) creator = head.slice(at + 12, at + 12 + len);
    }
  } else creator = head.match(/Creator:\s*"([^"]+)"/)?.[1];
  if (creator?.trim()) meta.push(['Oluşturan', creator.trim()]);
  return meta;
}

// --- Worker üzerinden dönüştürme ---------------------------------------------

function convert<T>(message: Record<string, unknown>): Promise<T> {
  return new Promise((resolve, reject) => {
    const worker = new Worker('/workers/convert.js');
    const done = (fn: () => void) => {
      worker.terminate(); // wasm belleği geri verilsin.
      fn();
    };
    worker.onmessage = (e) => done(() => (e.data.ok ? resolve(e.data) : reject(new UserError('Dosya bu okuyucuyla çözümlenemedi.'))));
    worker.onerror = (e) => done(() => reject(new Error(e.message || 'Dönüştürücü çöktü.')));
    worker.postMessage(message);
  });
}

async function viaAssimp(c: Ctx, draco: DRACOLoader): Promise<Parsed> {
  const { glb } = await convert<{ glb: ArrayBuffer }>({ engine: 'assimp', name: c.name, buffer: c.buffer, baseUrl: c.base });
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
  attributes: { position: { array: number[] }; normal?: { array: number[] } };
  index: { array: number[] };
}

async function viaOcct(c: Ctx): Promise<Parsed> {
  const { root, meshes } = await convert<{ root: OcctNode; meshes: OcctMesh[] }>({ engine: 'occt', name: c.name, buffer: c.buffer });
  const palette = new Map<string, THREE.MeshStandardMaterial>();
  const materialFor = (rgb?: [number, number, number] | null) => {
    const key = rgb?.join() ?? 'default';
    let m = palette.get(key);
    if (!m) {
      m = defaultMaterial(rgb ? `Renk ${palette.size + 1}` : 'Varsayılan');
      if (rgb) m.color.setRGB(...rgb, THREE.SRGBColorSpace);
      palette.set(key, m);
    }
    return m;
  };
  const build = (i: number) => {
    const src = meshes[i];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(src.attributes.position.array, 3));
    g.setIndex(src.index.array);
    if (src.attributes.normal) g.setAttribute('normal', new THREE.Float32BufferAttribute(src.attributes.normal.array, 3));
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
  const { elements } = await convert<{ elements: IfcElement[] }>({ engine: 'ifc', name: c.name, buffer: c.buffer });
  const palette = new Map<string, THREE.MeshStandardMaterial>();
  const root = new THREE.Group();
  root.name = c.name.replace(/\.[^.]+$/, '');
  for (const e of elements) {
    const meshes = e.parts.map((p) => {
      const key = p.color.join();
      let m = palette.get(key);
      if (!m) {
        m = defaultMaterial(`Renk ${palette.size + 1}`);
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
  return { object: root, meta: [['Yapı elemanı', String(elements.length)]] };
}
