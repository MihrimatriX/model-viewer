import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import * as THREE from 'three';
import { encodePng, hasAlpha, joinWebp, webpChunks } from '../src/three/encode.ts';
import { makePortable, orient } from '../src/three/portable.ts';
import { packScene, unpackScene } from '../src/three/transfer.ts';
import type { TextureInfo } from '../src/three/textures.ts';

const texture = (patch: Partial<THREE.Texture> = {}) => {
  const t = new THREE.Texture({ width: 64, height: 32 } as never);
  Object.assign(t, patch);
  return t;
};
const plane = () => new THREE.PlaneGeometry(1, 1);
const portable = (content: THREE.Object3D, extra: { clips?: THREE.AnimationClip[]; info?: Map<THREE.Texture, TextureInfo>; unit?: number } = {}) =>
  makePortable({ content, clips: extra.clips ?? [], name: 'model', turn: new THREE.Quaternion(), unit: extra.unit ?? 1, info: extra.info ?? new Map() });

/** Verilen UV'nin görüntüde düştüğü satır ve sütun (0–1, sol üstten). */
function pixel(uv: THREE.Vector2, offset: THREE.Vector2, repeat: THREE.Vector2, rotation: number, flipY: boolean) {
  const t = new THREE.Texture();
  t.offset.copy(offset);
  t.repeat.copy(repeat);
  t.rotation = rotation;
  t.updateMatrix();
  const p = uv.clone().applyMatrix3(t.matrix);
  if (flipY) p.y = 1 - p.y;
  return [p.x - Math.floor(p.x), p.y - Math.floor(p.y)];
}

test('UV dönüşümü glTF yönüne çevrilince her nokta görüntünün aynı pikseline düşer', () => {
  for (const flipY of [true, false]) {
    for (const flipV of [true, false]) {
      for (const [ox, oy, sx, sy, r] of [[0, 0, 1, 1, 0], [0, 1, 1, -1, 0], [0.2, 0.3, 4, 3, 0], [0.1, 0.7, 2, 2, 0.6], [0, 0, -1, 1, 0]]) {
        const t = texture({ flipY, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, rotation: r });
        t.offset.set(ox, oy);
        t.repeat.set(sx, sy);
        const o = orient(t, flipV);
        for (const [u, v] of [[0.13, 0.27], [0.81, 0.64]]) {
          const before = pixel(new THREE.Vector2(u, v), t.offset, t.repeat, r, flipY);
          const after = pixel(new THREE.Vector2(u, flipV ? 1 - v : v), o.offset, o.repeat, o.rotation, false);
          before.forEach((x, i) => assert.ok(Math.min(Math.abs(x - after[i]), 1 - Math.abs(x - after[i])) < 1e-4, `${flipY} ${flipV} ${[ox, oy, sx, sy, r]}: ${before} ≠ ${after}`));
        }
      }
    }
  }
});

test('Sıradan FBX texture\'ı ve döşeme, dosyada dönüşümsüz kalır', () => {
  const t = texture({ flipY: true, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping });
  t.repeat.set(4, 4);
  const o = orient(t, true);
  assert.deepEqual([...o.offset.toArray(), ...o.repeat.toArray(), o.rotation].map((x) => x + 0), [0, 0, 4, 4, 0]);
});

test('Görünen parçalar aktarılır; gizli, yardımcı ve köşesiz olanlar aktarılmaz', () => {
  const root = new THREE.Group();
  const seen = new THREE.Mesh(plane(), new THREE.MeshStandardMaterial());
  const hidden = new THREE.Mesh(plane(), new THREE.MeshStandardMaterial());
  hidden.visible = false;
  const helper = new THREE.Mesh(plane(), new THREE.MeshBasicMaterial());
  helper.userData.helper = true;
  // Gri görünüm açıkken ekrandaki değil, özgün malzeme yazılır.
  seen.userData.originalMaterial = new THREE.MeshStandardMaterial({ name: 'boya', color: 0xff0000 });
  seen.userData.path = 'asset://local/C:/gizli/klasor.fbx';
  seen.add(helper);
  root.add(seen, hidden);
  const p = portable(root, { unit: 0.01 });
  const meshes: THREE.Mesh[] = [];
  p.root.traverse((o) => (o as THREE.Mesh).isMesh && meshes.push(o as THREE.Mesh));
  assert.equal(meshes.length, 1);
  assert.equal((meshes[0].material as THREE.Material).name, 'boya');
  assert.deepEqual([...p.lost], ['hidden']);
  assert.equal(p.root.scale.x, 0.01);
  assert.ok(!JSON.stringify(packScene(p.root, p.clips, { display: false }).scene).includes('gizli'));
});

