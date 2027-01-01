import * as THREE from 'three';
import { tr } from '../i18n.ts';
import { matchTextures, parseTextureName, type Kind, type Slot } from './textureMatch.ts';
import type { FbxLink } from './fbxLinks.ts';
import { assetUrl } from './assets.ts';
import { repack, type TextureContext, type TextureOrigin } from './textures.ts';

export type StdMaterial = THREE.MeshStandardMaterial;

export interface MaterialEntry {
  id: string;
  name: string;
  material: THREE.Material;
  meshes: THREE.Mesh[];
}

export const SLOTS: { slot: Slot; label: string }[] = [
  { slot: 'map', label: tr('Renk') },
  { slot: 'normalMap', label: 'Normal' },
  { slot: 'roughnessMap', label: 'Roughness' },
  { slot: 'metalnessMap', label: 'Metallic' },
  { slot: 'aoMap', label: 'AO' },
  { slot: 'emissiveMap', label: 'Emissive' },
  { slot: 'alphaMap', label: tr('Opaklık') },
  { slot: 'bumpMap', label: 'Bump' },
];

export interface PrepareOptions {
  modelName: string;
  soleModel: boolean;
  isGltf: boolean;
  /** FBX dosyasındaki 3ds Max / Maya PBR bağlantıları; FBX değilse null. */
  fbxLinks: FbxLink[] | null;
  notes: string[];
}

export const isMesh = (o: THREE.Object3D): o is THREE.Mesh => (o as THREE.Mesh).isMesh === true;
export const isHelper = (o: THREE.Object3D) => o.userData.helper === true;

export function meshesOf(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  root.traverse((o) => {
    if (isMesh(o) && !isHelper(o)) out.push(o);
  });
  return out;
}

export const listOf = (m: THREE.Material | THREE.Material[]) => (Array.isArray(m) ? m : [m]);

/** Malzemeleri ortak PBR düzenine getirir, eksik texture'ları klasörden tamamlar. */
export async function prepareMaterials(root: THREE.Object3D, ctx: TextureContext, opts: PrepareOptions): Promise<MaterialEntry[]> {
  const converted = new Map<THREE.Material, THREE.Material>();
  const entries = new Map<THREE.Material, MaterialEntry>();
  let noNormals = 0;

  for (const mesh of meshesOf(root)) {
    const g = mesh.geometry;
    if (!g.attributes.normal && g.attributes.position) {
      g.computeVertexNormals();
      g.userData.computedNormals = true;
    }
    if (g.userData.computedNormals) noNormals++;
    mesh.castShadow = mesh.receiveShadow = true;
    if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) mesh.frustumCulled = false;

    const convert = (m: THREE.Material | undefined) => {
      const src = m ?? new THREE.MeshStandardMaterial({ color: 0xb9bcc2 });
      let out = converted.get(src);
      if (!out) {
        out = toStandard(src, opts);
        out.polygonOffset = true; // Tel kafes çizgileri yüzeyin üstünde kalsın.
        out.polygonOffsetFactor = 1;
        out.polygonOffsetUnits = 1;
        converted.set(src, out);
      }
      let e = entries.get(out);
      if (!e) {
        e = { id: out.uuid, name: cleanName(out.name), material: out, meshes: [] };
        entries.set(out, e);
      }
      if (!e.meshes.includes(mesh)) e.meshes.push(mesh);
      return out;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(convert) : convert(mesh.material);
  }
  if (noNormals) opts.notes.push(tr('{n} mesh normal içermiyordu; görüntüleme için hesaplandı.', { n: noNormals }));

  const list = [...entries.values()];
  list.forEach((e, i) => (e.name ||= tr('Malzeme {no}', { no: i + 1 })));
  for (const e of list) {
    // Tangent taşımayan glTF'te normal haritasının y işareti OpenGL düzeninde de eksidir.
    e.material.userData.normalBase = !ctx.flipY && !e.meshes.some((m) => m.geometry.attributes.tangent) ? -1 : 1;
  }

  await ctx.settled();
  dropFailed(list);
  applyFbxLinks(list, ctx, opts.fbxLinks ?? []);
  autoAssign(list, ctx, opts);
  return list;
}

const cleanName = (n: string) => (n === '__DEFAULT' || n === 'default' ? '' : n);

