import * as THREE from 'three';
import { tr } from '../i18n.ts';
import type { LoadedModel } from './load.ts';
import { isHelper, isMesh, texturesOf } from './materials.ts';

export interface Stats {
  triangles: number;
  vertices: number;
  points: number;
  lines: number;
  meshes: number;
  nodes: number;
  drawCalls: number;
  materials: number;
  textures: number;
  textureBytes: number;
  maxTexture: number;
  bones: number;
  skinned: number;
  morphs: number;
  clips: number;
  uvChannels: number;
  meshesWithoutUv: number;
  vertexColors: boolean;
  size: THREE.Vector3;
  lights: number;
  cameras: number;
}

export function trianglesOf(mesh: THREE.Mesh): number {
  const g = mesh.geometry;
  const n = (g.index ? g.index.count : (g.attributes.position?.count ?? 0)) / 3;
  return Math.floor(n) * ((mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : 1);
}

/** Geometrinin bellekte tuttuğu bayt. Paylaşılan geometri ağaçta bir kez sayılır. */
export function geometryBytes(root: THREE.Object3D, deep = true): number {
  const seen = new Set<THREE.BufferGeometry>();
  let n = 0;
  const add = (o: THREE.Object3D) => {
    const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    if (!g || seen.has(g)) return;
    seen.add(g);
    for (const a of [...Object.values(g.attributes), ...(g.morphAttributes.position ?? []), g.index]) n += a?.array?.byteLength ?? 0;
  };
  if (deep) root.traverse(add);
  else add(root);
  return n;
}

export function uvNames(g: THREE.BufferGeometry): string[] {
  return ['uv', 'uv1', 'uv2', 'uv3'].filter((n) => g.attributes[n]);
}

const BYTES_PER_PIXEL: Record<number, number> = {
  [THREE.RGB_S3TC_DXT1_Format]: 0.5,
  [THREE.RGBA_S3TC_DXT1_Format]: 0.5,
  [THREE.RGBA_S3TC_DXT3_Format]: 1,
  [THREE.RGBA_S3TC_DXT5_Format]: 1,
  [THREE.RGBA_BPTC_Format]: 1,
  [THREE.RED_RGTC1_Format]: 0.5,
  [THREE.RED_GREEN_RGTC2_Format]: 1,
};

export function textureMemory(t: THREE.Texture): number {
  const img = t.image as { width?: number; height?: number } | null;
  if (!img?.width || !img.height) return 0;
  const bpp = BYTES_PER_PIXEL[t.format as number] ?? (t.type === THREE.HalfFloatType ? 8 : t.type === THREE.FloatType ? 16 : 4);
  return img.width * img.height * bpp * (4 / 3);
}

export function computeStats(model: LoadedModel, box: THREE.Box3): Stats {
  const s: Stats = {
    triangles: 0, vertices: 0, points: 0, lines: 0, meshes: 0, nodes: 0, drawCalls: 0, materials: model.materials.length,
    textures: 0, textureBytes: 0, maxTexture: 0, bones: 0, skinned: 0, morphs: 0, clips: model.clips.length, uvChannels: 0,
    meshesWithoutUv: 0, vertexColors: false, size: box.getSize(new THREE.Vector3()), lights: 0, cameras: 0,
  };
  const geometries = new Set<THREE.BufferGeometry>();
  model.content.traverse((o) => {
    if (isHelper(o)) return;
    s.nodes++;
    const any = o as THREE.Object3D & { isPoints?: boolean; isLine?: boolean; isBone?: boolean; isLight?: boolean; isCamera?: boolean };
    if (any.isBone) s.bones++;
    if (any.isLight) s.lights++;
    if (any.isCamera) s.cameras++;
    const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    const count = g?.attributes?.position?.count ?? 0;
    if (any.isPoints) s.points += count;
    else if (any.isLine) s.lines += Math.floor((g?.index?.count ?? count) / 2);
    else if (isMesh(o)) {
      s.meshes++;
      s.triangles += trianglesOf(o);
      s.drawCalls += Array.isArray(o.material) ? Math.max(1, o.geometry.groups.length) : 1;
      if ((o as unknown as THREE.SkinnedMesh).isSkinnedMesh) s.skinned++;
      const uvs = uvNames(o.geometry).length;
      s.uvChannels = Math.max(s.uvChannels, uvs);
      if (!uvs) s.meshesWithoutUv++;
      if (o.geometry.attributes.color) s.vertexColors = true;
      s.morphs += o.geometry.morphAttributes.position?.length ?? 0;
      if (!geometries.has(o.geometry)) {
        geometries.add(o.geometry);
        s.vertices += count;
      }
    }
  });
  const textures = new Set(model.materials.flatMap((m) => texturesOf(m.material)));
  s.textures = textures.size;
  for (const t of textures) {
    s.textureBytes += textureMemory(t);
    const img = t.image as { width?: number; height?: number } | null;
    s.maxTexture = Math.max(s.maxTexture, img?.width ?? 0, img?.height ?? 0);
  }
  return s;
}

export interface Check {
  level: 'warn' | 'info';
  title: string;
  detail?: string[];
}

export function runChecks(model: LoadedModel, s: Stats): Check[] {
  const out: Check[] = [];
  const { missing, unreadable } = model.textures;
  if (missing.size) out.push({ level: 'warn', title: tr('{n} texture bulunamadı', { n: missing.size }), detail: [...missing] });
  if (unreadable.size) out.push({ level: 'warn', title: tr('{n} texture okunamadı', { n: unreadable.size }), detail: [...unreadable] });
  if (s.meshesWithoutUv && s.meshes) {
    out.push({ level: 'warn', title: s.meshesWithoutUv === s.meshes ? tr('Modelde UV yok') : tr('{n} mesh UV içermiyor', { n: s.meshesWithoutUv }) });
  }
  const npot: string[] = [];
  const auto = new Set<string>();
  for (const t of new Set(model.materials.flatMap((m) => texturesOf(m.material)))) {
    const img = t.image as { width?: number; height?: number } | null;
    const info = model.textures.info.get(t);
    const pow2 = (n = 0) => (n & (n - 1)) === 0;
    if (img?.width && (!pow2(img.width) || !pow2(img.height))) npot.push(`${info?.name || t.name || tr('Gömülü texture')} (${img.width}×${img.height})`);
    if (info?.origin === 'auto') auto.add(info.name);
  }
  if (npot.length) out.push({ level: 'info', title: tr('{n} texture ikinin kuvveti boyutunda değil', { n: npot.length }), detail: npot });
  if (auto.size) out.push({ level: 'info', title: tr('{n} texture dosya adından eşleştirildi', { n: auto.size }), detail: [...auto] });
  for (const n of model.notes) out.push({ level: 'info', title: n });
  return out;
}
