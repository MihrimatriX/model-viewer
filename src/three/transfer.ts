// Worker'da kurulan sahneyi ana iş parçacığına kopyasız taşır: geometri dizileri devredilir (transfer),
// nesne ağacı, malzemeler ve animasyonlar küçük tanımlar olarak gönderilir.
// Dışa aktarma aynı paketi ters yönde kullanır.
import * as THREE from 'three';
import { buildBlocks } from './blocks.ts';

type Value =
  | { k: 'v'; v: unknown }
  | { k: 'color'; v: number[] }
  | { k: 'vec2'; v: number[] }
  | { k: 'tex'; v: number };

interface PackedAttribute {
  array: THREE.TypedArray;
  size: number;
  normalized: boolean;
  name: string;
}
interface PackedGeometry {
  name: string;
  attributes: Record<string, PackedAttribute>;
  morphs: Record<string, PackedAttribute[]>;
  morphsRelative: boolean;
  index: PackedAttribute | null;
  groups: { start: number; count: number; materialIndex?: number }[];
  box: number[] | null;
  sphere: number[] | null;
  blocks: Float32Array | null;
  userData: Record<string, unknown>;
}
interface PackedMaterial {
  type: string;
  props: Record<string, Value>;
}
export interface PackedTexture {
  request: string | null;
  props: Record<string, unknown>;
  repeat: number[];
  offset: number[];
  id?: number;
}
interface PackedNode {
  type: string;
  /** Adsız nesnelerin animasyonları uuid ile bağlanır. */
  uuid: string;
  name: string;
  position: number[];
  quaternion: number[];
  scale: number[];
  order: THREE.EulerOrder;
  visible: boolean;
  userData: Record<string, unknown>;
  children: PackedNode[];
  geometry?: number;
  material?: number | number[];
  skeleton?: number;
  bindMatrix?: number[];
  influences?: number[];
  dictionary?: Record<string, number>;
  bone?: number;
}
interface PackedClip {
  name: string;
  duration: number;
  tracks: { type: string; name: string; times: Float32Array; values: Float32Array; discrete: boolean }[];
}
export interface PackedScene {
  root: PackedNode;
  geometries: PackedGeometry[];
  materials: PackedMaterial[];
  textures: PackedTexture[];
  skeletons: { bones: number[]; inverses: number[][] }[];
  clips: PackedClip[];
}

const MATERIALS: Record<string, new () => THREE.Material> = {
  MeshPhongMaterial: THREE.MeshPhongMaterial,
  MeshLambertMaterial: THREE.MeshLambertMaterial,
  MeshStandardMaterial: THREE.MeshStandardMaterial,
  MeshPhysicalMaterial: THREE.MeshPhysicalMaterial,
  MeshBasicMaterial: THREE.MeshBasicMaterial,
  LineBasicMaterial: THREE.LineBasicMaterial,
  PointsMaterial: THREE.PointsMaterial,
};
/** Erişimci oldukları için nesnenin kendi anahtarları arasında görünmeyen malzeme alanları. */
const HIDDEN_PROPS = ['alphaTest', 'anisotropy', 'clearcoat', 'iridescence', 'dispersion', 'sheen', 'transmission'];
const TEXTURE_PROPS = ['name', 'wrapS', 'wrapT', 'magFilter', 'minFilter', 'colorSpace', 'channel', 'rotation'] as const;

class Table<T, P> {
  readonly list: P[] = [];
  readonly ids = new Map<T, number>();
  private readonly make: (x: T) => P;
  constructor(make: (x: T) => P) {
    this.make = make;
  }
  id(x: T): number {
    let i = this.ids.get(x);
    if (i === undefined) {
      i = this.list.length;
      this.ids.set(x, i);
      this.list.push(undefined as P); // Sıra, iç içe kayıtlarda da korunsun.
      this.list[i] = this.make(x);
    }
    return i;
  }
}