function toStandard(src: THREE.Material, opts: PrepareOptions): THREE.Material {
  const m = src as THREE.MeshPhongMaterial & { isMeshStandardMaterial?: boolean; isMeshBasicMaterial?: boolean; isMeshToonMaterial?: boolean };
  if (m.isMeshStandardMaterial) return m;
  if (opts.isGltf && m.isMeshBasicMaterial) return m; // KHR_materials_unlit: bilerek ışıksız.
  if (!m.color) return src;

  const shininess = Number.isFinite(m.shininess) ? Math.min(1, m.shininess / 100) : 0;
  const out = new THREE.MeshStandardMaterial({
    name: m.name,
    color: m.color,
    map: m.map ?? null,
    normalMap: m.normalMap ?? null,
    bumpMap: m.bumpMap ?? null,
    bumpScale: m.bumpScale ?? 1,
    aoMap: m.aoMap ?? null,
    emissive: m.emissive ?? 0x000000,
    emissiveMap: m.emissiveMap ?? null,
    emissiveIntensity: m.emissiveIntensity ?? 1,
    alphaMap: m.alphaMap ?? null,
    alphaTest: m.alphaTest,
    opacity: m.opacity,
    transparent: m.transparent,
    vertexColors: m.vertexColors,
    flatShading: m.flatShading ?? false,
    side: THREE.DoubleSide,
    roughness: 0.85 - 0.45 * shininess,
    metalness: 0,
  });
  if (m.normalScale) out.normalScale.copy(m.normalScale);
  // 3ds Max ışımayı π katıyla yazar; yüzey tamamen patlamasın.
  const glow = Math.max(out.emissive.r, out.emissive.g, out.emissive.b);
  if (glow > 1) out.emissive.multiplyScalar(1 / glow);
  if (opts.fbxLinks && out.opacity < 0.01 && !out.alphaMap) {
    // Bazı dışa aktarıcılar opaklığı ters yazar; model tümüyle görünmez kalmasın.
    out.opacity = 1;
    out.transparent = false;
    opts.notes.push(tr('“{ad}” malzemesi sıfır opaklıkla kaydedilmiş; görünür yapıldı.', { ad: m.name }));
  }
  if (out.map) out.map.colorSpace = THREE.SRGBColorSpace;
  if (out.emissiveMap) out.emissiveMap.colorSpace = THREE.SRGBColorSpace;
  // Phong'da texture varken renk çoğu zaman siyah/gri kalır; texture'ı karartmasın.
  if (out.map && Math.max(out.color.r, out.color.g, out.color.b) < 0.05) out.color.set(0xffffff);
  return out;
}

/** Bulunamayan texture'lar siyah yüzey bırakmasın. */
function dropFailed(list: MaterialEntry[]) {
  for (const { material } of list) {
    for (const [key, value] of Object.entries(material)) {
      if (value instanceof THREE.Texture && value.userData.failed) {
        (material as unknown as Record<string, unknown>)[key] = null;
        material.needsUpdate = true;
        neutralize(material as StdMaterial, key as Slot);
      }
    }
  }
}

/** Haritası bulunamayan kanal etkisiz kalsın: eksik ışıma haritası yüzeyi beyaza boyamasın. */
export function neutralize(m: StdMaterial, slot: Slot) {
  if (slot === 'emissiveMap') m.emissive?.set(0);
  // Saf beyaz yüzeyde biçim okunmaz; texture'ı kayıp modeller nötr griyle gösterilir.
  if (slot === 'map' && m.color && Math.min(m.color.r, m.color.g, m.color.b) > 0.9) m.color.set(0xb9bcc2);
  if (slot === 'metalnessMap') m.metalness = 0;
  if (slot === 'roughnessMap') m.roughness = 0.7;
}

function applyFbxLinks(list: MaterialEntry[], ctx: TextureContext, links: FbxLink[]) {
  for (const link of links) {
    const tex = [...ctx.info.keys()].find((t) => (t as THREE.Texture & { ID?: number }).ID === link.texture);
    if (!tex) {
      for (const { material } of list) {
        const m = material as StdMaterial;
        if (m.isMeshStandardMaterial && m.name === link.material && !m[link.kind as Slot]) neutralize(m, link.kind as Slot);
      }
      continue;
    }
    const info = ctx.info.get(tex)!;
    for (const { material } of list) {
      const m = material as StdMaterial;
      if (!m.isMeshStandardMaterial || m.name !== link.material || m[link.kind as Slot]) continue;
      tex.colorSpace = link.kind === 'map' || link.kind === 'emissiveMap' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tex.needsUpdate = true;
      applyTexture(m, link.kind, tex, info.path ?? info.name, ctx);
    }
  }
}

