// Kendi malzemesi olmayan biçimler (STL, PLY, XYZ...) için varsayılan nesneler.
import * as THREE from 'three';

export function defaultMaterial(name: string, extra: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({ name, color: 0xb9bcc2, roughness: 0.65, metalness: 0, side: THREE.DoubleSide, ...extra });
}

export function meshFrom(geometry: THREE.BufferGeometry, name: string): THREE.Object3D {
  const stem = name.replace(/\.[^.]+$/, '');
  const colored = !!geometry.attributes.color;
  if (!geometry.attributes.normal) geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, defaultMaterial(stem, colored ? { vertexColors: true, color: 0xffffff } : {}));
  mesh.name = stem;
  return mesh;
}

export function pointsFrom(geometry: THREE.BufferGeometry, name: string): THREE.Object3D {
  geometry.computeBoundingSphere();
  const r = geometry.boundingSphere?.radius || 1;
  const material = new THREE.PointsMaterial({
    name: 'Noktalar',
    size: r / 220,
    vertexColors: !!geometry.attributes.color,
    color: geometry.attributes.color ? 0xffffff : 0xc9ccd2,
  });
  const p = new THREE.Points(geometry, material);
  p.name = name;
  return p;
}
