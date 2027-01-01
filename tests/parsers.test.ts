// Hızlı okuyucuların three.js'in kendi okuyucularıyla aynı sonucu verdiğini doğrular.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { deflateSync } from 'node:zlib';
import * as THREE from 'three';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { buildBlocks, pick } from '../src/three/blocks.ts';
import { balance, findCompressed } from '../src/three/inflate.ts';
import { materialLibraries, parseObj } from '../src/three/objFast.ts';
import { packScene, unpackScene } from '../src/three/transfer.ts';
// @ts-expect-error Derleme betiği, tür tanımı yok.
import { exposeFbxInternals, isFbxLoader } from '../scripts/fbx-internals.mjs';

registerHooks({
  load(url, context, next) {
    const r = next(url, context);
    return isFbxLoader(url) ? { ...r, source: exposeFbxInternals(String(r.source)) } : r;
  },
});

/** Her yüzeyin köşelerini (konum, normal, UV) malzeme adıyla, sıradan bağımsız listeler. */
function surface(root: THREE.Object3D): string[] {
  const out: string[] = [];
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const { index, attributes, groups } = mesh.geometry;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const ranges = Array.isArray(mesh.material) ? groups : [{ start: 0, count: index?.count ?? attributes.position.count, materialIndex: 0 }];
    const corner = (i: number) => {
      const v = index ? index.getX(i) : i;
      return ['position', 'normal', 'uv']
        .map((k) => attributes[k])
        .map((a) => (a ? Array.from({ length: a.itemSize }, (_, c) => (a.getComponent(v, c) + 0).toFixed(3).replace('-0.000', '0.000')).join(',') : '-'))
        .join('/');
    };
    for (const g of ranges) {
      for (let i = g.start; i < g.start + g.count; i += 3) {
        const [a, b, c] = [i, i + 1, i + 2].map(corner);
        // Başlangıç köşesi önemsizdir, sarım yönü değil.
        const turn = [[a, b, c], [b, c, a], [c, a, b]].map((t) => t.join(' ')).sort()[0];
        out.push(`${mesh.name}|${materials[g.materialIndex ?? 0].name}|${turn}`);
      }
    }
  });
  return out.sort();
}

const bytes = (s: string) => new TextEncoder().encode(s);

const OBJ = `mtllib araba.mtl
o Kutu
v 0 0 0
v 1 0 0
v 1 1 0
v 0 1 0
v 0.5 0.5 1e0
vt 0 0
vt 1 0
vt 1 1
vt 0 1
vn 0 0 1
vn 0 0 -1
usemtl Boya
f 1/1/1 2/2/1 3/3/1 4/4/1
usemtl Cam
f -5/1/2 -4/2/2 -1/3/2
usemtl Boya
f 2/1/1 3/2/1 5/3/1
o Ikinci
v 5 5 5
v 6 5 5
v 6 6 5
usemtl Cam
f 6/1/1 7/2/1 8/3/1
`;

test('OBJ: dörtgen, eksi dizin ve malzeme grupları three.js ile aynı', () => {
  const fast = parseObj(bytes(OBJ), null);
  assert.deepEqual(surface(fast), surface(new OBJLoader().parse(OBJ)));
  assert.ok((fast.children[0] as THREE.Mesh).geometry.index, 'köşeler birleştirilmeli');
});

test('OBJ: Windows satır sonu, malzemesiz ve normalsiz yüzey', () => {
  const text = '# x\r\nv 0 0 0\r\nv 2 0 0\r\nv 0 2 0\r\nf 1 2 3\r\n';
  const fast = surface(parseObj(bytes(text), null));
  assert.equal(fast.length, 1);
  assert.match(fast[0], /0\.000,0\.000,1\.000/);
});

test('OBJ: malzeme kitaplığı adı boşluklu olabilir', () => {
  assert.deepEqual(materialLibraries(bytes('o a\nmtllib Audi RS Q3.mtl\nv 0 0 0\n')), ['Audi RS Q3.mtl']);
});

const FBX = `; FBX 7.4.0 project file
FBXHeaderExtension:  {
	FBXVersion: 7400
}
Objects:  {
	Geometry: 10, "Geometry::", "Mesh" {
		Vertices: *15 {
			a: 0,0,0,1,0,0,1,1,0,0,1,0,0.5,0.5,1
		}
		PolygonVertexIndex: *10 {
			a: 0,1,2,-4,0,1,-5,1,2,-5
		}
		LayerElementNormal: 0 {
			MappingInformationType: "ByPolygonVertex"
			ReferenceInformationType: "Direct"
			Normals: *30 {
				a: 0,0,-1,0,0,-1,0,0,-1,0,0,-1,0,-1,0,0,-1,0,0,-1,0,1,0,0,1,0,0,1,0,0
			}
		}
		LayerElementUV: 0 {
			MappingInformationType: "ByPolygonVertex"
			ReferenceInformationType: "IndexToDirect"
			UV: *8 {
				a: 0,0,1,0,1,1,0,1
			}
			UVIndex: *10 {
				a: 0,1,2,3,0,1,2,1,2,3
			}
		}
		LayerElementMaterial: 0 {
			MappingInformationType: "ByPolygon"
			ReferenceInformationType: "IndexToDirect"
			Materials: *3 {
				a: 0,1,0
			}
		}
	}
	Model: 20, "Model::Govde", "Mesh" {
		Version: 232
	}
	Material: 30, "Material::Boya", "" {
		ShadingModel: "phong"
	}
	Material: 31, "Material::Cam", "" {
		ShadingModel: "phong"
	}
}
Connections:  {
	C: "OO",20,0
	C: "OO",10,20
	C: "OO",30,20
	C: "OO",31,20
}
`;