function autoAssign(list: MaterialEntry[], ctx: TextureContext, opts: PrepareOptions) {
  if (!ctx.images.length) return;
  const eligible = list.filter((e) => (e.material as StdMaterial).isMeshStandardMaterial && e.meshes.some((m) => m.geometry.attributes.uv));
  // glTF kendi malzemesini eksiksiz taşır; yalnızca hiç texture'ı yoksa tahmin yürütülür.
  const targets = opts.isGltf ? eligible.filter((e) => !texturesOf(e.material).length && ctx.missing.size > 0) : eligible;
  if (!targets.length) return;

  const result = matchTextures(
    targets.map((e) => ({
      name: e.name,
      meshNames: e.meshes.slice(0, 8).map((m) => m.name),
      existing: existingPaths(e.material as StdMaterial, ctx),
    })),
    ctx.images,
    { modelName: opts.modelName, soleModel: opts.soleModel },
  );
  targets.forEach((e, i) => {
    for (const [kind, file] of Object.entries(result[i]) as [Kind, string][]) assignTexture(e.material as StdMaterial, kind, file, ctx, 'auto');
  });
}

function existingPaths(m: StdMaterial, ctx: TextureContext) {
  const out: Partial<Record<Slot, string>> = {};
  for (const { slot } of SLOTS) {
    const t = m[slot];
    if (t) out[slot] = ctx.info.get(t)?.path ?? ctx.info.get(t)?.name ?? t.name ?? tr('gömülü');
  }
  return out;
}

export function texturesOf(m: THREE.Material): THREE.Texture[] {
  return [...new Set(Object.values(m).filter((v): v is THREE.Texture => v instanceof THREE.Texture))];
}

/** Diskteki bir görseli malzemenin ilgili kanalına (gerekirse paketini açarak) bağlar. */
export function assignTexture(m: StdMaterial, kind: Kind, file: string, ctx: TextureContext, origin: TextureOrigin): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const tex = ctx.load(
      assetUrl(file),
      () => {
        if (origin === 'auto' && m.userData.disposed) return resolve();
        applyTexture(m, kind, tex, file, ctx);
        resolve();
        ctx.onChange?.();
      },
      reject,
      origin,
    );
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = kind === 'map' || kind === 'emissiveMap' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  }).catch((e) => {
    if (origin === 'manual') throw e;
  });
}

function applyTexture(m: StdMaterial, kind: Kind, tex: THREE.Texture, file: string, ctx: TextureContext) {
  switch (kind) {
    case 'map':
      m.map = tex;
      m.color.set(0xffffff);
      break;
    case 'normalMap':
      m.normalMap = tex;
      m.bumpMap = null;
      m.normalScale.set(1, (parseTextureName(file).directX ? -1 : 1) * (m.userData.normalBase ?? 1));
      break;
    case 'emissiveMap':
      m.emissiveMap = tex;
      m.emissive.set(0xffffff);
      break;
    case 'roughnessMap':
      m.roughnessMap = tex;
      m.roughness = 1;
      break;
    case 'metalnessMap':
      m.metalnessMap = tex;
      m.metalness = 1;
      break;
    case 'alphaMap':
      m.alphaMap = tex;
      m.alphaTest = 0.5;
      break;
    case 'aoMap':
    case 'bumpMap':
      m[kind] = tex;
      break;
    case 'gloss':
      m.roughnessMap = repack(ctx, tex, kind);
      m.roughness = 1;
      break;
    case 'orm':
    case 'rma':
    case 'maskMap':
    case 'metallicSmoothness': {
      const t = kind === 'orm' ? tex : repack(ctx, tex, kind);
      m.roughnessMap = t;
      m.metalnessMap = t;
      m.roughness = 1;
      m.metalness = 1;
      if (kind !== 'metallicSmoothness' && !m.aoMap) m.aoMap = t;
      break;
    }
  }
  m.needsUpdate = true;
}

export function clearSlot(m: StdMaterial, slot: Slot) {
  m[slot] = null;
  neutralize(m, slot);
  m.needsUpdate = true;
}

export const isDirectX = (m: StdMaterial) => m.normalScale.y * (m.userData.normalBase ?? 1) < 0;

export type AlphaMode = 'opaque' | 'cutout' | 'blend';

export function alphaMode(m: THREE.Material): AlphaMode {
  return m.alphaTest > 0 ? 'cutout' : m.transparent ? 'blend' : 'opaque';
}

export function setAlphaMode(m: THREE.Material, mode: AlphaMode) {
  m.transparent = mode === 'blend';
  m.alphaTest = mode === 'cutout' ? 0.5 : 0;
  m.depthWrite = mode !== 'blend';
  m.needsUpdate = true;
}

