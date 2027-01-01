import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { pick, type Hit } from './blocks.ts';
import { backdropTexture, type EnvPreset } from './environment.ts';
import { Lighting, type LightOptions } from './lighting.ts';
import { loadModel, type LoadedModel, type LoadOptions } from './load.ts';
import { isHelper, isMesh, listOf, meshesOf, texturesOf, type MaterialEntry } from './materials.ts';
import { centerIn, corners, fitDistance, outline } from './frame.ts';
import { Measures } from './measure.ts';
import { upRotation, type Up } from './orient.ts';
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
  reflect: boolean;
  skeleton: boolean;
  bounds: boolean;
  env: EnvPreset;
  envRotation: number;
  exposure: number;
  backdrop: Backdrop;
  ortho: boolean;
  autoRotate: boolean;
}

/** Kesit düzlemi: eksen, modelin içindeki konumu (0–1) ve hangi tarafın kalacağı. */
export interface Section {
  axis: 'x' | 'y' | 'z';
  at: number;
  flip: boolean;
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
  /** Model hangi en-boy oranına göre ekrana sığdırıldı; kullanıcı kamerayı oynattıysa 0. */
  fitted = 0;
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
  readonly measures = new Measures();
  private hidden: THREE.Object3D[] = [];

  readonly model: LoadedModel;

