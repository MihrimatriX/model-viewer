import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { pick } from './blocks.ts';
import { ENV_LIGHT, Environments, gradientTexture, type EnvPreset } from './environment.ts';
import { loadModel, type LoadedModel, type LoadOptions } from './load.ts';
import { isHelper, isMesh, listOf, meshesOf, texturesOf, type MaterialEntry } from './materials.ts';
import { Shading, type Channel, type ShadeMode } from './shading.ts';
import { computeStats, geometryBytes, runChecks, type Check, type Stats } from './stats.ts';
import { UvView } from './uvView.ts';

export type Backdrop = 'auto' | 'dark' | 'mid' | 'light';

export interface ViewSettings {
  mode: ShadeMode;
  channel: Channel;
  uvChannel: number;
  wire: boolean;
  grid: boolean;
  shadow: boolean;
  skeleton: boolean;
  bounds: boolean;
  env: EnvPreset;
  envRotation: number;
  exposure: number;
  backdrop: Backdrop;
  ortho: boolean;
  autoRotate: boolean;
}

export type ViewPreset = 'home' | 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom';

const DIRECTIONS: Record<ViewPreset, [number, number, number]> = {
  home: [0.72, 0.42, 1],
  front: [0, 0, 1],
  back: [0, 0, -1],
  right: [1, 0, 0],
  left: [-1, 0, 0],
  top: [0, 1, 0.0001],
  bottom: [0, -1, 0.0001],
};

/** Bir sekmedeki model ve ona ait kamera, seçim, animasyon durumu. */
export class Session {
  readonly scene = new THREE.Scene();
  readonly helpers = new THREE.Group();
  readonly box = new THREE.Box3();
  readonly sphere = new THREE.Sphere();
  readonly mixer: THREE.AnimationMixer;
  readonly stats: Stats;
  readonly checks: Check[];
  position = new THREE.Vector3();
  target = new THREE.Vector3();
  orthoZoom = 1;
  orthoHeight = 1;
  framed = false;
  /** Köşe verisi ekran kartına gönderildi, gölgelendiriciler derlendi. */
  warm = false;
  /** Kullanıcı görünümü ya da malzemeyi değiştirdi: bellek için kendiliğinden boşaltılmaz. */
  edited = false;
  /** Yaklaşık bellek (RAM + ekran kartı). */
  readonly bytes: number;

  clip = -1;
  action: THREE.AnimationAction | null = null;
  playing = false;
  speed = 1;
  loop = true;

  selected: THREE.Object3D | null = null;
  selectionHelpers: THREE.Object3D[] = [];
  skeleton: THREE.SkeletonHelper | null = null;
  bounds: THREE.Box3Helper | null = null;
  grid: THREE.Object3D | null = null;
  gridCell = 1;
  isolated = false;
  private hidden: THREE.Object3D[] = [];

  readonly model: LoadedModel;

  constructor(model: LoadedModel) {
    this.model = model;
    this.scene.add(model.root, this.helpers);
    for (const mesh of meshesOf(model.content)) mesh.userData.originalMaterial = mesh.material;
    model.root.rotation.x = model.zUp ? -Math.PI / 2 : 0;
    this.mixer = new THREE.AnimationMixer(model.content);
    this.measure();
    this.stats = computeStats(model, this.box);
    this.checks = runChecks(model, this.stats);
    this.bytes = geometryBytes(model.content) * 2 + this.stats.textureBytes;
  }

  refreshReport() {
    Object.assign(this.stats, computeStats(this.model, this.box));
    this.checks.splice(0, this.checks.length, ...runChecks(this.model, this.stats));
  }

  measure() {
    const { root } = this.model;
    root.updateMatrixWorld(true);
    let vertices = 0;
    for (const m of meshesOf(root)) vertices += m.geometry.attributes.position?.count ?? 0;
    // Hassas ölçüm döndürülmüş parçalarda doğru sonuç verir ama büyük modellerde pahalıdır.
    this.box.setFromObject(root, vertices < 400_000);
    if (this.box.isEmpty()) {
      const p = new THREE.Vector3();
      root.traverse((o) => this.box.expandByPoint(o.getWorldPosition(p)));
    }
    this.box.getBoundingSphere(this.sphere);
    if (!(this.sphere.radius > 0) || !Number.isFinite(this.sphere.radius)) this.sphere.set(new THREE.Vector3(), 1);
  }

  setZUp(z: boolean) {
    this.model.zUp = z;
    this.model.root.rotation.x = z ? -Math.PI / 2 : 0;
    this.measure();
    this.stats.size.copy(this.box.getSize(new THREE.Vector3()));
  }

  /** İlk hareketli animasyonu başlatır. Dosyadaki kayıt hareketsizse yalnızca duruşu uygulanır, boşuna kare çizilmez. */
  start() {
    const { clips } = this.model;
    if (!clips.length) return;
    const i = clips.findIndex(moves);
    this.playClip(Math.max(0, i), i >= 0);
  }

