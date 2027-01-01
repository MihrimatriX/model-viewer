// Ekrandaki modeli glTF'in anlattığı biçime çevirir: yalnızca görünen parçalar, özgün malzemeler ve görsel tarifleri.
// Canlı sahneye dokunmaz; köşe dizileri kopyalanmadan paylaşılır.
import * as THREE from 'three';
import { assetUrl } from './assets.ts';
import { isHelper } from './materials.ts';
import { isFlipped, PORTABLE, type TextureInfo } from './textures.ts';

/** GLB'ye yazılacak bir görsel: dosyadaki hali aynen taşınır ya da ekran kartında yeniden üretilir. */
export interface Picture {
  name: string;
  kind: 'color' | 'normal' | 'data';
  width: number;
  height: number;
  /** Değiştirmeye gerek olmayan görselin kendisi: adres ya da gömülü veri. */
  original: { from: string | Blob; mime: string } | null;
  layers: THREE.Texture[];
  /** Katmanların (r0, r1) GLSL ile birleşimi. */
  compose: string;
  alpha: boolean;
}

export interface Portable {
  root: THREE.Object3D;
  clips: THREE.AnimationClip[];
  pictures: Picture[];
  /** glTF'te v ekseni aşağı bakar; köşelerdeki v değerleri çevrilmeli mi? */
  flipV: boolean;
  /** glTF'in taşıyamadığı, bu yüzden dışarıda kalan özellikler. */
  lost: Set<'bump' | 'hidden'>;
}

interface Source {
  content: THREE.Object3D;
  clips: THREE.AnimationClip[];
  name: string;
  /** Modeli ayağa kaldıran dönüş. */
  turn: THREE.Quaternion;
  /** Bir birimin metre karşılığı. */
  unit: number;
  info: ReadonlyMap<THREE.Texture, TextureInfo>;
}

type Slots = Record<string, THREE.Texture | null>;
const ATTRIBUTES = /^(position|normal|tangent|uv[1-3]?|color|skinIndex|skinWeight)$/;
/** Alfa kanalında da bilgi taşıyan haritalar. */
const WITH_ALPHA = new Set(['sheenRoughnessMap', 'specularIntensityMap']);
const COLORS = new Set(['emissiveMap', 'sheenColorMap', 'specularColorMap']);
/** Birleştirme ya da yön isteyen, ayrıca ele alınanlar. */
const JOINED = new Set(['map', 'normalMap', 'roughnessMap', 'metalnessMap']);
/** glTF'te karşılığı olmayanlar. */
const UNKNOWN = ['alphaMap', 'bumpMap', 'displacementMap', 'lightMap', 'envMap'];

const materialsOf = (o: THREE.Object3D): THREE.Material[] => {
  const m = (o.userData.originalMaterial ?? (o as THREE.Mesh).material) as THREE.Material | THREE.Material[] | undefined;
  return !m ? [] : Array.isArray(m) ? m : [m];
};
const texturesIn = (m: THREE.Material) => Object.entries(m).filter((e): e is [string, THREE.Texture] => e[1] instanceof THREE.Texture);

/**
 * Texture'ın UV dönüşümünü, görüntü dosyadaki yönünde kalacak (v aşağı bakacak) biçimde yeniden yazar.
 * `flipV`: köşelerin v değerleri de 1 − v olacak.
 */
export function orient(tex: THREE.Texture, flipV: boolean): { offset: THREE.Vector2; repeat: THREE.Vector2; rotation: number } {
  tex.updateMatrix();
  const [, , , b, d, , tx, ty] = tex.matrix.elements; // Sütun sıralı: u' = a·u + b·v + tx, v' = c·u + d·v + ty
  const offset = new THREE.Vector2(tx, ty);
  const repeat = tex.repeat.clone();
  let rotation = tex.rotation;
  if (flipV) {
    offset.x += b;
    offset.y += d;
    rotation = -rotation;
    repeat.y = -repeat.y;
  }
  if (isFlipped(tex)) {
    offset.y = 1 - offset.y;
    repeat.y = -repeat.y;
  }
  // Tam tur kaymalar döşenen texture'da hiçbir şeyi değiştirmez; dosyada gereksiz dönüşüm kalmasın.
  const tidy = (v: number, wrap: THREE.Wrapping) => (wrap === THREE.RepeatWrapping || Math.abs(v) < 1e-6 ? +(v - Math.floor(v + 1e-6)).toFixed(6) : v);
  offset.set(tidy(offset.x, tex.wrapS), tidy(offset.y, tex.wrapT));
  return { offset, repeat, rotation };
}