  constructor(model: LoadedModel) {
    this.model = model;
    this.scene.add(model.root, this.helpers);
    this.helpers.add(this.measures.group);
    for (const mesh of meshesOf(model.content)) mesh.userData.originalMaterial = mesh.material;
    model.root.quaternion.copy(upRotation(model.up));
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

  private outer: THREE.Vector3[] | null = null;
  /** Ekrana sığdırmada kullanılan uç noktalar. Hareketli modelde o anki duruş yanıltır, kutu kullanılır. */
  get extremes(): THREE.Vector3[] {
    const s = this.stats;
    const still = !s.skinned && !s.clips && !s.points && !s.lines && !meshesOf(this.model.content).some((m) => (m as THREE.InstancedMesh).isInstancedMesh);
    return (this.outer ??= still ? outline(this.model.root, this.box) : corners(this.box));
  }

  measure() {
    this.outer = null;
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

  setUp(up: Up) {
    this.model.up = up;
    this.model.upOrigin = 'manual';
    this.model.root.quaternion.copy(upRotation(up));
    this.measures.clear();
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

  /** İşi, animasyon hiç oynamamış gibi modelin özgün duruşunda yapar; sonra kaldığı yerden sürer. */
  atRest<T>(work: () => T): T {
    const { action, mixer } = this;
    if (!action) return work();
    const { time, paused } = action;
    action.stop();
    try {
      return work();
    } finally {
      action.play();
      Object.assign(action, { time, paused });
      mixer.update(0);
    }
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
    this.measures.dispose();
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
export function moves(clip: THREE.AnimationClip): boolean {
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
  /** Ölçüm eklendi ya da silindi. */
  measure?: () => void;
  contextLost?: () => void;
}

export function createRenderer(canvas: HTMLCanvasElement | OffscreenCanvas): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.NeutralToneMapping; // Texture renklerini en az bozan eşleme.
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  // Açıkken three.js her gölgelendiricinin derlenmesini arayüzü durdurarak bekler.
  renderer.debug.checkShaderErrors = import.meta.env.DEV;
  return renderer;
}

const BACKDROPS = {
  dark: ['#4a4c52', '#17181a'],
  mid: ['#9da0a6', '#54575d'],
  light: ['#ffffff', '#cfd2d7'],
} as const;

export class Viewer {
  readonly renderer: THREE.WebGLRenderer;
  readonly uv = new UvView();
  readonly controls: OrbitControls;
  private readonly persp = new THREE.PerspectiveCamera(35, 1, 0.01, 1000);
  private readonly orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 1000);
  private readonly lighting: Lighting;
  /** Karşılaştırmada yanda duran model ve ışığı. */
  private other: Session | null = null;
  private otherLight: Lighting | null = null;
  private trueScale = false;
  private section: Section | null = null;
  private readonly plane = new THREE.Plane();
  private readonly frame3 = makeOutline();
  measuring = false;
  private readonly shading = new Shading();
  private readonly backgrounds = new Map<string, THREE.Texture>();
  private session: Session | null = null;
  private settings: ViewSettings;
  private dark = true;
  private sceneRect: Rect = { x: 0, y: 0, width: 1, height: 1 };
  private uvRect: Rect | null = null;
  private dirty = true;
  private shadowDirty = true;
  private last = 0;
  private running = false;
  /** Sönümleme bittikten sonra döngü birkaç kare daha sürer. */
  private settle = 0;
  private preparing: Session | null = null;
  private readonly plain = new THREE.MeshBasicMaterial();
  private readonly warmMaterials: THREE.Material[] = [];
  private lastHit: { x: number; y: number; hit: Hit | null } | null = null;
  /** Her çizimden sonra çağrılır: yön göstergesi ve ölçüm yazıları kamerayı izler. */
  readonly onDraw = new Set<(camera: THREE.Camera) => void>();
  private tween: { from: THREE.Vector3; to: THREE.Vector3; fromT: THREE.Vector3; toT: THREE.Vector3; fromH: number; toH: number; t: number } | null = null;
  private highlight = new THREE.MeshBasicMaterial({ color: 0xff9d2e, transparent: true, opacity: 0.22, depthWrite: false, toneMapped: false });
  readonly events: ViewerEvents = {};
  private readonly canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement, surface: HTMLElement, settings: ViewSettings) {
    this.canvas = canvas;
    this.settings = settings;
    this.renderer = createRenderer(canvas);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.localClippingEnabled = true;
    this.lighting = new Lighting(this.renderer);
    this.controls = new OrbitControls(this.persp, surface);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.zoomToCursor = true;
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
    this.controls.addEventListener('start', () => {
      this.tween = null;
      if (this.session) this.session.fitted = 0;
    });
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
    this.shadowDirty = true;
    this.invalidate();
  };

  /** Modeli ekrana alır. İlk kez gösteriliyorsa, arayüzü dondurmadan ekran kartına yüklenene kadar bekler. */
  async setActive(session: Session | null): Promise<void> {
    if (this.session) this.saveCamera(this.session);
    if (this.session !== session) this.setSection(null);
    this.session = session;
    this.preparing = null;
    this.tween = null;
    if (session) {
      this.adopt(session);
      if (session.framed) {
        this.restoreCamera(session);
        this.refit();
      } else {
        this.view('home', false);
        session.framed = true;
      }
      this.refresh();
      if (!session.warm) await this.prepare(session);
    }
    this.invalidateScene();
  }

  private adopt(session: Session) {
    session.model.textures.onChange = () => {
      this.applyShading(session);
      this.invalidateScene();
    };
    const max = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    for (const { material } of session.model.materials) for (const t of texturesOf(material)) t.anisotropy = max;
  }

  /** İkinci modeli yana koyar (null: tek modele döner). Kamera ikisinde birlikte hareket eder. */
  async setCompare(session: Session | null): Promise<void> {
    if (session === this.session) session = null;
    if (this.other === session) return;
    this.other = session;
    this.controls.zoomToCursor = !session;
    this.applyAspect();
    if (session) {
      this.setSection(null);
      this.otherLight ??= new Lighting(this.renderer, this.lighting.environments);
      this.adopt(session);
      this.refresh();
      if (!session.warm) await this.prepare(session);
    }
    if (this.session) this.view('home', false);
    this.invalidateScene();
  }

  /** Karşılaştırmada modeller gerçek boyutlarıyla mı, yoksa ekranı aynı doldurarak mı dursun? */
  setTrueScale(on: boolean) {
    this.trueScale = on;
    if (this.other) this.fit();
  }

  /** Modelin ölçeği değişti: yalnızca iki model kendi ölçüsünde yan yana duruyorsa görüntüyü etkiler. */
  rescaled() {
    if (this.other && this.trueScale) this.fit();
  }

  /** Ekrandaki modeller, ışıkları ve yerleri. */
  private panes(): { s: Session; light: Lighting; rect: Rect }[] {
    if (!this.session) return [];
    const r = this.sceneRect;
    if (!this.other) return [{ s: this.session, light: this.lighting, rect: r }];
    const width = Math.floor(r.width / 2);
    return [
      { s: this.session, light: this.lighting, rect: { ...r, width } },
      { s: this.other, light: this.otherLight!, rect: { ...r, x: r.x + r.width - width, width } },
    ];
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
    for (const m of [this.lighting.mirror.mesh.material, this.lighting.contact.plane.material]) scene.add(new THREE.Mesh(ground.geometry, m));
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
    this.renderer.setRenderTarget(null);
    this.renderer.render(scene, camera); // Gölge ve arka plan programları yalnızca gerçek çizimde derlenir.
  }

  private async prepare(s: Session) {
    this.preparing = s;
    const current = () => this.preparing === s && (this.session === s || this.other === s);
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
    if (!this.session) return;
    const o = this.settings;
    this.renderer.toneMappingExposure = o.exposure;
    const dark = this.backdropIsDark();
    this.shading.setTheme(dark);
    const light: LightOptions = { env: o.env, rotation: o.envRotation, shadow: o.shadow, reflect: o.reflect, strength: dark ? 0.32 : 0.2 };
    for (const { s, light: l } of this.panes()) {
      l.apply(s, light);
      s.scene.background = this.background();
      this.applyShading(s);
      this.applyHelpers(s);
    }
    this.invalidateScene();
  }

  private background() {
    const key = this.settings.backdrop === 'auto' ? (this.dark ? 'dark' : 'light') : this.settings.backdrop;
    let t = this.backgrounds.get(key);
    if (!t) this.backgrounds.set(key, (t = backdropTexture(BACKDROPS[key][0], BACKDROPS[key][1])));
    return t;
  }

  private applyShading(s: Session) {
    const { mode, channel, uvChannel } = this.settings;
    for (const mesh of meshesOf(s.model.content)) {
      mesh.material = this.shading.materialFor(mesh, mesh.userData.originalMaterial, mode, channel, uvChannel, s.model.textures.flipY);
    }
    if (s === this.session) this.applySection(s);
  }

  // --- Kesit -------------------------------------------------------------------

  setSection(section: Section | null) {
    if (!section && !this.section) return;
    this.section = section;
    if (this.session) this.applySection(this.session);
    this.invalidateScene(); // Atılan tarafın gölgesi de gitsin.
  }

  private applySection(s: Session) {
    const { section, plane } = this;
    if (section) {
      const axis = 'xyz'.indexOf(section.axis);
      const from = s.box.min.getComponent(axis);
      const to = s.box.max.getComponent(axis);
      const sign = section.flip ? 1 : -1;
      // Uçlarda düzlem modelin yüzeyiyle çakışıp titremesin.
      const at = from + (to - from) * (section.at * 1.004 - 0.002);
      plane.normal.set(0, 0, 0).setComponent(axis, sign);
      plane.constant = -sign * at;
      placeOutline(this.frame3, s.box, axis, at);
      s.helpers.add(this.frame3);
    } else this.frame3.removeFromParent();
    const planes = section ? [plane] : null;
    const set = (m: THREE.Material) => Object.assign(m, { clippingPlanes: planes, clipShadows: true });
    for (const mesh of meshesOf(s.model.content)) listOf(mesh.material).forEach(set);
    set(this.highlight);
    set(this.shading.overlay);
    set(this.lighting.contact.depth);
  }

  private applyHelpers(s: Session) {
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

  /** Modelin duruşu değişti: ızgara, zemin ve sınırlar yeniden kurulur. */
  rebuildGround() {
    this.setSection(null);
    if (this.session?.bounds) {
      this.session.helpers.remove(this.session.bounds);
      this.session.bounds = null;
    }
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
    const point = new THREE.Vector2();
    /** Karşılaştırmada yalnızca soldaki (etkin) model tıklanır. */
    const inside = (e: MouseEvent) => !this.other || e.clientX - surface.getBoundingClientRect().left < this.panes()[0].rect.width;
    const hit = (e: MouseEvent) => {
      const s = this.session;
      if (!s || this.preparing || !inside(e)) return null;
      // Çift tıklama aynı noktayı üç kez sorar; kamera kıpırdamadıysa yanıt aynıdır.
      const known = this.lastHit;
      if (known && known.x === e.clientX && known.y === e.clientY) return known.hit;
      const r = surface.getBoundingClientRect();
      point.set(((e.clientX - r.left) / this.panes()[0].rect.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(point, this.camera);
      const targets = meshesOf(s.model.content).filter((m) => {
        for (let o: THREE.Object3D | null = m; o; o = o.parent) if (!o.visible) return false;
        return true;
      });
      const found = pick(targets, ray, this.section && this.plane);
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
      if (moved > 4 || !inside(e)) return;
      const h = hit(e);
      if (this.measuring) {
        if (!h) return;
        this.session!.measures.hover = null;
        this.session!.measures.add(this.snap(h, e, surface));
        this.events.measure?.();
        return this.invalidate();
      }
      this.events.select?.(h?.object ?? null);
    });
    // Ölçerken imlecin altındaki nokta önceden gösterilir; kare başına en çok bir kez aranır.
    let pending: PointerEvent | null = null;
    surface.addEventListener('pointermove', (e) => {
      if (!this.measuring || e.buttons) return;
      if (!pending) {
        requestAnimationFrame(() => {
          const last = pending!;
          pending = null;
          const m = this.session?.measures;
          if (!m || !this.measuring) return;
          const h = hit(last);
          if (!h && !m.hover) return;
          m.hover = h ? this.snap(h, last, surface) : null;
          m.update();
          this.events.measure?.();
          this.dirty = true;
          this.wake();
        });
      }
      pending = e;
    });
    surface.addEventListener('dblclick', (e) => {
      if (this.measuring || !inside(e)) return;
      const h = hit(e);
      if (!h) return this.fit();
      // Çift tıklanan nokta dönüş merkezi olur.
      this.moveTo(this.controls.object.position.clone().add(h.point).sub(this.controls.target), h.point);
    });
  }

  /** İmlece yakın bir köşe varsa ölçüm noktası ona oturur. */
  private snap(h: Hit, e: MouseEvent, surface: HTMLElement): THREE.Vector3 {
    const r = surface.getBoundingClientRect();
    const width = this.panes()[0].rect.width;
    const v = new THREE.Vector3();
    let best = h.point;
    let near = 11;
    for (const c of h.corners) {
      v.copy(c).project(this.camera);
      const d = Math.hypot(((v.x + 1) / 2) * width - (e.clientX - r.left), ((1 - v.y) / 2) * r.height - (e.clientY - r.top));
      if (d < near) {
        near = d;
        best = c;
      }
    }
    return best;
  }

  setMeasuring(on: boolean) {
    this.measuring = on;
    const m = this.session?.measures;
    if (!m) return;
    m.hover = null;
    if (!on) m.start = null;
    m.update();
    this.invalidate();
  }

  /** Dünya noktasının sahne alanındaki yeri (piksel); kameranın arkasındaysa null. */
  project(p: THREE.Vector3): { x: number; y: number } | null {
    const pane = this.panes()[0];
    if (!pane) return null;
    const v = p.clone().project(this.camera);
    return v.z > 1 ? null : { x: ((v.x + 1) / 2) * pane.rect.width, y: ((1 - v.y) / 2) * pane.rect.height };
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

  private get aspect() {
    return (this.sceneRect.width / (this.other ? 2 : 1)) / this.sceneRect.height;
  }

  private applyAspect() {
    this.persp.aspect = this.aspect;
    this.persp.updateProjectionMatrix();
    this.setOrthoHeight(this.orthoCam.top);
  }

  private setOrthoHeight(h: number) {
    const a = this.aspect;
    Object.assign(this.orthoCam, { top: h, bottom: -h, left: -h * a, right: h * a });
    this.orthoCam.updateProjectionMatrix();
  }

  view(preset: ViewPreset, animate = true) {
    const s = this.session;
    if (!s) return;
    this.aim(this.framePoints(s), s.box.getCenter(new THREE.Vector3()), new THREE.Vector3(...DIRECTIONS[preset]), animate);
    s.fitted = this.aspect;
  }

  /** Yan panel açılıp alan daralınca, kamerasına dokunulmamış model yeniden sığdırılır. */
  private refit() {
    const s = this.session;
    if (!s?.fitted || Math.abs(s.fitted - this.aspect) < 1e-3) return;
    const w = this.tween;
    const direction = w ? w.to.clone().sub(w.toT) : this.controls.object.position.clone().sub(this.controls.target);
    this.tween = null;
    this.aim(this.framePoints(s), s.box.getCenter(new THREE.Vector3()), direction, false);
    s.fitted = this.aspect;
  }

  /** Seçili nesneyi, seçim yoksa modelin tamamını ekrana sığdırır. */
  fit() {
    const s = this.session;
    if (!s) return;
    const box = s.selected ? new THREE.Box3().setFromObject(s.selected) : s.box;
    const whole = !s.selected || box.isEmpty();
    const direction = this.controls.object.position.clone().sub(this.controls.target);
    this.aim(whole ? this.framePoints(s) : corners(box), (whole ? s.box : box).getCenter(new THREE.Vector3()), direction, true);
    s.fitted = whole ? this.aspect : 0;
  }

  private aim(points: THREE.Vector3[], middle: THREE.Vector3, direction: THREE.Vector3, animate: boolean) {
    this.controls.object = this.camera;
    const dir = direction.normalize();
    const tan = Math.tan(THREE.MathUtils.degToRad(this.persp.fov / 2));
    const center = this.camera === this.orthoCam ? middle : centerIn(points, middle, dir, tan, this.aspect);
    const fit = fitDistance(points, center, dir, tan, this.aspect);
    const margin = 1.16;
    const { half } = fit;
    let dist = fit.distance * margin;
    if (this.camera === this.orthoCam) dist = Math.max(dist, Math.max(...points.map((p) => p.distanceTo(center))) * 3);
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
    this.applyAspect();
    this.refit();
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
    this.bakeShadows();
    this.captureReflections();
    r.setScissorTest(true);
    for (const pane of this.panes()) {
      this.viewport(pane.rect);
      this.renderScene(pane.s);
    }
    if (this.uvRect) {
      this.viewport(this.uvRect);
      r.setClearColor(this.dark ? 0x1f2022 : 0xe3e5e8, 1);
      r.clear();
      this.uv.update();
      r.render(this.uv.scene, this.uv.camera);
    }
    r.setScissorTest(false);
    for (const fn of this.onDraw) fn(this.controls.object);
  }

  /** Gölgeler yalnızca model kıpırdayınca yenilenir; kamera hareketi onları değiştirmez. */
  private bakeShadows() {
    if (!this.shadowDirty) return;
    this.shadowDirty = false;
    if (!this.settings.shadow) return;
    for (const { s, light } of this.panes()) {
      light.key.shadow.needsUpdate = true;
      // Oynayan ağır modelde temas gölgesi için ikinci bir geçiş yapılmaz.
      if (!s.playing || s.stats.triangles < 1_500_000) light.contact.bake(s);
    }
    this.renderer.shadowMap.needsUpdate = true;
  }

  /** Yandaki modelin boy oranı ve iki modelde birbirine denk gelen noktalar: gerçek boyda zemin, değilse merkez. */
  private pairing(a: Session, b: Session) {
    const real = this.trueScale && a.model.unit && b.model.unit;
    const anchor = ({ sphere, box }: Session) => (real ? sphere.center.clone().setY(box.min.y) : sphere.center);
    return { k: real ? a.model.unit! / b.model.unit! : b.sphere.radius / a.sphere.radius, from: anchor(a), to: anchor(b) };
  }

  /** Ekrana sığması gereken noktalar; karşılaştırmada yandaki model de hesaba katılır. */
  private framePoints(s: Session): THREE.Vector3[] {
    if (!this.other) return s.extremes;
    const { k, from, to } = this.pairing(s, this.other);
    return [...s.extremes, ...this.other.extremes.map((p) => p.clone().sub(to).divideScalar(k).add(from))];
  }

  /** Yandaki modelin kamerası: aynı yön, kendi merkezi ve boyu. */
  private cameraFor(s: Session): THREE.PerspectiveCamera | THREE.OrthographicCamera {
    const main = this.camera;
    const a = this.session!;
    if (s === a) return main;
    const { k, from, to } = this.pairing(a, s);
    const cam = main.clone();
    cam.position.copy(main.position).sub(from).multiplyScalar(k).add(to);
    if (cam instanceof THREE.OrthographicCamera) for (const e of ['left', 'right', 'top', 'bottom'] as const) cam[e] *= k;
    return cam;
  }

  /** Yansımalar asıl çizimden önce, hepsi birden hazırlanır: tuvalin köşesini kullanırlar. */
  private captureReflections() {
    for (const { s, light, rect } of this.panes()) {
      // Yansıma perspektif kameraya göre hesaplanır; kesitte ise yarım modelin altını göstermesi yanıltır.
      light.mirror.mesh.visible = !this.settings.ortho && !this.section && light.reflects(s, this.settings.reflect);
      const cam = this.sceneCamera(s);
      if (cam instanceof THREE.PerspectiveCamera) light.mirror.capture(this.renderer, s, cam, rect.width, rect.height);
    }
  }

  /** Modele göre yakın ve uzak sınırları ayarlanmış kamera. */
  private sceneCamera(s: Session) {
    const cam = this.cameraFor(s);
    const d = cam.position.distanceTo(s.sphere.center);
    const reach = s.sphere.radius;
    cam.near = this.settings.ortho ? -reach * 20 : Math.max(d - reach * 1.8, d * 0.002, reach * 1e-4);
    cam.far = d + reach * 24;
    cam.updateProjectionMatrix();
    return cam;
  }

  private renderScene(s: Session) {
    const cam = this.sceneCamera(s);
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
    this.bakeShadows();
    this.captureReflections();
    const panes = this.panes();
    r.setScissorTest(true);
    for (const { s: x, light, rect } of panes) {
      if (transparent) {
        x.scene.background = null;
        r.setClearColor(0x000000, 0);
        for (const o of [x.grid, light.ground, light.mirror.mesh, light.contact.plane]) if (o) o.visible = false;
      }
      this.viewport({ ...rect, x: rect.x - this.sceneRect.x, y: 0 });
      this.renderScene(x);
    }
    r.setScissorTest(false);
    const blob = new Promise<Blob | null>((ok) => this.canvas.toBlob(ok, 'image/png'));
    for (const { s: x } of panes) x.scene.background = bg;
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
    if (this.other === s) void this.setCompare(null);
    if (this.preparing === s) this.preparing = null;
    // Işık ve zemin sekmeler arasında ortaktır; kapanan sahneyle birlikte silinmesin.
    for (const l of [this.lighting, this.otherLight]) {
      for (const o of l?.objects ?? []) if (o.parent === s.helpers) o.removeFromParent();
    }
    if (this.frame3.parent === s.helpers) this.frame3.removeFromParent();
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

/** Kesit düzleminin modelin sınırlarındaki çerçevesi. */
function makeOutline() {
  const g = new THREE.BufferGeometry().setFromPoints([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => new THREE.Vector3(x / 2, y / 2, 0)));
  const o = new THREE.LineLoop(g, new THREE.LineBasicMaterial({ color: 0xff9d2e, transparent: true, opacity: 0.9, toneMapped: false }));
  o.userData.helper = true;
  return o;
}

function placeOutline(o: THREE.Object3D, box: THREE.Box3, axis: number, at: number) {
  const size = box.getSize(new THREE.Vector3()).multiplyScalar(1.06);
  box.getCenter(o.position).setComponent(axis, at);
  o.rotation.set(axis === 1 ? Math.PI / 2 : 0, axis === 0 ? Math.PI / 2 : 0, 0);
  o.scale.set(axis === 0 ? size.z : size.x, axis === 1 ? size.z : size.y, 1);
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