test('FBX: hızlı geometri kurucusu three.js ile aynı yüzeyleri verir', async () => {
  Object.assign(globalThis, { window: { innerWidth: 1, innerHeight: 1 } });
  const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
  const buffer = () => bytes(FBX).buffer as ArrayBuffer;
  const original = surface(new FBXLoader().parse(buffer(), ''));
  const { prepareFbx } = await import('../src/three/fbxFast.ts'); // Yüklenince okuyucuyu yamalar.
  const data = buffer();
  await prepareFbx(data);
  const root = new FBXLoader().parse(data, '');
  assert.equal(original.length, 4);
  assert.deepEqual(surface(root), original);
  const mesh = root.getObjectByName('Govde') as THREE.Mesh;
  assert.equal(mesh.geometry.groups.length, 2, 'malzeme başına tek çizim');
});

test('FBX: sıkıştırılmış diziler bulunur, kullanılmayanlar atlanır', () => {
  const u32 = (...n: number[]) => Buffer.from(new Uint32Array(n).buffer);
  const values = Float64Array.from({ length: 4000 }, (_, i) => Math.sin(i));
  const packed = deflateSync(Buffer.from(values.buffer));
  const node = (at: number, name: string) => {
    const body = Buffer.concat([Buffer.from('d'), u32(values.length, 1, packed.length), packed]);
    return Buffer.concat([u32(at + 13 + name.length + body.length, 1, body.length), Buffer.from([name.length]), Buffer.from(name), body]);
  };
  const head = Buffer.concat([Buffer.from('Kaydara FBX Binary  \0\x1a\0'), u32(7400)]);
  const first = node(head.length, 'Vertices');
  const file = Buffer.concat([head, first, node(head.length + first.length, 'Tangents'), Buffer.alloc(13)]);
  const { jobs, skip } = findCompressed(new Uint8Array(file).buffer);
  assert.deepEqual(jobs.map((j) => j.length), [packed.length]);
  assert.equal(skip.size, 1);
  assert.equal(balance([...jobs, ...jobs, ...jobs], 2).flat().length, 3);
});

test('Worker aktarımı: hiyerarşi, ortak malzeme, kemikler ve animasyon korunur', () => {
  const root = new THREE.Group();
  const material = new THREE.MeshPhongMaterial({ name: 'Deri', color: 0x336699 });
  const geometry = new THREE.BoxGeometry(1, 2, 3);
  const n = geometry.attributes.position.count;
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(n * 4), 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Float32Array.from({ length: n * 4 }, (_, i) => (i % 4 ? 0 : 1)), 4));
  const skinned = new THREE.SkinnedMesh(geometry, material);
  const bone = new THREE.Bone();
  bone.name = 'Kemik';
  bone.position.set(0, 1, 0);
  skinned.add(bone);
  root.add(skinned, new THREE.Mesh(new THREE.BoxGeometry(), material));
  root.updateMatrixWorld(true);
  skinned.bind(new THREE.Skeleton([bone]));
  const clip = new THREE.AnimationClip('Yuru', 2, [new THREE.VectorKeyframeTrack('Kemik.position', [0, 2], [0, 1, 0, 0, 3, 0])]);

  const { scene, transfer } = packScene(root, [clip]);
  const { object, clips } = unpackScene(structuredClone(scene, { transfer }), () => new THREE.Texture());
  const copy = object.children[0] as THREE.SkinnedMesh;
  assert.ok(copy.isSkinnedMesh);
  assert.equal(copy.skeleton.bones[0], object.getObjectByName('Kemik'));
  assert.equal(copy.material, (object.children[1] as THREE.Mesh).material);
  const mixer = new THREE.AnimationMixer(object);
  mixer.clipAction(clips[0]).play();
  mixer.setTime(1);
  assert.equal(copy.skeleton.bones[0].position.y, 2);
});

test('Seçim: blok hızlandırması three.js ile aynı noktayı bulur', () => {
  const mesh = new THREE.Mesh(new THREE.TorusKnotGeometry(2, 0.6, 400, 24), new THREE.MeshBasicMaterial());
  mesh.position.set(1, -2, 0.5);
  mesh.rotation.set(0.3, 1.1, 0);
  mesh.updateMatrixWorld(true);
  mesh.geometry.computeBoundingBox();
  const ray = new THREE.Raycaster();
  let hits = 0;
  for (let i = 0; i < 60; i++) {
    const from = new THREE.Vector3(Math.sin(i) * 9, Math.cos(i * 1.7) * 9, Math.cos(i) * 9);
    ray.set(from, new THREE.Vector3(1 + Math.sin(i * 3), -2 + Math.cos(i * 5), 0.5).sub(from).normalize());
    mesh.geometry.userData.blocks = undefined;
    const slow = ray.intersectObject(mesh, false)[0];
    mesh.geometry.userData.blocks = buildBlocks(mesh.geometry);
    assert.ok(mesh.geometry.userData.blocks);
    const fast = pick([mesh], ray);
    assert.equal(!!fast, !!slow);
    if (!slow) continue;
    hits++;
    assert.ok(fast!.point.distanceTo(slow.point) < 1e-4);
  }
  assert.ok(hits > 20, `yeterli isabet yok: ${hits}`);
});
