// Işık ve zemin: ana ışık, ortam haritası, temas gölgesi ve zemin yansıması.
// Karşılaştırmada her modelin kendi düzeni olur; ortam haritaları ortaktır.
import * as THREE from 'three';
import { ENV_LIGHT, Environments, type EnvPreset } from './environment.ts';
import type { Session } from './viewer.ts';

export interface LightOptions {
  env: EnvPreset;
  rotation: number;
  shadow: boolean;
  reflect: boolean;
  /** Yansımanın gücü: koyu zeminde belirgin, açık zeminde silik. */
  strength: number;
}

/** Yansıma modeli ikinci kez çizer; bundan ağır modellerde kapatılır. */
const REFLECT_LIMIT = 4_000_000;
const UP = new THREE.Vector3(0, 1, 0);

export class Lighting {
  readonly key = new THREE.DirectionalLight(0xffffff, 1.5);
  readonly ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.2 }));
  readonly contact: ContactShadow;
  readonly mirror = new FloorMirror();
  readonly environments: Environments;

  constructor(renderer: THREE.WebGLRenderer, environments = new Environments(renderer)) {
    this.environments = environments;
    this.contact = new ContactShadow(renderer);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.radius = 5;
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.receiveShadow = true;
    this.ground.renderOrder = -2;
    for (const o of this.objects) o.userData.helper = true;
  }

  /** Sahneye eklenen, bütün sekmelerin ortak kullandığı nesneler. */
  get objects(): THREE.Object3D[] {
    return [this.key, this.key.target, this.mirror.mesh, this.ground, this.contact.plane];
  }

  apply(session: Session, { env, rotation, shadow, reflect, strength }: LightOptions) {
    const { scene, sphere, box } = session;
    const p = ENV_LIGHT[env];
    scene.environment = this.environments.get(env);
    scene.environmentIntensity = p.ambient;
    scene.environmentRotation.set(0, rotation, 0);
    const r = sphere.radius;
    const dir = new THREE.Vector3(0.55, 1.15, 0.7).normalize().applyAxisAngle(UP, rotation);
    this.key.color.set(p.color);
    this.key.intensity = p.key;
    this.key.position.copy(sphere.center).addScaledVector(dir, r * 4);
    this.key.target.position.copy(sphere.center);
    this.key.castShadow = shadow;
    const cam = this.key.shadow.camera;
    Object.assign(cam, { left: -r * 1.6, right: r * 1.6, top: r * 1.6, bottom: -r * 1.6, near: r * 0.5, far: r * 8 });
    cam.updateProjectionMatrix();
    this.key.shadow.normalBias = r * 0.004;

    const floor = box.min.y - r * 0.0015;
    this.ground.visible = shadow;
    this.ground.scale.setScalar(r * 12);
    this.ground.position.set(sphere.center.x, floor, sphere.center.z);
    this.contact.place(session, floor);
    this.contact.plane.visible = shadow;
    this.mirror.place(session, floor - r * 0.0005, strength);
    this.mirror.mesh.visible = this.reflects(session, reflect);
    session.helpers.add(...this.objects);
  }

  reflects({ stats }: Session, on: boolean) {
    return on && stats.triangles > 0 && stats.triangles < REFLECT_LIMIT;
  }

  dispose() {
    this.contact.dispose();
    this.mirror.dispose();
    this.key.shadow.dispose();
  }
}

// --- Temas gölgesi -------------------------------------------------------------------