  playClip(index: number, play = true) {
    this.mixer.stopAllAction();
    this.clip = index;
    const clip = this.model.clips[index];
    this.action = clip ? this.mixer.clipAction(clip) : null;
    if (this.action) {
      this.setLoop(this.loop);
      this.action.play();
      this.mixer.update(0);
    }
    this.playing = play && !!this.action;
  }

  setLoop(loop: boolean) {
    this.loop = loop;
    if (!this.action) return;
    this.action.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    this.action.clampWhenFinished = true;
  }

  seek(t: number) {
    if (!this.action) return;
    this.action.paused = false;
    this.action.enabled = true;
    this.action.time = t;
    this.mixer.update(0);
  }

  isolate(target: THREE.Object3D | null) {
    for (const o of this.hidden) o.visible = true;
    this.hidden = [];
    this.isolated = !!target;
    if (!target) return;
    const keep = new Set<THREE.Object3D>();
    target.traverse((o) => keep.add(o));
    this.model.content.traverse((o) => {
      if ((isMesh(o) || (o as THREE.Points).isPoints || (o as THREE.Line).isLine) && !isHelper(o) && !keep.has(o) && o.visible) {
        // Alt nesneleri korunan bir mesh gizlenemez; yalnızca yaprak olanlar kapanır.
        let containsKept = false;
        o.traverse((c) => (containsKept ||= keep.has(c)));
        if (!containsKept) {
          o.visible = false;
          this.hidden.push(o);
        }
      }
    });
  }

  dispose() {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.model.content);
    const textures = new Set<THREE.Texture>();
    for (const { material } of this.model.materials) {
      texturesOf(material).forEach((t) => textures.add(t));
      material.userData.disposed = true;
      material.dispose();
    }
    this.scene.traverse((o) => {
      (o as THREE.Mesh).geometry?.dispose?.();
      (o as THREE.SkinnedMesh).skeleton?.dispose?.();
      const m = o.userData.originalMaterial ?? (o as THREE.Mesh).material;
      if (m) listOf(m).forEach((x) => x.dispose?.());
    });
    // Kapanan modele arayüzde kalmış bir başvuru, yüzlerce MB'lık köşe verisini tutmasın.
    // Yalnızca modelin kendisi: zemin ve ışık sekmeler arasında ortaktır.
    this.model.root.traverse((o) => {
      const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
      if (g) Object.assign(g, { attributes: {}, morphAttributes: {}, index: null, userData: {} });
    });
    for (const t of textures) {
      t.dispose();
      (t.image as ImageBitmap | null)?.close?.();
    }
    this.model.textures.dispose();
  }
}

/** Animasyonda değeri zamanla değişen en az bir kanal var mı? */
function moves(clip: THREE.AnimationClip): boolean {
  return clip.tracks.some(({ times, values }) => {
    const n = values.length / times.length;
    for (let i = n; i < values.length; i++) {
      const first = values[i % n] as number;
      if (Math.abs((values[i] as number) - first) > 1e-5 * (1 + Math.abs(first))) return true;
    }
    return false;
  });
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ViewerEvents {
  select?: (object: THREE.Object3D | null) => void;
  time?: (time: number) => void;
  camera?: (quaternion: THREE.Quaternion) => void;
  contextLost?: () => void;
}

export function createRenderer(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.NeutralToneMapping; // Texture renklerini en az bozan eşleme.
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  // Açıkken three.js her gölgelendiricinin derlenmesini arayüzü durdurarak bekler.
  renderer.debug.checkShaderErrors = import.meta.env.DEV;
  return renderer;
}

/** Işık düzeni: ana ışık + ortam haritası. Küçük resim üreticisi de aynısını kullanır. */
export class Lighting {
  readonly key = new THREE.DirectionalLight(0xffffff, 1.5);
  readonly ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.22 }));
  readonly environments: Environments;

  constructor(renderer: THREE.WebGLRenderer) {
    this.environments = new Environments(renderer);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.radius = 5;
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.receiveShadow = true;
    this.ground.userData.helper = true;
    this.ground.renderOrder = -1;
  }

  apply(session: Session, env: EnvPreset, rotation: number, shadow: boolean) {
    const { scene, sphere, box } = session;
    const p = ENV_LIGHT[env];
    scene.environment = this.environments.get(env);
    scene.environmentIntensity = p.ambient;
    scene.environmentRotation.set(0, rotation, 0);
    const r = sphere.radius;
    const dir = new THREE.Vector3(0.55, 1.15, 0.7).normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), rotation);
    this.key.color.set(p.color);
    this.key.intensity = p.key;
    this.key.position.copy(sphere.center).addScaledVector(dir, r * 4);
    this.key.target.position.copy(sphere.center);
    this.key.castShadow = shadow;
    const cam = this.key.shadow.camera;
    Object.assign(cam, { left: -r * 1.6, right: r * 1.6, top: r * 1.6, bottom: -r * 1.6, near: r * 0.5, far: r * 8 });
    cam.updateProjectionMatrix();
    this.key.shadow.normalBias = r * 0.004;
    this.ground.visible = shadow;
    this.ground.scale.setScalar(r * 12);
    this.ground.position.set(sphere.center.x, box.min.y - r * 0.0015, sphere.center.z);
    session.helpers.add(this.key, this.key.target, this.ground);
  }
}

