// Dosyada yanlış yazılmış yukarı ekseni düzeltir. Ölçüt, modelin her yönde zemine ne kadar geniş oturduğudur:
// araba tekerleklerinin, sandalye ayaklarının üstünde geniş; burnunun ya da yanının üstünde dar bir alana basar.
import * as THREE from 'three';
import { isHelper, isMesh } from './materials.ts';

export type Up = '+x' | '-x' | '+y' | '-y' | '+z' | '-z';
export const UPS: Up[] = ['+x', '-x', '+y', '-y', '+z', '-z'];
export type UpOrigin = 'file' | 'auto' | 'manual';

const AXIS = { x: 0, y: 1, z: 2 } as const;
const SAMPLES = 240_000;
/** Zemine değiyor sayılan kalınlık, o yöndeki boyun oranı olarak. */
const CONTACT = 0.02;
/** Ön ve arka tekerlekleri aynı düzlemde olmayan ters modeller için ikinci bakışta kullanılan kalınlık. */
const LOOSE = 0.035;
/** Şu anki duruş bundan geniş oturuyorsa dokunulmaz. */
const WEAK = 0.32;
/** Yeni duruş en az bu kadar geniş oturmalı. */
const STRONG = 0.45;

/** Verilen ekseni sahnenin yukarısına (+Y) getiren dönüş. */
export function upRotation(up: Up): THREE.Quaternion {
  const q = new THREE.Quaternion();
  const x = new THREE.Vector3(1, 0, 0);
  const z = new THREE.Vector3(0, 0, 1);
  const turn = Math.PI / 2;
  if (up === '+z') q.setFromAxisAngle(x, -turn);
  else if (up === '-z') q.setFromAxisAngle(x, turn);
  else if (up === '+x') q.setFromAxisAngle(z, turn);
  else if (up === '-x') q.setFromAxisAngle(z, -turn);
  else if (up === '-y') q.setFromAxisAngle(z, Math.PI);
  return q;
}

export const flipUp = (up: Up) => `${up[0] === '+' ? '-' : '+'}${up[1]}` as Up;

/** Modelin köşelerinden, kendi koordinatlarında seyrek bir örnek alır. */
export function samplePoints(root: THREE.Object3D, limit = SAMPLES): Float32Array {
  const meshes: THREE.Mesh[] = [];
  let total = 0;
  root.updateWorldMatrix(true, true);
  root.traverse((o) => {
    const n = isMesh(o) && !isHelper(o) ? (o.geometry.attributes.position?.count ?? 0) : 0;
    if (!n) return;
    meshes.push(o as THREE.Mesh);
    total += n;
  });
  const step = Math.max(1, Math.ceil(total / limit));
  const out = new Float32Array((Math.ceil(total / step) + 1) * 3);
  // Düzenli adım her üçgenin aynı köşesini seçebilir; her aralıktan rastgele bir nokta alınır.
  let seed = 1;
  const jitter = () => (step === 1 ? 0 : (seed = (seed * 48271) % 2147483647) % step);
  const p = new THREE.Vector3();
  let n = 0;
  let k = 0;
  for (const m of meshes) {
    const a = m.geometry.attributes.position;
    for (; k < a.count; k += step) {
      p.fromBufferAttribute(a, Math.min(a.count - 1, k + jitter())).applyMatrix4(m.matrixWorld);
      if (!Number.isFinite(p.x + p.y + p.z)) continue;
      out[n++] = p.x;
      out[n++] = p.y;
      out[n++] = p.z;
    }
    k -= a.count;
  }
  return out.subarray(0, n);
}

interface Support {
  /** Zemine değen noktaların kapladığı alanın, modelin üstten görünen kutusuna oranı. */
  ratio: number;
  /** Birbirinden ayrı temas bölgesi sayısı (dört tekerlek: 4). */
  patches: number;
}

export function supportOf(points: Float32Array, up: Up, contact = CONTACT): Support {
  const a = AXIS[up[1] as 'x' | 'y' | 'z'];
  const u = (a + 1) % 3;
  const v = (a + 2) % 3;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < points.length; i++) {
    const c = i % 3;
    if (points[i] < lo[c]) lo[c] = points[i];
    if (points[i] > hi[c]) hi[c] = points[i];
  }
  const size = hi.map((h, i) => h - lo[i]);
  if (!(size[u] > 0) || !(size[v] > 0)) return { ratio: 0, patches: 0 };
  const edge = size[a] * contact;
  const N = 24;
  const cells = new Uint8Array(N * N);
  const touching: [number, number][] = [];
  for (let i = 0; i < points.length; i += 3) {
    const h = up[0] === '+' ? points[i + a] - lo[a] : hi[a] - points[i + a];
    if (h > edge) continue;
    const x = (points[i + u] - lo[u]) / size[u];
    const y = (points[i + v] - lo[v]) / size[v];
    touching.push([x, y]);
    cells[Math.min(N - 1, Math.floor(x * N)) + N * Math.min(N - 1, Math.floor(y * N))] = 1;
  }
  return { ratio: hullArea(touching), patches: countPatches(cells, N) };
}

function hullArea(points: [number, number][]): number {
  if (points.length < 3) return 0;
  points.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const half = (list: [number, number][]) => {
    const h: [number, number][] = [];
    for (const p of list) {
      while (h.length > 1) {
        const [o, a] = [h[h.length - 2], h[h.length - 1]];
        if ((a[0] - o[0]) * (p[1] - o[1]) - (a[1] - o[1]) * (p[0] - o[0]) > 0) break;
        h.pop();
      }
      h.push(p);
    }
    h.pop();
    return h;
  };
  const lower = half(points);
  const hull = [...lower, ...half(points.reverse())];
  let area = 0;
  hull.forEach((p, i) => {
    const q = hull[(i + 1) % hull.length];
    area += p[0] * q[1] - q[0] * p[1];
  });
  return Math.abs(area) / 2;
}

function countPatches(cells: Uint8Array, n: number): number {
  const seen = new Uint8Array(cells.length);
  let count = 0;
  for (let i = 0; i < cells.length; i++) {
    if (!cells[i] || seen[i]) continue;
    count++;
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const c = stack.pop()!;
      const x = c % n;
      const y = (c - x) / n;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const k = c + dx + dy * n;
          if (x + dx < 0 || x + dx >= n || y + dy < 0 || y + dy >= n || !cells[k] || seen[k]) continue;
          seen[k] = 1;
          stack.push(k);
        }
      }
    }
  }
  return count;
}

/** Dosyanın söylediği yön açıkça yanlışsa doğrusunu, değilse aynısını verir. Kuşkulu durumda dokunmaz. */
export function guessUp(points: Float32Array, current: Up): Up {
  if (points.length < 300) return current;
  if (supportOf(points, current).ratio >= WEAK) return current;
  let best = current;
  let score = STRONG;
  for (const up of UPS) {
    if (up === current) continue;
    let s = supportOf(points, up);
    if (s.ratio < score && up === flipUp(current)) s = supportOf(points, up, LOOSE);
    if (s.ratio < score) continue;
    // İki ucu da aynı genişlikte oturan eksen (silindir, arabanın iki yanı) yukarıyı söylemez.
    if (supportOf(points, flipUp(up)).ratio > s.ratio * 0.6) continue;
    // Baş aşağı çevirmek yalnızca ayrı ayrı ayakların varlığıyla haklı çıkar (lastik izi birkaç parçaya bölünebilir).
    if (up === flipUp(current) && (s.patches < 3 || s.patches > 12)) continue;
    best = up;
    score = s.ratio;
  }
  return best;
}