/** Zeminin altından yukarı bakan bir kamerayla modelin yere yakın kısmını çizip bulanıklaştırır. */
class ContactShadow {
  readonly plane: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly targets = [0, 1].map(() => new THREE.WebGLRenderTarget(512, 512, { type: THREE.HalfFloatType }));
  readonly depth = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide, blending: THREE.NoBlending });
  private readonly blur = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
    uniforms: { map: { value: null }, step: { value: new THREE.Vector2() } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `uniform sampler2D map; uniform vec2 step; varying vec2 vUv;
      void main(){ float a = 0.0, n = 0.0; for (int i = -8; i <= 8; i++) { float w = exp(-float(i * i) / 32.0); a += texture2D(map, vUv + step * float(i)).a * w; n += w; } gl_FragColor = vec4(0.0, 0.0, 0.0, a / n); }`,
  });
  private readonly quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.blur);

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    this.quad.frustumCulled = false;
    this.depth.onBeforeCompile = (s) => {
      s.fragmentShader = s.fragmentShader.replace(/gl_FragColor = vec4\( vec3\( 1\.0 - fragCoordZ \), opacity \);/, 'gl_FragColor = vec4(0.0, 0.0, 0.0, pow(1.0 - fragCoordZ, 1.6));');
    };
    this.plane = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: this.targets[0].texture, side: THREE.DoubleSide, transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false }),
    );
    this.plane.renderOrder = -1;
  }

  place(s: Session, floor: number) {
    const size = s.box.getSize(new THREE.Vector3());
    // Bulanıklık kenardan taşmasın diye modelden geniş tutulur.
    const pad = Math.max(size.x, size.z) * 0.18;
    const w = size.x + pad * 2;
    const d = size.z + pad * 2;
    const c = s.sphere.center;
    Object.assign(this.camera, { left: -w / 2, right: w / 2, top: d / 2, bottom: -d / 2, near: 0, far: Math.max(size.y * 0.22, s.sphere.radius * 0.02) });
    this.camera.position.set(c.x, s.box.min.y - this.camera.far * 0.01, c.z);
    this.camera.rotation.set(Math.PI / 2, 0, 0);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    this.plane.position.set(c.x, floor + s.sphere.radius * 0.0004, c.z);
    this.plane.rotation.set(-Math.PI / 2, 0, 0);
    this.plane.scale.set(w, -d, 1); // Alttan görülen resim zemine aynalanarak oturur.
    const soft = s.sphere.radius * 0.011;
    this.spread.set(soft / w, soft / d);
  }
  private readonly spread = new THREE.Vector2();

  bake(s: Session) {
    const r = this.renderer;
    const { background, environment } = s.scene;
    const previous = r.getRenderTarget();
    const clear = r.getClearAlpha();
    const shadow = r.shadowMap.needsUpdate;
    s.helpers.visible = false;
    for (const h of s.selectionHelpers) h.visible = false;
    s.scene.background = null;
    s.scene.overrideMaterial = this.depth;
    r.shadowMap.needsUpdate = false;
    r.setClearAlpha(0);
    r.setRenderTarget(this.targets[0]);
    r.clear();
    r.render(s.scene, this.camera);
    s.scene.overrideMaterial = null;
    s.scene.background = background;
    s.scene.environment = environment;
    s.helpers.visible = true;
    for (const h of s.selectionHelpers) h.visible = true;
    // Önce dar, sonra geniş: temas noktasında koyu, dışarı doğru açılan bir geçiş.
    for (const k of [0.6, 1.4]) {
      for (const [from, to, x, y] of [[0, 1, 1, 0], [1, 0, 0, 1]]) {
        this.blur.uniforms.map.value = this.targets[from].texture;
        this.blur.uniforms.step.value.set(this.spread.x * x * k, this.spread.y * y * k);
        r.setRenderTarget(this.targets[to]);
        r.render(this.quad, this.camera);
      }
    }
    r.setRenderTarget(previous);
    r.setClearAlpha(clear);
    r.shadowMap.needsUpdate = shadow;
  }

  dispose() {
    for (const t of this.targets) t.dispose();
    this.depth.dispose();
    this.blur.dispose();
  }
}

// --- Zemin yansıması -------------------------------------------------------------------

