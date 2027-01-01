// Modeli yükler, kartta görünen küçük resmi ve dönen kareleri çizer, belleği boşaltır.
// Masaüstünde gizli pencerede, web'de worker'da çalışır.
import * as THREE from 'three';
import { canvasBlob, makeCanvas } from '../three/canvas.ts';
import { loadModel } from '../three/load.ts';
import type { Up } from '../three/orient.ts';
import { Lighting, type LightOptions } from '../three/lighting.ts';
import { centerIn, fitDistance } from '../three/frame.ts';
import { createRenderer, Session } from '../three/viewer.ts';
import { SPIN } from './spin.ts';

const WIDTH = 576;
const HEIGHT = 432;
const ASPECT = WIDTH / HEIGHT;
const canvas = makeCanvas(WIDTH, HEIGHT);
const renderer = createRenderer(canvas);
renderer.setPixelRatio(1);
renderer.setSize(WIDTH, HEIGHT, false);
renderer.setClearColor(0x000000, 0);
const lighting = new Lighting(renderer);
renderer.setScissorTest(true);
lighting.key.shadow.mapSize.set(1024, 1024);
const camera = new THREE.PerspectiveCamera(28, ASPECT, 0.01, 1000);

const LIGHT: LightOptions = { env: 'studio', rotation: 0, shadow: true, reflect: false, strength: 0 };
const HOME = new THREE.Vector3(0.72, 0.42, 1).normalize();
const UP = new THREE.Vector3(0, 1, 0);

const capture = (c: OffscreenCanvas, quality: number) => canvasBlob(c, 'image/webp', quality).then((b) => b.arrayBuffer());

/** Işık ve gölge haritası ortak: dosyalar aynı anda okunur ama çizim sırayla yapılır. */
let turn: Promise<unknown> = Promise.resolve();
function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const next = turn.then(job, job);
  turn = next.catch(() => {});
  return next;
}
const breathe = () => new Promise((ok) => setTimeout(ok, 4));

export async function renderThumb(file: ThumbRequest): Promise<{ image: ArrayBuffer; spin: ArrayBuffer; info: ModelInfo }> {
  const model = await loadModel(file.path, renderer, { up: file.up as Up | undefined });
  await model.textures.settled();
  const session = new Session(model);
  try {
    return await inTurn(() => draw(session));
  } finally {
    session.dispose();
    renderer.renderLists.dispose();
  }
}

async function draw(session: Session) {
  const { model } = session;
  lighting.apply(session, LIGHT);
  if (!session.stats.meshes && session.stats.bones) {
    const helper = new THREE.SkeletonHelper(model.content);
    (helper.material as THREE.LineBasicMaterial).toneMapped = false;
    session.helpers.add(helper);
  }
  const { radius } = session.sphere;
  const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const center = centerIn(session.extremes, session.sphere.center, HOME, tan, ASPECT);
  const look = (dir: THREE.Vector3, dist: number) => {
    camera.position.copy(center).addScaledVector(dir, dist);
    camera.near = Math.max(dist - radius * 1.5, dist * 0.002);
    camera.far = dist + radius * 4;
    camera.lookAt(center);
    camera.updateProjectionMatrix();
  };
  // Kartın üstünde dönen önizleme: uzaklık sabit kalsın, başlarken zıplamasın diye en geniş açıya göre seçilir.
  const angles = Array.from({ length: SPIN.frames }, (_, k) => HOME.clone().applyAxisAngle(UP, (k / SPIN.frames) * Math.PI * 2));
  const far = Math.max(...angles.map((d) => fitDistance(session.extremes, center, d, tan, ASPECT).distance)) * 1.05;
  renderer.shadowMap.needsUpdate = true;
  lighting.contact.bake(session);
  renderer.setViewport(0, 0, WIDTH, HEIGHT);
  renderer.setScissor(0, 0, WIDTH, HEIGHT);
  look(HOME, far);
  renderer.render(session.scene, camera);
  const image = await capture(canvas, 0.88);
  // Kareler tek tek çizilip ara verilir: ekran kartı kullanıcının açtığı modeli bekletmesin.
  const { width: w, height: h } = SPIN;
  const sheet = makeCanvas(SPIN.columns * w, SPIN.rows * h);
  const paper = sheet.getContext('2d')!;
  for (const [k, dir] of angles.entries()) {
    renderer.setViewport(0, 0, w, h);
    renderer.setScissor(0, 0, w, h);
    look(dir, far);
    renderer.render(session.scene, camera);
    paper.drawImage(canvas, 0, HEIGHT - h, w, h, (k % SPIN.columns) * w, Math.floor(k / SPIN.columns) * h, w, h);
    if (k % 3 === 2) await breathe();
  }
  const spin = await capture(sheet, 0.72);
  const s = session.stats;
  return {
    image,
    spin,
    info: { triangles: s.triangles, size: s.size.toArray(), unit: model.unit, materials: s.materials, textures: s.textures, clips: s.clips },
  };
}
