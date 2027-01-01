// Modeli ekrana sığdırma: kutunun boş köşeleri yerine modelin gerçek uç noktaları kullanılır.
import * as THREE from 'three';
import { samplePoints } from './orient.ts';

export function corners(box: THREE.Box3): THREE.Vector3[] {
  const { min: a, max: b } = box;
  return Array.from({ length: 8 }, (_, i) => new THREE.Vector3(i & 1 ? b.x : a.x, i & 2 ? b.y : a.y, i & 4 ? b.z : a.z));
}

/** Eşit dağılmış yönler (altın açı sarmalı). */
const DIRECTIONS = Array.from({ length: 160 }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / 160;
  const r = Math.sqrt(1 - y * y);
  return new THREE.Vector3(Math.cos(i * 2.39996) * r, y, Math.sin(i * 2.39996) * r);
});

/** Modelin her yöndeki en uç noktaları. */
export function outline(root: THREE.Object3D, box: THREE.Box3): THREE.Vector3[] {
  const points = samplePoints(root, 24_000);
  if (points.length < 300) return corners(box);
  return DIRECTIONS.map((d) => {
    let best = -Infinity;
    let at = 0;
    for (let i = 0; i < points.length; i += 3) {
      const k = points[i] * d.x + points[i + 1] * d.y + points[i + 2] * d.z;
      if (k > best) {
        best = k;
        at = i;
      }
    }
    return new THREE.Vector3(points[at], points[at + 1], points[at + 2]);
  });
}

/** `dir` yönünden bakan kameranın bütün noktaları görmesi için gereken uzaklık ve paralel görünüm yarı yüksekliği. */
export function fitDistance(points: THREE.Vector3[], center: THREE.Vector3, dir: THREE.Vector3, tanV: number, aspect = 1) {
  const view = new THREE.Matrix4().lookAt(dir, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)).invert();
  const p = new THREE.Vector3();
  let distance = 1e-5;
  let half = 0;
  for (const q of points) {
    p.copy(q).sub(center).applyMatrix4(view);
    distance = Math.max(distance, Math.abs(p.x) / (tanV * aspect) + p.z, Math.abs(p.y) / tanV + p.z);
    half = Math.max(half, Math.abs(p.y), Math.abs(p.x) / aspect);
  }
  return { distance, half };
}

/**
 * Yakın taraf perspektifte büyüdüğü için model kadrajda aşağı kayar. Bakış merkezi yalnızca dikeyde düzeltilir:
 * yatayda kaydırılsaydı model dönerken yalpalardı.
 */
export function centerIn(points: THREE.Vector3[], center: THREE.Vector3, dir: THREE.Vector3, tanV: number, aspect = 1): THREE.Vector3 {
  const c = center.clone();
  const flat = Math.hypot(dir.x, dir.z) / dir.length();
  if (flat < 0.5) return c;
  const view = new THREE.Matrix4().lookAt(dir, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)).invert();
  const p = new THREE.Vector3();
  for (let i = 0; i < 4; i++) {
    const { distance } = fitDistance(points, c, dir, tanV, aspect);
    let lo = Infinity;
    let hi = -Infinity;
    for (const q of points) {
      p.copy(q).sub(c).applyMatrix4(view);
      const y = p.y / (distance - p.z);
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
    }
    c.y += (((lo + hi) / 2) * distance) / flat;
  }
  return c;
}