export function makePortable(src: Source): Portable {
  const pictures: Picture[] = [];
  const lost: Portable['lost'] = new Set();
  const bySource = new Map([...src.info].map(([t, i]) => [t.source, i]));
  const infoOf = (t: THREE.Texture) => src.info.get(t) ?? bySource.get(t.source);

  // --- Görseller ---
  let up = 0;
  let down = 0;
  const seen = new Set<THREE.Texture>();
  src.content.traverse((o) => {
    for (const m of materialsOf(o)) for (const [, t] of texturesIn(m)) seen.add(t);
  });
  for (const t of seen) isFlipped(t) !== t.repeat.y < 0 ? up++ : down++;
  const flipV = up > down;

  const pictureIds = new Map<string, number>();
  const textures = new Map<string, THREE.Texture>();
  const idOf = (t: THREE.Texture) => (t.isRenderTargetTexture ? t.uuid : (infoOf(t)?.path ?? t.source.uuid));
  const use = (kind: Picture['kind'], layers: THREE.Texture[], compose = 'r0', alpha = false): THREE.Texture => {
    const key = [kind, compose, alpha, ...layers.map(idOf)].join('|');
    let id = pictureIds.get(key);
    const ref = layers[0];
    const info = infoOf(ref);
    if (id === undefined) {
      const sizes = layers.map((t) => t.image as { width: number; height: number });
      const mime = info && PORTABLE[info.format];
      const from = info?.path ? assetUrl(info.path) : info?.blob;
      id = pictures.push({
        name: info?.name.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, '') || ref.name || `Doku ${pictures.length + 1}`,
        kind, layers, alpha,
        width: Math.max(...sizes.map((s) => s.width)),
        height: Math.max(...sizes.map((s) => s.height)),
        original: mime && from && compose === 'r0' && !ref.isRenderTargetTexture ? { from, mime } : null,
        compose: alpha ? compose : `vec4((${compose}).rgb, 1.0)`,
      }) - 1;
      pictureIds.set(key, id);
    }
    const same = `${id}|${ref.uuid}`;
    let out = textures.get(same);
    if (!out) {
      out = new THREE.Texture();
      out.wrapS = ref.wrapS;
      out.wrapT = ref.wrapT;
      out.channel = ref.channel;
      if (ref.magFilter === THREE.NearestFilter) [out.magFilter, out.minFilter] = [ref.magFilter, ref.minFilter];
      const t = orient(ref, flipV);
      out.offset.copy(t.offset);
      out.repeat.copy(t.repeat);
      out.rotation = t.rotation;
      out.userData.request = String(id);
      textures.set(same, out);
    }
    return out;
  };

  // --- Malzemeler ---
  const materials = new Map<string, THREE.Material>();
  const material = (from: THREE.Material, g: THREE.BufferGeometry, surface: boolean, tint?: THREE.Color): THREE.Material => {
    const { uv, uv1, uv2, uv3, tangent, color } = g.attributes;
    const key = [from.uuid, surface, !!uv, !!uv1, !!uv2, !!uv3, !!tangent, !!color, tint?.getHexString()].join();
    let m = materials.get(key);
    if (!m) {
      m = surface ? baseMaterial(from) : lineMaterial(from);
      m.userData = {};
      m.vertexColors &&= !!color;
      if (surface) bindTextures(m as THREE.MeshStandardMaterial, g);
      if (tint) (m as THREE.MeshStandardMaterial).color.multiply(tint);
      materials.set(key, m);
    }
    return m;
  };
  const bindTextures = (m: THREE.MeshStandardMaterial, g: THREE.BufferGeometry) => {
    const slots = m as unknown as Slots;
    if (m.bumpMap && !m.normalMap) lost.add('bump');
    for (const [key, t] of texturesIn(m)) {
      const size = t.image as { width?: number } | null;
      if (!size?.width || !g.attributes[t.channel ? `uv${t.channel}` : 'uv']) slots[key] = null;
    }
    if (m.emissive && !m.emissive.getHex()) {
      m.emissiveMap = null;
      m.emissiveIntensity = 1;
    }
    const { map, normalMap, roughnessMap: rough, metalnessMap: metal } = m;
    const alpha = m.transparent || m.alphaTest > 0;
    const mask = alpha ? m.alphaMap : null;
    for (const key of UNKNOWN) if (slots[key]) slots[key] = null;

    for (const [key, t] of texturesIn(m)) if (!JOINED.has(key)) slots[key] = use(COLORS.has(key) ? 'color' : /normal/i.test(key) ? 'normal' : 'data', [t], 'r0', WITH_ALPHA.has(key));
    if (mask) m.map = map ? use('color', [map, mask], 'vec4(r0.rgb, r0.a * r1.g)', true) : use('color', [mask], 'vec4(1.0, 1.0, 1.0, r0.g)', true);
    else if (map) m.map = use('color', [map], 'r0', alpha);

    if (normalMap) {
      const tangents = !!g.attributes.tangent;
      const { x, y } = m.normalScale;
      // glTF'te yeşil kanal görüntünün üstüne bakar; three.js'te artan v yönüne.
      const upward = y >= 0 === (tangents || isFlipped(normalMap));
      const red = x < 0 ? '1.0 - r0.r' : 'r0.r';
      const green = upward ? 'r0.g' : '1.0 - r0.g';
      // İki kanallı sıkıştırmada üçüncü bileşen dosyada yoktur, hesaplanır.
      const two = [THREE.RGFormat, THREE.RED_GREEN_RGTC2_Format].includes(normalMap.format as never);
      const blue = two ? '0.5 + 0.5 * sqrt(max(0.0, 1.0 - dot(r0.rg * 2.0 - 1.0, r0.rg * 2.0 - 1.0)))' : 'r0.b';
      const plain = x >= 0 && upward && !two;
      m.normalMap = use('normal', [normalMap], plain ? 'r0' : `vec4(${red}, ${green}, ${blue}, 1.0)`);
      // Dışa aktarıcı işaretlere bakıp kanalları kendisi ters çevirmesin.
      m.normalScale.set(Math.abs(x), tangents ? Math.abs(x) : -Math.abs(x));
    }

    // glTF'te pürüzlülük (G) ve metallik (B) tek görselde durur.
    if (rough || metal) {
      const both = rough && metal;
      let t: THREE.Texture;
      if (rough && (both ? idOf(rough) === idOf(metal) : m.metalness === 0)) t = use('data', [rough]);
      else if (both) t = use('data', [rough, metal], 'vec4(1.0, r0.g, r1.b, 1.0)');
      else t = use('data', [(rough ?? metal)!], rough ? 'vec4(1.0, r0.g, 1.0, 1.0)' : 'vec4(1.0, 1.0, r0.b, 1.0)');
      m.roughnessMap = m.metalnessMap = t;
    }
  };

  // --- Geometri ---
  const attributes = new Map<object, THREE.BufferAttribute>();
  const attribute = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.BufferAttribute => {
    let out = attributes.get(a);
    if (!out) attributes.set(a, (out = plainAttribute(a)));
    return out;
  };
  const geometries = new Map<string, THREE.BufferGeometry>();
  const geometry = (g: THREE.BufferGeometry, colors: boolean) => {
    const key = `${g.uuid}|${colors}`;
    let out = geometries.get(key);
    if (!out) {
      out = new THREE.BufferGeometry();
      out.name = g.name;
      // glTF köşe rengini her zaman uygular; malzeme kullanmıyorsa yazılmaz.
      for (const [k, a] of Object.entries(g.attributes)) if (ATTRIBUTES.test(k) && (k !== 'color' || colors)) out.setAttribute(k, attribute(a));
      for (const k of ['position', 'normal'] as const) if (g.morphAttributes[k]) out.morphAttributes[k] = g.morphAttributes[k].map(attribute);
      out.morphTargetsRelative = g.morphTargetsRelative;
      out.setIndex(g.index);
      for (const r of g.groups) out.addGroup(r.start, r.count, r.materialIndex);
      geometries.set(key, out);
    }
    return out;
  };

  // --- Nesneler ---
  const twins = new Map<THREE.Object3D, THREE.Object3D>();
  const skinned: [THREE.SkinnedMesh, THREE.SkinnedMesh][] = [];
  const copy = (o: THREE.Object3D, shown: boolean): THREE.Object3D => {
    const drawable = (o as THREE.Mesh).isMesh || (o as THREE.Line).isLine || (o as THREE.Points).isPoints;
    if (drawable && shown && !o.visible) lost.add('hidden');
    shown &&= o.visible;
    let out: THREE.Object3D;
    if (drawable && shown && (o as THREE.Mesh).geometry.attributes.position?.count) out = drawn(o as THREE.Mesh);
    else out = (o as THREE.Bone).isBone ? new THREE.Bone() : new THREE.Object3D();
    out.name = o.name;
    (out as { uuid: string }).uuid = o.uuid;
    if (o.matrixAutoUpdate) {
      out.position.copy(o.position);
      out.quaternion.copy(o.quaternion);
      out.scale.copy(o.scale);
    } else o.matrix.decompose(out.position, out.quaternion, out.scale);
    twins.set(o, out);
    for (const c of o.children) if (!isHelper(c)) out.add(copy(c, shown));
    return out;
  };
  const drawn = (o: THREE.Mesh): THREE.Object3D => {
    const surface = o.isMesh === true;
    const list = materialsOf(o);
    const dress = (tint?: THREE.Color) => {
      const all = list.map((m) => material(m, o.geometry, surface, tint));
      return Array.isArray(o.material) ? all : all[0];
    };
    const g = geometry(o.geometry, list.some((m) => m.vertexColors));
    const instanced = o as THREE.InstancedMesh;
    if (instanced.isInstancedMesh) {
      const group = new THREE.Object3D();
      const matrix = new THREE.Matrix4();
      const tint = new THREE.Color();
      for (let i = 0; i < instanced.count; i++) {
        if (instanced.instanceColor) instanced.getColorAt(i, tint);
        const one = new THREE.Mesh(g, dress(instanced.instanceColor ? tint : undefined));
        instanced.getMatrixAt(i, matrix);
        matrix.decompose(one.position, one.quaternion, one.scale);
        group.add(one);
      }
      return group;
    }
    const m = dress() as THREE.Material;
    let out: THREE.Mesh;
    const line = o as unknown as THREE.LineSegments & THREE.LineLoop;
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) {
      out = new THREE.SkinnedMesh(g, m);
      skinned.push([o as THREE.SkinnedMesh, out as THREE.SkinnedMesh]);
    } else if (surface) out = new THREE.Mesh(g, m);
    else if ((o as unknown as THREE.Points).isPoints) out = new THREE.Points(g, m) as never;
    else if (line.isLineSegments) out = new THREE.LineSegments(g, m) as never;
    else if (line.isLineLoop) out = new THREE.LineLoop(g, m) as never;
    else out = new THREE.Line(g, m) as never;
    if (o.morphTargetInfluences?.length) {
      out.morphTargetInfluences = [...o.morphTargetInfluences];
      out.morphTargetDictionary = { ...o.morphTargetDictionary };
    }
    return out;
  };

  const root = new THREE.Group();
  root.name = src.name;
  root.quaternion.copy(src.turn);
  root.scale.setScalar(src.unit);
  root.add(copy(src.content, true));
  const skeletons = new Map<THREE.Skeleton, THREE.Skeleton>();
  for (const [from, to] of skinned) {
    let s = skeletons.get(from.skeleton);
    if (!s) {
      // Ağacın dışında kalan kemik, köke aynı duruşla eklenir.
      const bones = from.skeleton.bones.map((b) => {
        if (!twins.has(b)) {
          const loose = new THREE.Bone();
          loose.name = b.name;
          b.matrixWorld.decompose(loose.position, loose.quaternion, loose.scale);
          twins.set(b, loose);
          root.add(loose);
        }
        return twins.get(b) as THREE.Bone;
      });
      s = new THREE.Skeleton(bones, from.skeleton.boneInverses);
      skeletons.set(from.skeleton, s);
    }
    to.bind(s, from.bindMatrix);
  }

  const clips = src.clips.map((c) => new THREE.AnimationClip(c.name, c.duration, c.tracks.map((t) => linearTrack(t, src.content.uuid))));
  return { root, clips, pictures, flipV, lost };
}