const BACKDROPS = {
  dark: ['#3a3c41', '#1b1c1e'],
  mid: ['#8d9096', '#5f6268'],
  light: ['#fbfbfc', '#d3d6da'],
} as const;

export class Viewer {
  readonly renderer: THREE.WebGLRenderer;
  readonly uv = new UvView();
  readonly controls: OrbitControls;
  private readonly persp = new THREE.PerspectiveCamera(35, 1, 0.01, 1000);
  private readonly orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 1000);
  private readonly lighting: Lighting;
  private readonly shading = new Shading();
  private readonly backgrounds = new Map<string, THREE.Texture>();
  private session: Session | null = null;
  private settings: ViewSettings;
  private dark = true;
  private sceneRect: Rect = { x: 0, y: 0, width: 1, height: 1 };
  private uvRect: Rect | null = null;
  private dirty = true;
  private last = 0;
  private running = false;
  /** Sönümleme bittikten sonra döngü birkaç kare daha sürer. */
  private settle = 0;
  private preparing: Session | null = null;
  private readonly plain = new THREE.MeshBasicMaterial();
  private readonly warmMaterials: THREE.Material[] = [];
  private lastHit: { x: number; y: number; hit: THREE.Intersection | null } | null = null;
  private tween: { from: THREE.Vector3; to: THREE.Vector3; fromT: THREE.Vector3; toT: THREE.Vector3; fromH: number; toH: number; t: number } | null = null;
  private highlight = new THREE.MeshBasicMaterial({ color: 0xff9d2e, transparent: true, opacity: 0.22, depthWrite: false, toneMapped: false });
  readonly events: ViewerEvents = {};
  private readonly canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement, surface: HTMLElement, settings: ViewSettings) {
    this.canvas = canvas;
    this.settings = settings;
    this.renderer = createRenderer(canvas);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.lighting = new Lighting(this.renderer);
    this.controls = new OrbitControls(this.persp, surface);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.zoomToCursor = true;
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
    this.controls.addEventListener('start', () => (this.tween = null));
    this.controls.addEventListener('change', () => this.invalidate());
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.events.contextLost?.();
    });
    canvas.addEventListener('webglcontextrestored', () => this.invalidate());
    this.bindPicking(surface);
  }

  load(path: string, options: LoadOptions): Promise<LoadedModel> {
    return loadModel(path, this.renderer, options);
  }

  get active() {
    return this.session;
  }

  private get camera() {
    return this.settings.ortho ? this.orthoCam : this.persp;
  }

  invalidate = () => {
    this.dirty = true;
    this.settle = 3;
    this.lastHit = null;
    this.wake();
  };

  /** Çizim döngüsü yalnızca değişiklik varken döner; duran modelde işlemci ve ekran kartı boşta kalır. */
  private wake() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    requestAnimationFrame(this.frame);
  }

  /** Model hareket etti ya da görünürlüğü değişti: gölge de yenilensin. */
  invalidateScene = () => {
    this.renderer.shadowMap.needsUpdate = true;
    this.invalidate();
  };

  /** Modeli ekrana alır. İlk kez gösteriliyorsa, arayüzü dondurmadan ekran kartına yüklenene kadar bekler. */
  async setActive(session: Session | null): Promise<void> {
    if (this.session) this.saveCamera(this.session);
    this.session = session;
    this.preparing = null;
    this.tween = null;
    if (session) {
      session.model.textures.onChange = () => {
        this.applyShading();
        this.invalidateScene();
      };
      const max = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
      for (const { material } of session.model.materials) for (const t of texturesOf(material)) t.anisotropy = max;
      if (session.framed) this.restoreCamera(session);
      else {
        this.view('home', false);
        session.framed = true;
      }
      this.refresh();
      if (!session.warm) await this.prepare(session);
    }
    this.invalidateScene();
  }

  /**
   * Her modelin ihtiyaç duyduğu ortam haritasını ve ortak gölgelendiricileri, uygulama boştayken hazırlar.
   * Malzemeler elde tutulur: three.js, kullanan kalmayınca programı siler.
   */
  async warmUp() {
    await idle();
    if (this.session) return;
    const scene = new THREE.Scene();
    scene.environment = this.lighting.environments.get(this.settings.env);
    scene.background = this.background();
    const light = this.lighting.key.clone();
    light.shadow.mapSize.set(16, 16);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.lighting.ground.material);
    ground.receiveShadow = true;
    scene.add(light, light.target, ground, makeGrid(1));
    const color = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    color.colorSpace = THREE.SRGBColorSpace;
    color.needsUpdate = true;
    const normal = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
    normal.needsUpdate = true;
    const box = new THREE.BoxGeometry();
    for (const maps of [{}, { map: color }, { map: color, normalMap: normal }]) {
      this.warmMaterials.push(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, ...maps }));
    }
    for (const m of [...this.warmMaterials, this.plain]) {
      const mesh = new THREE.Mesh(box, m);
      mesh.castShadow = mesh.receiveShadow = true;
      scene.add(mesh);
    }
    const camera = new THREE.PerspectiveCamera();
    camera.position.z = 5;
    await this.renderer.compileAsync(scene, camera);
    await idle();
    if (this.session) return;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.render(scene, camera); // Gölge ve arka plan programları yalnızca gerçek çizimde derlenir.
  }

  private async prepare(s: Session) {
    this.preparing = s;
    const current = () => this.preparing === s && this.session === s;
    try {
      const compiled = this.renderer.compileAsync(s.scene, this.camera);
      await this.upload(s, compiled, current);
      if (current()) s.warm = true;
    } catch (e) {
      console.warn(e); // Ön hazırlık başarısızsa ilk kare işi kendisi yapar.
    } finally {
      if (this.preparing === s) this.preparing = null;
    }
  }

  /** Köşe verisi ve texture'ları parça parça gönderir: tek karede yüzlerce MB kopyalanıp takılma olmaz. */
  private async upload(s: Session, compiled: Promise<unknown>, current: () => boolean) {
    const r = this.renderer;
    const target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    const camera = new THREE.OrthographicCamera();
    const layer = 30;
    camera.layers.set(layer);
    let started = performance.now();
    const breathe = async (force = false) => {
      if (!force && performance.now() - started < 6) return;
      await nextFrame();
      started = performance.now();
    };
    const send = (batch: THREE.Object3D[]) => {
      const saved = batch.map((o) => o.frustumCulled);
      const { background } = s.scene;
      const shadow = r.shadowMap.needsUpdate;
      const previous = r.getRenderTarget();
      batch.forEach((o) => {
        o.layers.enable(layer);
        o.frustumCulled = false;
      });
      s.scene.background = null;
      s.scene.overrideMaterial = this.plain;
      r.shadowMap.needsUpdate = false;
      r.setRenderTarget(target);
      r.render(s.scene, camera);
      r.setRenderTarget(previous);
      r.shadowMap.needsUpdate = shadow;
      s.scene.overrideMaterial = null;
      s.scene.background = background;
      batch.forEach((o, i) => {
        o.layers.disable(layer);
        o.frustumCulled = saved[i];
      });
    };
    try {
      for (const t of new Set(s.model.materials.flatMap((m) => texturesOf(m.material)))) {
        if (!t.isRenderTargetTexture && t.image) r.initTexture(t);
        await breathe();
        if (!current()) return;
      }
      // Derleme sürerken çizim istemek arayüzü bekletir; önce programlar bitsin.
      await compiled;
      if (!current()) return;
      let batch: THREE.Object3D[] = [];
      let size = 0;
      const all: THREE.Object3D[] = [];
      s.model.content.traverse((o) => {
        if ((o as THREE.Mesh).geometry) all.push(o);
      });
      for (const o of all) {
        batch.push(o);
        size += geometryBytes(o, false);
        if (size < 24e6) continue;
        send(batch);
        batch = [];
        size = 0;
        await breathe(true);
        if (!current()) return;
      }
      if (batch.length) send(batch);
    } finally {
      target.dispose();
    }
  }

  setSettings(next: ViewSettings) {
    const prev = this.settings;
    this.settings = next;
    if (prev.ortho !== next.ortho) this.switchProjection();
    this.controls.autoRotate = next.autoRotate;
    this.controls.autoRotateSpeed = 1.6;
    this.refresh();
  }

  setTheme(dark: boolean) {
    this.dark = dark;
    this.uv.setTheme(dark);
    this.shading.setTheme(this.backdropIsDark());
    this.refresh();
  }

  private backdropIsDark() {
    const b = this.settings.backdrop;
    return b === 'auto' ? this.dark : b === 'dark';
  }

  /** Ayarların tamamını etkin modele uygular. */
  refresh() {
    const s = this.session;
    if (!s) return;
    const o = this.settings;
    this.renderer.toneMappingExposure = o.exposure;
    this.shading.setTheme(this.backdropIsDark());
    this.lighting.apply(s, o.env, o.envRotation, o.shadow);
    s.scene.background = this.background();
    this.applyShading();
    this.applyHelpers();
    this.invalidateScene();
  }

  private background() {
    const key = this.settings.backdrop === 'auto' ? (this.dark ? 'dark' : 'light') : this.settings.backdrop;
    let t = this.backgrounds.get(key);
    if (!t) this.backgrounds.set(key, (t = gradientTexture(BACKDROPS[key][0], BACKDROPS[key][1])));
    return t;
  }

  private applyShading() {
    const s = this.session;
    if (!s) return;
    const { mode, channel, uvChannel } = this.settings;
    for (const mesh of meshesOf(s.model.content)) {
      mesh.material = this.shading.materialFor(mesh, mesh.userData.originalMaterial, mode, channel, uvChannel, s.model.textures.flipY);
    }
  }

  private applyHelpers() {
    const s = this.session!;
    const o = this.settings;
    if (!s.grid) {
      const cell = niceCell(s.sphere.radius);
      s.gridCell = cell;
      s.grid = makeGrid(cell);
      s.helpers.add(s.grid);
    }
    s.grid.position.set(0, s.box.min.y, 0);
    s.grid.position.x = Math.round(s.sphere.center.x / s.gridCell) * s.gridCell;
    s.grid.position.z = Math.round(s.sphere.center.z / s.gridCell) * s.gridCell;
    s.grid.visible = o.grid;
    const dark = this.backdropIsDark();
    s.grid.traverse((c) => {
      const m = (c as THREE.LineSegments).material as THREE.LineBasicMaterial | undefined;
      if (!m) return;
      // Eksen renkleri yalnızca çizgiler gerçekten orijinden geçiyorsa anlamlıdır.
      const atOrigin = s.grid!.position.x === 0 && s.grid!.position.z === 0;
      const axis = atOrigin ? (c.userData.axis as number | undefined) : undefined;
      m.color.set(axis ?? (dark ? 0xffffff : 0x000000));
      if (c.userData.axis !== undefined) m.opacity = atOrigin ? 0.55 : 0.15;
    });

    // Yalnızca hareket içeren dosyada gösterilecek tek şey iskelettir.
    const wantSkeleton = o.skeleton || (s.stats.meshes === 0 && s.stats.bones > 0);
    if (wantSkeleton && !s.skeleton && s.stats.bones) {
      s.skeleton = new THREE.SkeletonHelper(s.model.content);
      const m = s.skeleton.material as THREE.LineBasicMaterial;
      m.depthTest = false;
      m.transparent = true;
      m.toneMapped = false;
      s.skeleton.renderOrder = 10;
      s.skeleton.userData.helper = true;
      s.helpers.add(s.skeleton);
    }
    if (s.skeleton) s.skeleton.visible = wantSkeleton;

    if (o.bounds && !s.bounds) {
      s.bounds = new THREE.Box3Helper(s.box, new THREE.Color(0xff9d2e));
      (s.bounds.material as THREE.LineBasicMaterial).toneMapped = false;
      s.helpers.add(s.bounds);
    }
    if (s.bounds) s.bounds.visible = o.bounds;
  }

  rebuildGround() {
    if (this.session?.grid) {
      this.session.helpers.remove(this.session.grid);
      this.session.grid = null;
    }
    this.refresh();
  }

  // --- Seçim ------------------------------------------------------------------

  select(object: THREE.Object3D | null) {
    const s = this.session;
    if (!s) return;
    for (const h of s.selectionHelpers) h.removeFromParent();
    s.selectionHelpers = [];
    s.selected = object;
    if (object) {
      for (const mesh of meshesOf(object)) {
        const h = overlayClone(mesh, this.highlight);
        mesh.add(h);
        s.selectionHelpers.push(h);
      }
    }
    this.invalidate();
  }

  private bindPicking(surface: HTMLElement) {
    let down: { x: number; y: number } | null = null;
    const ray = new THREE.Raycaster();
    const hit = (e: MouseEvent) => {
      const s = this.session;
      if (!s || this.preparing) return null;
      // Çift tıklama aynı noktayı üç kez sorar; kamera kıpırdamadıysa yanıt aynıdır.
      const known = this.lastHit;
      if (known && known.x === e.clientX && known.y === e.clientY) return known.hit;
      const r = surface.getBoundingClientRect();
      const p = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(p, this.camera);
      const targets = meshesOf(s.model.content).filter((m) => {
        for (let o: THREE.Object3D | null = m; o; o = o.parent) if (!o.visible) return false;
        return true;
      });
      const found = pick(targets, ray);
      this.lastHit = { x: e.clientX, y: e.clientY, hit: found };
      return found;
    };
    surface.addEventListener('pointerdown', (e) => {
      if (e.button === 0) down = { x: e.clientX, y: e.clientY };
    });
    surface.addEventListener('pointerup', (e) => {
      if (!down || e.button !== 0) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      down = null;
      if (moved > 4) return;
      this.events.select?.(hit(e)?.object ?? null);
    });
    surface.addEventListener('dblclick', (e) => {
      const h = hit(e);
      if (!h) return this.fit();
      // Çift tıklanan nokta dönüş merkezi olur.
      this.moveTo(this.controls.object.position.clone().add(h.point).sub(this.controls.target), h.point);
    });
  }

  // --- Kamera -----------------------------------------------------------------

  private saveCamera(s: Session) {
    s.position.copy(this.controls.object.position);
    s.target.copy(this.controls.target);
    s.orthoZoom = this.orthoCam.zoom;
    s.orthoHeight = this.orthoCam.top;
  }

  private restoreCamera(s: Session) {
    this.controls.object = this.camera;
    for (const c of [this.persp, this.orthoCam]) c.position.copy(s.position);
    this.controls.target.copy(s.target);
    this.orthoCam.zoom = s.orthoZoom;
    this.setOrthoHeight(s.orthoHeight);
    this.controls.update();
  }

  private switchProjection() {
    const from = this.controls.object as THREE.PerspectiveCamera | THREE.OrthographicCamera;
    const to = this.camera;
    if (from === to) return;
    const dir = from.position.clone().sub(this.controls.target);
    const tan = Math.tan(THREE.MathUtils.degToRad(this.persp.fov / 2));
    if (to === this.orthoCam) {
      this.orthoCam.zoom = 1;
      this.setOrthoHeight(dir.length() * tan);
    } else {
      dir.setLength(this.orthoCam.top / this.orthoCam.zoom / tan);
    }
    to.position.copy(this.controls.target).add(dir);
    this.controls.object = to;
    this.controls.update();
    this.invalidate();
  }

  private setOrthoHeight(h: number) {
    const a = this.sceneRect.width / this.sceneRect.height;
    Object.assign(this.orthoCam, { top: h, bottom: -h, left: -h * a, right: h * a });
    this.orthoCam.updateProjectionMatrix();
  }

  view(preset: ViewPreset, animate = true) {
    this.frameBox(this.session?.box, new THREE.Vector3(...DIRECTIONS[preset]), animate);
  }

  /** Seçili nesneyi, seçim yoksa modelin tamamını ekrana sığdırır. */
  fit() {
    const s = this.session;
    if (!s) return;
    const box = s.selected ? new THREE.Box3().setFromObject(s.selected) : s.box;
    this.frameBox(box.isEmpty() ? s.box : box, this.controls.object.position.clone().sub(this.controls.target), true);
  }

  private frameBox(box: THREE.Box3 | undefined, direction: THREE.Vector3, animate: boolean) {
    if (!box) return;
    this.controls.object = this.camera;
    const dir = direction.normalize();
    const center = box.getCenter(new THREE.Vector3());
    const look = new THREE.Matrix4().lookAt(dir, new THREE.Vector3(), new THREE.Vector3(0, 1, 0));
    const inv = new THREE.Matrix4().copy(look).invert();
    const aspect = this.sceneRect.width / this.sceneRect.height;
    const tanV = Math.tan(THREE.MathUtils.degToRad(this.persp.fov / 2));
    const tanH = tanV * aspect;
    let dist = 0;
    let half = 0;
    const p = new THREE.Vector3();
    for (let i = 0; i < 8; i++) {
      p.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(center).applyMatrix4(inv);
      dist = Math.max(dist, Math.abs(p.x) / tanH + p.z, Math.abs(p.y) / tanV + p.z);
      half = Math.max(half, Math.abs(p.y), Math.abs(p.x) / aspect);
    }
    const margin = 1.14;
    dist = Math.max(dist * margin, 1e-5);
    if (this.camera === this.orthoCam) dist = Math.max(dist, box.getSize(p).length() * 1.5);
    const to = center.clone().addScaledVector(dir, dist);
    if (animate) return this.moveTo(to, center, half * margin);
    this.controls.object.position.copy(to);
    this.controls.target.copy(center);
    this.orthoCam.zoom = 1;
    this.setOrthoHeight(half * margin || 1);
    this.controls.update();
    this.invalidate();
  }

  private moveTo(to: THREE.Vector3, target: THREE.Vector3, height?: number) {
    const h = this.orthoCam.top / this.orthoCam.zoom;
    this.orthoCam.zoom = 1;
    this.setOrthoHeight(h);
    this.tween = {
      from: this.controls.object.position.clone(),
      to,
      fromT: this.controls.target.clone(),
      toT: target.clone(),
      fromH: h,
      toH: height ?? h,
      t: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.999 : 0,
    };
    this.wake();
  }

  private stepTween(dt: number) {
    const w = this.tween;
    if (!w) return;
    w.t = Math.min(1, w.t + dt / 0.32);
    const k = 1 - Math.pow(1 - w.t, 3);
    const target = w.fromT.clone().lerp(w.toT, k);
    // Konum yerine yön ve uzaklık ara değerlenir: kamera modelin içinden geçmez.
    const a = w.from.clone().sub(w.fromT);
    const b = w.to.clone().sub(w.toT);
    const la = a.length();
    const lb = b.length();
    const q = new THREE.Quaternion().setFromUnitVectors(a.clone().normalize(), b.clone().normalize());
    const dir = a.normalize().applyQuaternion(new THREE.Quaternion().slerp(q, k));
    this.controls.target.copy(target);
    this.controls.object.position.copy(target).addScaledVector(dir, la + (lb - la) * k);
    this.setOrthoHeight(w.fromH + (w.toH - w.fromH) * k);
    if (w.t >= 1) {
      this.controls.object.position.copy(w.to);
      this.tween = null;
    }
    this.dirty = true;
  }

  // --- Yerleşim ve çizim --------------------------------------------------------

  setLayout(width: number, height: number, scene: Rect, uv: Rect | null) {
    this.sceneRect = scene;
    this.uvRect = uv;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(width, height, false);
    this.persp.aspect = scene.width / scene.height;
    this.persp.updateProjectionMatrix();
    this.setOrthoHeight(this.orthoCam.top);
    if (uv) this.uv.resize(uv.width / uv.height);
    this.draw(); // Boyut değişince tuval silinir; titremeyi önlemek için hemen çiz.
  }

  private frame = (now: number) => {
    const dt = Math.min(0.1, Math.max(0, now - this.last) / 1000);
    this.last = now;
    const s = this.session;
    if (!s || this.preparing) {
      this.running = false; // setActive bitince yeniden başlatır.
      return;
    }
    if (s.playing && s.action) {
      s.mixer.update(dt * s.speed);
      if (!s.loop && s.action.paused) s.playing = false;
      this.events.time?.(s.action.time);
      this.invalidateScene();
    }
    this.stepTween(dt);
    this.settle--;
    if (this.controls.update(dt)) this.settle = 3; // Değişiklik olayı 'dirty' işaretini koyar.
    if (this.dirty) this.draw();
    if (s.playing || this.tween || this.controls.autoRotate || this.settle > 0) requestAnimationFrame(this.frame);
    else this.running = false;
  };

  private viewport(r: Rect) {
    const h = this.renderer.getSize(new THREE.Vector2()).y;
    const y = h - r.y - r.height;
    this.renderer.setViewport(r.x, y, r.width, r.height);
    this.renderer.setScissor(r.x, y, r.width, r.height);
  }

  private draw() {
    this.dirty = false;
    const r = this.renderer;
    const s = this.session;
    if (!s || this.preparing || this.sceneRect.width < 2) return;
    r.setScissorTest(true);
    this.viewport(this.sceneRect);
    this.renderScene(s);
    if (this.uvRect) {
      this.viewport(this.uvRect);
      r.setClearColor(this.dark ? 0x1f2022 : 0xe3e5e8, 1);
      r.clear();
      this.uv.update();
      r.render(this.uv.scene, this.uv.camera);
    }
    r.setScissorTest(false);
    this.events.camera?.(this.controls.object.quaternion);
  }

  private renderScene(s: Session) {
    const cam = this.camera;
    const d = cam.position.distanceTo(s.sphere.center);
    const reach = s.sphere.radius;
    cam.near = this.settings.ortho ? -reach * 20 : Math.max(d - reach * 1.8, d * 0.002, reach * 1e-4);
    cam.far = d + reach * 24;
    cam.updateProjectionMatrix();
    this.renderer.render(s.scene, cam);
    if (this.settings.wire && this.settings.mode !== 'wire') this.renderOverlay(s, cam);
  }

  private renderOverlay(s: Session, cam: THREE.Camera) {
    const r = this.renderer;
    const bg = s.scene.background;
    s.scene.background = null;
    s.scene.overrideMaterial = this.shading.overlayFor(this.settings.mode);
    s.helpers.visible = false;
    for (const h of s.selectionHelpers) h.visible = false;
    r.autoClear = false;
    r.render(s.scene, cam);
    r.autoClear = true;
    for (const h of s.selectionHelpers) h.visible = true;
    s.helpers.visible = true;
    s.scene.overrideMaterial = null;
    s.scene.background = bg;
  }

  async screenshot(transparent: boolean): Promise<Uint8Array | null> {
    const s = this.session;
    if (!s) return null;
    const r = this.renderer;
    const size = r.getSize(new THREE.Vector2());
    const ratio = r.getPixelRatio();
    const { width, height } = this.sceneRect;
    const bg = s.scene.background;
    const selection = s.selected;
    this.select(null);
    r.setPixelRatio(Math.min(3, Math.max(2, ratio)));
    r.setSize(width, height, false);
    r.setViewport(0, 0, width, height);
    if (transparent) {
      s.scene.background = null;
      r.setClearColor(0x000000, 0);
      s.helpers.traverse((o) => {
        if (o === s.grid || o === this.lighting.ground) o.visible = false;
      });
    }
    this.renderScene(s);
    const blob = new Promise<Blob | null>((ok) => this.canvas.toBlob(ok, 'image/png'));
    s.scene.background = bg;
    r.setPixelRatio(ratio);
    r.setSize(size.x, size.y, false);
    this.select(selection);
    this.refresh();
    this.draw();
    const b = await blob;
    return b ? new Uint8Array(await b.arrayBuffer()) : null;
  }

  showUv(entry: MaterialEntry | null, channel: number, texture: THREE.Texture | null, showTexture: boolean) {
    this.uv.show(entry, channel, texture, showTexture, this.session?.model.textures.flipY ?? true, this.renderer);
    this.invalidate();
    return this.uv.report;
  }

  disposeSession(s: Session) {
    if (this.session === s) this.session = null;
    if (this.preparing === s) this.preparing = null;
    this.lastHit = null;
    this.uv.clear();
    s.dispose();
    this.renderer.renderLists.dispose();
  }
}