/**
 * Sahneyi gönderilebilir hale getirir. Dönen `transfer` listesi postMessage'a verilir.
 * `display: false` yalnızca görüntülemede işe yarayan verileri (sınırlar, seçim blokları) hesaplamaz.
 */
export function packScene(root: THREE.Object3D, clips: THREE.AnimationClip[], { display = true } = {}): { scene: PackedScene; transfer: ArrayBuffer[] } {
  const transfer = new Set<ArrayBuffer>();
  const own = <T extends THREE.TypedArray>(a: T): T => {
    transfer.add(a.buffer as ArrayBuffer);
    return a;
  };
  const attribute = (a: THREE.BufferAttribute): PackedAttribute => ({ array: own(a.array), size: a.itemSize, normalized: a.normalized, name: a.name });

  const textures = new Table<THREE.Texture, PackedTexture>((t) => ({
    request: (t.userData.request as string | undefined) ?? null,
    props: Object.fromEntries(TEXTURE_PROPS.map((k) => [k, t[k]])),
    repeat: t.repeat.toArray(),
    offset: t.offset.toArray(),
    id: (t as THREE.Texture & { ID?: number }).ID,
  }));
  const materials = new Table<THREE.Material, PackedMaterial>((m) => {
    const fresh = new MATERIALS[m.type]() as unknown as Record<string, unknown>;
    const props: Record<string, Value> = {};
    for (const key of Object.keys(fresh)) {
      if (key === 'uuid' || key === 'type' || key === 'version' || key === 'userData' || key.startsWith('_')) continue;
      const v = (m as unknown as Record<string, unknown>)[key];
      if (v instanceof THREE.Texture) props[key] = { k: 'tex', v: textures.id(v) };
      else if (v instanceof THREE.Color) props[key] = { k: 'color', v: [v.r, v.g, v.b] };
      else if (v instanceof THREE.Vector2) props[key] = { k: 'vec2', v: [v.x, v.y] };
      else if (v === null || typeof v !== 'object') {
        if (typeof v !== 'function' && v !== fresh[key]) props[key] = { k: 'v', v };
      }
    }
    for (const key of HIDDEN_PROPS) {
      const v = (m as unknown as Record<string, unknown>)[key];
      if (v) props[key] = { k: 'v', v };
    }
    return { type: m.type, props };
  });
  const geometries = new Table<THREE.BufferGeometry, PackedGeometry>((g) => {
    if (display && !g.boundingBox) g.computeBoundingBox();
    if (display && !g.boundingSphere) g.computeBoundingSphere();
    const blocks = display ? buildBlocks(g) : null;
    return {
      name: g.name,
      attributes: Object.fromEntries(Object.entries(g.attributes).map(([k, a]) => [k, attribute(a as THREE.BufferAttribute)])),
      morphs: Object.fromEntries(Object.entries(g.morphAttributes).map(([k, list]) => [k, (list as THREE.BufferAttribute[]).map(attribute)])),
      morphsRelative: g.morphTargetsRelative,
      index: g.index ? attribute(g.index) : null,
      groups: g.groups,
      box: g.boundingBox ? [...g.boundingBox.min.toArray(), ...g.boundingBox.max.toArray()] : null,
      sphere: g.boundingSphere ? [...g.boundingSphere.center.toArray(), g.boundingSphere.radius] : null,
      blocks: blocks && own(blocks),
      userData: plain(g.userData),
    };
  });

  const bones = new Map<THREE.Object3D, number>();
  root.traverse((o) => {
    if ((o as THREE.Bone).isBone) bones.set(o, bones.size);
  });
  const skeletons = new Table<THREE.Skeleton, PackedScene['skeletons'][number]>((s) => ({
    bones: s.bones.map((b) => bones.get(b) ?? -1),
    inverses: s.boneInverses.map((m) => m.toArray()),
  }));

  const node = (o: THREE.Object3D): PackedNode => {
    const mesh = o as THREE.Mesh;
    const skinned = o as THREE.SkinnedMesh;
    const n: PackedNode = {
      type: kindOf(o),
      uuid: o.uuid,
      name: o.name,
      position: o.position.toArray(),
      quaternion: o.quaternion.toArray() as number[],
      scale: o.scale.toArray(),
      order: o.rotation.order,
      visible: o.visible,
      userData: plain(o.userData),
      children: o.children.map(node),
    };
    if (mesh.geometry) {
      n.geometry = geometries.id(mesh.geometry);
      n.material = Array.isArray(mesh.material) ? mesh.material.map((m) => materials.id(m)) : mesh.material ? materials.id(mesh.material) : undefined;
      if (mesh.morphTargetInfluences?.length) {
        n.influences = [...mesh.morphTargetInfluences];
        n.dictionary = { ...mesh.morphTargetDictionary };
      }
    }
    if (skinned.isSkinnedMesh && skinned.skeleton) {
      n.skeleton = skeletons.id(skinned.skeleton);
      n.bindMatrix = skinned.bindMatrix.toArray();
    }
    if (bones.has(o)) n.bone = bones.get(o);
    return n;
  };

  const scene: PackedScene = {
    root: node(root),
    geometries: geometries.list,
    materials: materials.list,
    textures: textures.list,
    skeletons: skeletons.list,
    clips: clips.map((c) => ({
      name: c.name,
      duration: c.duration,
      tracks: c.tracks.map((t) => ({
        type: t.ValueTypeName,
        name: t.name,
        times: own(t.times as Float32Array),
        values: own(t.values as Float32Array),
        discrete: t.getInterpolation() === THREE.InterpolateDiscrete,
      })),
    })),
  };
  return { scene, transfer: [...transfer] };
}