test('Pürüzlülük ve metallik tek görselde birleşir, değişmeyen görsel aynen taşınır', () => {
  const [color, rough, metal] = [texture({ colorSpace: THREE.SRGBColorSpace }), texture(), texture()];
  const info = new Map(([[color, 'renk'], [rough, 'r'], [metal, 'm']] as const).map(([t, n]) => [t, { name: `${n}.jpg`, path: `C:\\t\\${n}.jpg`, origin: 'file', format: 'JPEG', bytes: 1 } as TextureInfo]));
  const m = new THREE.MeshStandardMaterial({ map: color, roughnessMap: rough, metalnessMap: metal, metalness: 1 });
  const p = portable(new THREE.Mesh(plane(), m), { info });
  const out = (p.root.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
  assert.equal(out.roughnessMap, out.metalnessMap);
  assert.equal(p.pictures.length, 2);
  const [joined, plain] = [p.pictures.find((x) => x.layers.length === 2)!, p.pictures.find((x) => x.layers.length === 1)!];
  assert.equal(joined.original, null);
  assert.equal(plain.original?.mime, 'image/jpeg');
  assert.equal(plain.name, 'renk');
  assert.equal(p.flipV, true);
  assert.equal(m.map, color, 'canlı malzeme değişmemeli');
});

test('Normal haritasının yönü: OpenGL aynen kalır, DirectX yeşil kanalı çevrilir', () => {
  const make = (y: number, flipY: boolean) => {
    const m = new THREE.MeshStandardMaterial({ normalMap: texture({ flipY }) });
    m.normalScale.set(1, y);
    return portable(new THREE.Mesh(plane(), m)).pictures[0].compose;
  };
  assert.match(make(1, true), /r0\)/);
  assert.match(make(-1, true), /1\.0 - r0\.g/);
  assert.match(make(-1, false), /r0\)/); // Tangentsiz glTF'in yükleyiciden çıktığı hali.
  assert.match(make(1, false), /1\.0 - r0\.g/);
});

test('Kemikler, adsız düğümler ve animasyon paketten aynı bağlarla çıkar', () => {
  const root = new THREE.Group();
  const bone = new THREE.Bone();
  const g = plane();
  const n = g.attributes.position.count;
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(n * 4), 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Float32Array.from({ length: n * 4 }, (_, i) => +(i % 4 === 0)), 4));
  const mesh = new THREE.SkinnedMesh(g, new THREE.MeshStandardMaterial());
  root.add(bone, mesh);
  mesh.bind(new THREE.Skeleton([bone]));
  const clips = [new THREE.AnimationClip('a', 1, [new THREE.VectorKeyframeTrack(`${bone.uuid}.position`, [0, 1], [0, 0, 0, 1, 2, 3]), new THREE.VectorKeyframeTrack('.scale', [0, 1], [1, 1, 1, 2, 2, 2])])];
  const p = portable(root, { clips });
  const out = unpackScene(structuredClone(packScene(p.root, p.clips, { display: false }).scene), () => new THREE.Texture());
  const action = new THREE.AnimationMixer(out.object).clipAction(out.clips[0]).play();
  action.getMixer().setTime(0.5);
  let skinned!: THREE.SkinnedMesh;
  out.object.traverse((o) => (o as THREE.SkinnedMesh).isSkinnedMesh && (skinned = o as THREE.SkinnedMesh));
  assert.deepEqual(skinned.skeleton.bones[0].position.toArray(), [0.5, 1, 1.5]);
  assert.equal(out.object.children[0].scale.x, 1.5);
  assert.equal(out.object.scale.x, 1);
});

test('Saydam pikselin rengi PNG\'de korunur', async () => {
  const px = Uint8Array.from({ length: 5 * 3 * 4 }, (_, i) => (i * 37) & 255);
  px[3] = 0;
  const png = Buffer.from(await encodePng(px, 5, 3));
  assert.equal(png.readUInt32BE(16), 5);
  assert.equal(png.readUInt32BE(20), 3);
  const size = png.readUInt32BE(33);
  assert.equal(png.readUInt32BE(41 + size), zlib.crc32(png.subarray(37, 41 + size)));
  const raw = zlib.inflateSync(png.subarray(41, 41 + size));
  const out = new Uint8Array(px.length);
  for (let y = 0; y < 3; y++) {
    const filter = raw[y * 21];
    for (let i = 0; i < 20; i++) {
      const near = filter === 1 ? (i > 3 ? out[y * 20 + i - 4] : 0) : y ? out[(y - 1) * 20 + i] : 0;
      out[y * 20 + i] = raw[y * 21 + 1 + i] + near;
    }
  }
  assert.deepEqual(out, px);
  assert.equal(hasAlpha(px), true);
});

test('WebP: renk ve saydamlık parçaları tek dosyada birleşir', () => {
  const riff = (chunks: [string, number[]][]) => {
    const body = chunks.flatMap(([n, d]) => [...Buffer.from(n), d.length, 0, 0, 0, ...d, ...(d.length & 1 ? [0] : [])]);
    return Uint8Array.from([...Buffer.from('RIFF'), body.length + 4, 0, 0, 0, ...Buffer.from('WEBP'), ...body]);
  };
  const out = joinWebp(riff([['VP8 ', [1, 2, 3]]]), riff([['VP8X', Array(10).fill(0)], ['ALPH', [9]], ['VP8 ', [7, 7]]]), 300, 70000);
  const parts = webpChunks(out);
  assert.deepEqual([...parts.keys()], ['VP8X', 'ALPH', 'VP8 ']);
  assert.deepEqual([...parts.get('VP8 ')!], [1, 2, 3]);
  const head = parts.get('VP8X')!;
  assert.equal(head[4] + (head[5] << 8) + (head[6] << 16), 299);
  assert.equal(head[7] + (head[8] << 8) + (head[9] << 16), 69999);
  assert.equal(new DataView(out.buffer).getUint32(4, true), out.length - 8);
});