/** Cilalı stüdyo zemini: modelin altına, uzaklaştıkça sönen bulanık bir yansıma düşer. */
class FloorMirror {
  readonly mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      uniforms: { image: { value: null }, view: { value: new THREE.Matrix4() }, strength: { value: 0.3 }, reach: { value: 1 }, center: { value: new THREE.Vector3() } },
      vertexShader: 'uniform mat4 view; varying vec4 vP; varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vP = view * w; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `uniform sampler2D image; uniform float strength, reach; uniform vec3 center; varying vec4 vP; varying vec3 vW;
        void main(){
          vec2 p = vP.xy / vP.w; vec4 c = vec4(0.0);
          for (int i = 0; i < 8; i++) { float a = float(i) * 0.785398; c += texture2D(image, p + vec2(cos(a), sin(a)) * 0.0022, 1.0); }
          c /= 8.0;
          float y = normalize(cameraPosition - vW).y;
          float graze = mix(0.55, 1.0, pow(1.0 - clamp(y, 0.0, 1.0), 2.0));
          float fade = 1.0 - smoothstep(0.35, 1.0, length(vW.xz - center.xz) / reach);
          gl_FragColor = vec4(c.rgb / max(c.a, 1e-4), c.a * strength * graze * fade);
        }`,
    }),
  );
  private readonly camera = new THREE.PerspectiveCamera();
  private image: THREE.FramebufferTexture | null = null;

  constructor() {
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.renderOrder = -3;
    this.camera.matrixAutoUpdate = true;
  }

  place({ sphere }: Session, floor: number, strength: number) {
    this.mesh.scale.setScalar(sphere.radius * 6);
    this.mesh.position.set(sphere.center.x, floor, sphere.center.z);
    const u = this.mesh.material.uniforms;
    u.strength.value = strength;
    u.reach.value = sphere.radius * 1.9;
    u.center.value.copy(this.mesh.position);
  }

  /**
   * Zeminin altındaki eş kameradan modeli çizer. Çizim ayrı bir hedefe değil tuvalin köşesine yapılıp kopyalanır:
   * ayrı hedef, her malzemenin gölgelendiricisini ikinci kez derletip açılışı ve ilk kareyi bekletiyordu.
   * Tuval bundan sonra baştan çizildiği için köşede iz kalmaz.
   */
  capture(r: THREE.WebGLRenderer, s: Session, main: THREE.PerspectiveCamera, width: number, height: number) {
    const floor = this.mesh.position.y;
    main.updateMatrixWorld();
    const eye = new THREE.Vector3().setFromMatrixPosition(main.matrixWorld);
    if (!this.mesh.visible || eye.y <= floor) return;
    const flip = (v: THREE.Vector3) => v.setY(2 * floor - v.y);
    const ahead = new THREE.Vector3(0, 0, -1).transformDirection(main.matrixWorld).add(eye);
    const up = new THREE.Vector3(0, 1, 0).transformDirection(main.matrixWorld);
    const cam = this.camera;
    cam.position.copy(flip(eye));
    cam.up.set(up.x, -up.y, up.z);
    cam.lookAt(flip(ahead));
    cam.updateMatrixWorld();
    cam.near = main.near;
    cam.far = main.far;
    cam.projectionMatrix.copy(main.projectionMatrix);
    cam.projectionMatrixInverse.copy(main.projectionMatrixInverse);
    // Yansıma bulanık: yarım çözünürlük yeter.
    const w = Math.max(1, Math.floor(width / 2));
    const h = Math.max(1, Math.floor(height / 2));
    const ratio = r.getPixelRatio();
    const pw = Math.floor(w * ratio);
    const ph = Math.floor(h * ratio);
    if (this.image?.image.width !== pw || this.image.image.height !== ph) {
      this.image?.dispose();
      this.image = new THREE.FramebufferTexture(pw, ph);
      this.image.generateMipmaps = true;
      this.image.minFilter = THREE.LinearMipmapLinearFilter;
      this.image.magFilter = THREE.LinearFilter;
      this.mesh.material.uniforms.image.value = this.image;
    }
    this.mesh.material.uniforms.view.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);

    // Yansımaya yalnızca model girer: arka plan, ızgara ve gölgeler girmez.
    const hidden = [...s.helpers.children, ...s.selectionHelpers].filter((o) => o.visible && !(o as THREE.Light).isLight);
    const { background } = s.scene;
    const color = r.getClearColor(new THREE.Color());
    const alpha = r.getClearAlpha();
    hidden.forEach((o) => (o.visible = false));
    s.scene.background = null;
    r.setClearColor(0x000000, 0);
    r.setScissorTest(true);
    r.setViewport(0, 0, w, h);
    r.setScissor(0, 0, w, h);
    r.render(s.scene, cam);
    r.copyFramebufferToTexture(this.image);
    r.setClearColor(color, alpha);
    s.scene.background = background;
    hidden.forEach((o) => (o.visible = true));
  }

  dispose() {
    this.image?.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
