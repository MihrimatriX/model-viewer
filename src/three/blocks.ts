// Tıklamayla seçim için hafif hızlandırma: yüzeyler 512'lik bloklara ayrılır ve her bloğun sınır kutusu tutulur.
// Dışa aktarılan modellerde art arda gelen üçgenler birbirine yakındır; ışın blokların çoğunu hiç açmadan eler.
import * as THREE from 'three';

const SIZE = 512;
const MIN_TRIANGLES = 4096;

/** Blok başına 6 sayı: en küçük ve en büyük köşe. Küçük geometride gerek yoktur. */
export function buildBlocks(g: THREE.BufferGeometry): Float32Array | null {
  const index = g.index?.array;
  const position = g.attributes.position;
  const count = (index?.length ?? position?.count ?? 0) - ((index?.length ?? position?.count ?? 0) % 3);
  if (!position || position.itemSize !== 3 || (position as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute || count < MIN_TRIANGLES * 3) return null;
  const p = position.array;
  const step = SIZE * 3;
  const out = new Float32Array(Math.ceil(count / step) * 6);
  for (let b = 0, at = 0; at < count; b += 6, at += step) {
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = at, end = Math.min(count, at + step); i < end; i++) {
      const v = (index ? index[i] : i) * 3;
      const x = p[v], y = p[v + 1], z = p[v + 2];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (z < z0) z0 = z;
      if (z > z1) z1 = z;
    }
    out.set([x0, y0, z0, x1, y1, z1], b);
  }
  return out;
}

const inverse = new THREE.Matrix4();
const local = new THREE.Ray();
const box = new THREE.Box3();
const a = new THREE.Vector3();
const b = new THREE.Vector3();
const c = new THREE.Vector3();
const point = new THREE.Vector3();
const entry = new THREE.Vector3();

/** Işının çarptığı en yakın yüzey. Kemikli, morph'lu ve çoğaltılmış mesh'ler three.js'in kendi yolundan sınanır. */
export function pick(meshes: THREE.Mesh[], ray: THREE.Raycaster): THREE.Intersection | null {
  let best: THREE.Intersection | null = null;
  const consider = (hit: THREE.Intersection | undefined) => {
    if (hit && (!best || hit.distance < best.distance)) best = hit;
  };
  for (const mesh of meshes) {
    const g = mesh.geometry;
    const blocks = g.userData.blocks as Float32Array | undefined;
    const special = (mesh as THREE.SkinnedMesh).isSkinnedMesh || (mesh as THREE.InstancedMesh).isInstancedMesh || !!g.morphAttributes.position?.length;
    if (!blocks || special) {
      consider(ray.intersectObject(mesh, false)[0]);
      continue;
    }
    local.copy(ray.ray).applyMatrix4(inverse.copy(mesh.matrixWorld).invert());
    if (g.boundingBox && !local.intersectsBox(g.boundingBox)) continue;
    const p = g.attributes.position.array;
    const index = g.index?.array;
    const count = index?.length ?? g.attributes.position.count;
    let nearest = Infinity;
    let found = false;
    for (let k = 0; k < blocks.length; k += 6) {
      box.min.fromArray(blocks, k);
      box.max.fromArray(blocks, k + 3);
      const inside = box.containsPoint(local.origin);
      if (!inside && (!local.intersectBox(box, entry) || entry.distanceToSquared(local.origin) > nearest)) continue;
      const at = (k / 6) * SIZE * 3;
      for (let i = at, end = Math.min(count, at + SIZE * 3); i + 2 < end; i += 3) {
        a.fromArray(p, (index ? index[i] : i) * 3);
        b.fromArray(p, (index ? index[i + 1] : i + 1) * 3);
        c.fromArray(p, (index ? index[i + 2] : i + 2) * 3);
        if (!local.intersectTriangle(a, b, c, false, entry)) continue;
        const d = entry.distanceToSquared(local.origin);
        if (d >= nearest) continue;
        nearest = d;
        found = true;
        point.copy(entry);
      }
    }
    if (!found) continue;
    const world = point.clone().applyMatrix4(mesh.matrixWorld);
    consider({ distance: world.distanceTo(ray.ray.origin), point: world, object: mesh });
  }
  return best;
}