/** Yüzey malzemesinin glTF'e yazılabilen kopyası. */
function baseMaterial(m: THREE.Material): THREE.Material {
  const s = m as THREE.MeshStandardMaterial & { isMeshBasicMaterial?: boolean };
  if (s.isMeshStandardMaterial || s.isMeshBasicMaterial) return s.clone();
  const out = new THREE.MeshStandardMaterial({ name: m.name, side: m.side, transparent: m.transparent, opacity: m.opacity, alphaTest: m.alphaTest, vertexColors: m.vertexColors, roughness: 0.7 });
  if (s.color) out.color.copy(s.color);
  if (s.map) out.map = s.map;
  return out;
}

/** Çizgi ve noktalar ışıktan etkilenmez. */
function lineMaterial(m: THREE.Material): THREE.Material {
  const out = new THREE.MeshBasicMaterial({ name: m.name, transparent: m.transparent, opacity: m.opacity, vertexColors: m.vertexColors });
  const { color } = m as THREE.LineBasicMaterial;
  if (color) out.color.copy(color);
  return out;
}

/** glTF'in tanıdığı sayı türünde, araya başka veri karışmamış dizi. */
function plainAttribute(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.BufferAttribute {
  const known = (x: THREE.TypedArray) => x instanceof Float32Array || x instanceof Uint16Array || x instanceof Int16Array || x instanceof Uint8Array || x instanceof Int8Array;
  const mixed = (a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute;
  const { array } = a as THREE.BufferAttribute;
  if (!mixed && known(array)) return a as THREE.BufferAttribute;
  const data = mixed ? (a as THREE.InterleavedBufferAttribute).data : null;
  const from = data ? data.array : array;
  const stride = data ? data.stride : a.itemSize;
  const start = data ? (a as THREE.InterleavedBufferAttribute).offset : 0;
  const out = known(from) ? new (from.constructor as Float32ArrayConstructor)(a.count * a.itemSize) : new Float32Array(a.count * a.itemSize);
  for (let i = 0, n = 0; i < a.count; i++) for (let j = 0; j < a.itemSize; j++) out[n++] = from[i * stride + start + j];
  return new THREE.BufferAttribute(out, a.itemSize, a.normalized && known(from));
}

/** Eğri geçişli kanallar saniyede 30 örnekle düz geçişe çevrilir. */
function linearTrack(t: THREE.KeyframeTrack, root: string): THREE.KeyframeTrack {
  // Adsız kanallar modelin köküne bağlıdır; dosyada kökün üstüne bir düğüm daha eklenir.
  const name = t.name.startsWith('.') ? root + t.name : t.name;
  type Factory = { isInterpolantFactoryMethodGLTFCubicSpline?: boolean };
  const create = (t as unknown as { createInterpolant: Factory & ((out: Float32Array) => THREE.Interpolant) }).createInterpolant;
  const spline = create.isInterpolantFactoryMethodGLTFCubicSpline === true;
  const Track = t.constructor as new (name: string, times: ArrayLike<number>, values: ArrayLike<number>) => THREE.KeyframeTrack;
  if (!spline && t.getInterpolation() !== THREE.InterpolateSmooth) {
    const out = new Track(name, t.times, t.values);
    if (t.getInterpolation() === THREE.InterpolateDiscrete) out.setInterpolation(THREE.InterpolateDiscrete);
    return out;
  }
  const size = t.getValueSize() / (spline ? 3 : 1);
  const value = new Float32Array(size);
  const curve = create.call(t, value);
  const [start, end] = [t.times[0], t.times[t.times.length - 1]];
  const steps = Math.max(1, Math.ceil((end - start) * 30));
  const times = Float32Array.from({ length: steps + 1 }, (_, i) => start + ((end - start) * i) / steps);
  const values = new Float32Array(times.length * size);
  times.forEach((time, i) => {
    curve.evaluate(time);
    values.set(value, i * size);
  });
  return new Track(name, times, values);
}
