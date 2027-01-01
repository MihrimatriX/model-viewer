import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { flipUp, guessUp, samplePoints, supportOf, upRotation, UPS, type Up } from '../src/three/orient.ts';

const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d, 6, 6, 6).translate(x, y, z));
const wheel = (x: number, z: number) => new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.2, 48).rotateZ(Math.PI / 2).translate(x, 0.33, z));

/** Y yukarı duran kaba bir araba: gövde, kabin, dört tekerlek. */
function car(lift = 0) {
  const g = new THREE.Group();
  g.add(box(1.8, 0.6, 4.2, 0, 0.6, 0), box(1.3, 0.5, 1.8, 0, 1.15, -0.2));
  for (const x of [-0.75, 0.75]) for (const z of [-1.35, 1.35]) g.add(wheel(x, z).translateY(z > 0 ? lift : 0));
  // Ön ve arka tampon gövdeden dar: araba burnunun üstünde geniş oturmaz.
  g.add(box(0.8, 0.2, 0.3, 0, 0.55, 2.2), box(0.8, 0.2, 0.3, 0, 0.55, -2.2), box(0.1, 0.1, 0.2, 0.98, 0.9, 0.5), box(0.1, 0.1, 0.2, -0.98, 0.9, 0.5));
  return g;
}

test('yan, dik ya da ters duran araba doğru yöne çevrilir', () => {
  for (const up of UPS) {
    const root = new THREE.Group();
    const c = car();
    c.quaternion.copy(upRotation(up).invert()); // Dosyada yukarı ekseni "up" olan araba.
    root.add(c);
    assert.equal(guessUp(samplePoints(root), '+y'), up, up);
  }
});

test('ön tekerlekleri biraz yukarıda duran ters araba da çevrilir', () => {
  const root = new THREE.Group();
  const c = car(0.035);
  c.quaternion.copy(upRotation('-y').invert());
  root.add(c);
  const points = samplePoints(root);
  assert.ok(supportOf(points, '-y').ratio < 0.45);
  assert.equal(guessUp(points, '+y'), '-y');
});

test('zaten duran nesnelere dokunulmaz', () => {
  const lathe = (pts: [number, number][]) => new THREE.Mesh(new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(...p)), 48));
  const objects: Record<string, THREE.Object3D> = {
    kule: box(1, 9, 1, 0, 0, 0),
    levha: box(3, 2, 0.05, 0, 0, 0),
    küre: new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32)),
    silindir: new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 4, 48, 10).rotateZ(Math.PI / 2)),
    lamba: lathe([[0, 0], [0.2, 0], [0.05, 0.1], [0.05, 2], [0.9, 2], [0.6, 2.6], [0, 2.6]]),
    simit: new THREE.Mesh(new THREE.TorusGeometry(1, 0.3, 24, 64)),
  };
  for (const [name, o] of Object.entries(objects)) assert.equal(guessUp(samplePoints(o), '+y'), '+y', name);
});

test('dönüş, seçilen ekseni yukarı getirir', () => {
  for (const up of UPS) {
    const v = new THREE.Vector3();
    v.setComponent('xyz'.indexOf(up[1]), up[0] === '+' ? 1 : -1).applyQuaternion(upRotation(up));
    assert.ok(v.distanceTo(new THREE.Vector3(0, 1, 0)) < 1e-9, up);
    assert.equal(flipUp(flipUp(up as Up)), up);
  }
});