const idle = () => new Promise<void>((ok) => requestIdleCallback(() => ok(), { timeout: 1500 }));

/** Bir sonraki kare; pencere simge durumundaysa kare gelmeyeceği için kısa bir zamanlayıcı da yeter. */
const nextFrame = () =>
  new Promise<void>((ok) => {
    const timer = setTimeout(ok, 60);
    requestAnimationFrame(() => {
      clearTimeout(timer);
      setTimeout(ok);
    });
  });

/** Mesh'in iskelet ve morph durumunu paylaşan, üstüne çizilen kopya. */
function overlayClone(mesh: THREE.Mesh, material: THREE.Material): THREE.Mesh {
  const skinned = mesh as THREE.SkinnedMesh;
  const instanced = mesh as THREE.InstancedMesh;
  let h: THREE.Mesh;
  if (skinned.isSkinnedMesh) {
    const c = new THREE.SkinnedMesh(mesh.geometry, material);
    c.bindMode = skinned.bindMode;
    c.bind(skinned.skeleton, skinned.bindMatrix);
    h = c;
  } else if (instanced.isInstancedMesh) {
    const c = new THREE.InstancedMesh(mesh.geometry, material, instanced.count);
    c.instanceMatrix = instanced.instanceMatrix;
    h = c;
  } else h = new THREE.Mesh(mesh.geometry, material);
  h.morphTargetInfluences = mesh.morphTargetInfluences;
  h.morphTargetDictionary = mesh.morphTargetDictionary;
  h.frustumCulled = false;
  h.renderOrder = 5;
  h.userData.helper = true;
  h.raycast = () => {};
  return h;
}