function kindOf(o: THREE.Object3D): string {
  const x = o as THREE.Object3D & Record<string, unknown>;
  for (const k of ['SkinnedMesh', 'Mesh', 'LineSegments', 'LineLoop', 'Line', 'Points', 'Bone', 'Light', 'Camera', 'Group']) if (x[`is${k}`]) return k;
  return 'Object3D';
}

/** Yalnızca kopyalanabilir alanlar: yükleyiciler userData içine nesne koyabilir. */
function plain(data: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(data).filter(([, v]) => v === null || ['string', 'number', 'boolean'].includes(typeof v)));
}

/** packScene çıktısından three.js nesnelerini kurar. Texture istekleri `load` üzerinden ana iş parçacığında çözülür. */
export function unpackScene(p: PackedScene, load: (request: string) => THREE.Texture): { object: THREE.Object3D; clips: THREE.AnimationClip[] } {
  const textures = p.textures.map((t) => {
    const tex = t.request === null ? new THREE.Texture() : load(t.request);
    Object.assign(tex, t.props);
    tex.repeat.fromArray(t.repeat);
    tex.offset.fromArray(t.offset);
    if (t.id !== undefined) (tex as THREE.Texture & { ID?: number }).ID = t.id;
    return tex;
  });
  const materials = p.materials.map(({ type, props }) => {
    const m = new MATERIALS[type]() as THREE.Material & Record<string, unknown>;
    for (const [key, x] of Object.entries(props)) {
      if (x.k === 'tex') m[key as 'name'] = textures[x.v] as never;
      else if (x.k === 'color') (m[key] as THREE.Color).setRGB(x.v[0], x.v[1], x.v[2]);
      else if (x.k === 'vec2') (m[key] as THREE.Vector2).fromArray(x.v);
      else m[key as 'name'] = x.v as never;
    }
    return m as THREE.Material;
  });
  const attribute = (a: PackedAttribute) => {
    const out = new THREE.BufferAttribute(a.array, a.size, a.normalized);
    out.name = a.name;
    return out;
  };
  const geometries = p.geometries.map((src) => {
    const g = new THREE.BufferGeometry();
    g.name = src.name;
    for (const [k, a] of Object.entries(src.attributes)) g.setAttribute(k, attribute(a));
    if (src.index) g.setIndex(attribute(src.index));
    for (const [k, list] of Object.entries(src.morphs)) g.morphAttributes[k as 'position'] = list.map(attribute);
    g.morphTargetsRelative = src.morphsRelative;
    for (const r of src.groups) g.addGroup(r.start, r.count, r.materialIndex);
    if (src.box) g.boundingBox = new THREE.Box3(new THREE.Vector3().fromArray(src.box), new THREE.Vector3().fromArray(src.box, 3));
    if (src.sphere) g.boundingSphere = new THREE.Sphere(new THREE.Vector3().fromArray(src.sphere), src.sphere[3]);
    g.userData = src.userData;
    if (src.blocks) g.userData.blocks = src.blocks;
    return g;
  });

  const bones: THREE.Bone[] = [];
  const skinned: [THREE.SkinnedMesh, PackedNode][] = [];
  const build = (n: PackedNode): THREE.Object3D => {
    const geometry = geometries[n.geometry!];
    const material = (Array.isArray(n.material) ? n.material.map((i) => materials[i]) : materials[n.material!]) as THREE.Material;
    let o: THREE.Object3D;
    switch (n.type) {
      case 'SkinnedMesh': {
        const s = new THREE.SkinnedMesh(geometry, material);
        skinned.push([s, n]);
        o = s;
        break;
      }
      case 'Mesh': o = new THREE.Mesh(geometry, material); break;
      case 'LineSegments': o = new THREE.LineSegments(geometry, material); break;
      case 'LineLoop': o = new THREE.LineLoop(geometry, material); break;
      case 'Line': o = new THREE.Line(geometry, material); break;
      case 'Points': o = new THREE.Points(geometry, material); break;
      case 'Bone': bones[n.bone!] = o = new THREE.Bone(); break;
      case 'Light': o = new THREE.PointLight(); break; // Dosya ışıkları kapalıdır; yalnızca sayılır.
      case 'Camera': o = new THREE.PerspectiveCamera(); break;
      case 'Group': o = new THREE.Group(); break;
      default: o = new THREE.Object3D();
    }
    o.name = n.name;
    (o as { uuid: string }).uuid = n.uuid;
    o.rotation.order = n.order;
    o.position.fromArray(n.position);
    o.quaternion.fromArray(n.quaternion);
    o.scale.fromArray(n.scale);
    o.visible = n.visible;
    o.userData = n.userData;
    if (n.influences) {
      (o as THREE.Mesh).morphTargetInfluences = n.influences;
      (o as THREE.Mesh).morphTargetDictionary = n.dictionary;
    }
    for (const c of n.children) o.add(build(c));
    return o;
  };
  const object = build(p.root);
  object.updateMatrixWorld(true);
  const skeletons = p.skeletons.map(
    (s) => new THREE.Skeleton(s.bones.map((i) => bones[i] ?? new THREE.Bone()), s.inverses.map((m) => new THREE.Matrix4().fromArray(m))),
  );
  for (const [mesh, n] of skinned) if (n.skeleton !== undefined) mesh.bind(skeletons[n.skeleton], new THREE.Matrix4().fromArray(n.bindMatrix!));

  const clips = p.clips.map(
    (c) =>
      new THREE.AnimationClip(
        c.name,
        c.duration,
        c.tracks.map((t) => {
          const Track = ({ quaternion: THREE.QuaternionKeyframeTrack, number: THREE.NumberKeyframeTrack } as Record<string, typeof THREE.NumberKeyframeTrack>)[t.type] ?? THREE.VectorKeyframeTrack;
          const track = new Track(t.name, [0], [0, 0, 0, 1].slice(0, t.values.length / t.times.length));
          track.times = t.times;
          track.values = t.values;
          if (t.discrete) track.setInterpolation(THREE.InterpolateDiscrete);
          return track;
        }),
      ),
  );
  return { object, clips };
}
