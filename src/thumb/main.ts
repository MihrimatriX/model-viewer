// Gizli pencere: sıradaki modeli yükler, kare bir küçük resim üretir, belleği boşaltır.
import * as THREE from 'three';
import { loadModel } from '../three/load.ts';
import { createRenderer, Lighting, Session } from '../three/viewer.ts';

const SIZE = 384;
const canvas = document.createElement('canvas');
const renderer = createRenderer(canvas);
renderer.setPixelRatio(1);
renderer.setSize(SIZE, SIZE, false);
renderer.setClearColor(0x000000, 0);
const lighting = new Lighting(renderer);
lighting.key.shadow.mapSize.set(1024, 1024);
const camera = new THREE.PerspectiveCamera(28, 1, 0.01, 1000);

async function render(file: FileInfo): Promise<{ image: ArrayBuffer; triangles: number }> {
  const model = await loadModel(file.path, renderer);
  await model.textures.settled();
  const session = new Session(model);
  try {
    lighting.apply(session, 'studio', 0, true);
    lighting.ground.visible = false;
    if (!session.stats.meshes && session.stats.bones) {
      const helper = new THREE.SkeletonHelper(model.content);
      (helper.material as THREE.LineBasicMaterial).toneMapped = false;
      session.helpers.add(helper);
    }
    const { center, radius } = session.sphere;
    const dir = new THREE.Vector3(0.72, 0.42, 1).normalize();
    const dist = fitDistance(session.box, center, dir);
    camera.position.copy(center).addScaledVector(dir, dist);
    camera.near = Math.max(dist - radius * 1.5, dist * 0.002);
    camera.far = dist + radius * 4;
    camera.lookAt(center);
    camera.updateProjectionMatrix();
    renderer.shadowMap.needsUpdate = true;
    renderer.render(session.scene, camera);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/webp', 0.88));
    if (!blob) throw new Error('blob');
    return { image: await blob.arrayBuffer(), triangles: session.stats.triangles };
  } finally {
    session.dispose();
    renderer.renderLists.dispose();
  }
}

function fitDistance(box: THREE.Box3, center: THREE.Vector3, dir: THREE.Vector3) {
  const inv = new THREE.Matrix4().lookAt(dir, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)).invert();
  const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const p = new THREE.Vector3();
  let d = 1e-5;
  for (let i = 0; i < 8; i++) {
    p.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(center).applyMatrix4(inv);
    d = Math.max(d, Math.abs(p.x) / tan + p.z, Math.abs(p.y) / tan + p.z);
  }
  return d * 1.1;
}

window.api.onThumbJob(async (id, file) => {
  try {
    window.api.thumbDone(id, await render(file));
  } catch (e) {
    window.api.thumbDone(id, { error: e instanceof Error ? e.message : 'failed' });
  }
});
window.api.thumbReady();