/** Modele uygun ızgara hücresi: 1, 2 ya da 5'in on katları. */
function niceCell(radius: number) {
  const raw = (radius * 2) / 8;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}

function makeGrid(cell: number) {
  const group = new THREE.Group();
  group.userData.helper = true;
  const n = 20;
  const e = n * cell;
  const lines = (step: number, skip: number, opacity: number) => {
    const pts: number[] = [];
    for (let i = -n; i <= n; i += step) {
      if (i === 0 || (skip && i % skip === 0)) continue;
      pts.push(i * cell, 0, -e, i * cell, 0, e, -e, 0, i * cell, e, 0, i * cell);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    return new THREE.LineSegments(g, gridMaterial(opacity, e));
  };
  const axis = (pts: number[], color: number) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const l = new THREE.LineSegments(g, gridMaterial(0.55, e));
    l.userData.axis = color;
    return l;
  };
  group.add(lines(1, 5, 0.07), lines(5, 0, 0.15), axis([-e, 0, 0, e, 0, 0], 0xe0524d), axis([0, 0, -e, 0, 0, e], 0x4b86e8));
  return group;
}

/** Kenarlara doğru sönen çizgiler: ızgara ufukta keskin bir kare gibi bitmesin. */
function gridMaterial(opacity: number, extent: number) {
  const m = new THREE.LineBasicMaterial({ transparent: true, opacity, depthWrite: false, toneMapped: false });
  m.onBeforeCompile = (s) => {
    s.uniforms.extent = { value: extent };
    s.vertexShader = s.vertexShader.replace('void main() {', 'varying vec3 vP;\nvoid main() {\n vP = position;');
    s.fragmentShader = s.fragmentShader
      .replace('void main() {', 'varying vec3 vP;\nuniform float extent;\nvoid main() {')
      .replace('#include <opaque_fragment>', 'diffuseColor.a *= 1.0 - smoothstep(0.25, 1.0, length(vP.xz) / extent);\n#include <opaque_fragment>');
  };
  m.customProgramCacheKey = () => 'grid';
  return m;
}
