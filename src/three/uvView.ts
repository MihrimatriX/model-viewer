import * as THREE from 'three';
import type { MaterialEntry } from './materials.ts';
import { uvNames } from './stats.ts';

export interface UvReport {
  channels: number;
  islandsTriangles: number;
  /** 0–1 karesinin dolu oranı ve birden çok yüzeyin bindiği oran. */
  coverage: number;
  overlap: number;
  outside: boolean;
  /** Açılımın tamamı 0–1 yerine başka bir karede duruyorsa o karenin konumu. */
  tile: [number, number] | null;
}

/** UV adalarını, altındaki texture ile birlikte 2B çizer. */
export class UvView {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -10, 10);
  private islands = new THREE.Group();
  private plane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true, depthTest: false }));
  private paper = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ toneMapped: false, depthTest: false }));
  private fill = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.16, depthTest: false, side: THREE.DoubleSide, toneMapped: false });
  private line = new THREE.MeshBasicMaterial({ wireframe: true, transparent: true, opacity: 0.75, depthTest: false, side: THREE.DoubleSide, toneMapped: false });
  private grid = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ transparent: true, depthTest: false, toneMapped: false }));
  private flipped = false;
  private zoom = 1;
  private center = new THREE.Vector2(0.5, 0.5);
  private aspect = 1;
  /** 0–1 dışına taşan adaların altında texture'ın tekrarı. */
  private tiles = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true, opacity: 0.3, depthTest: false, side: THREE.DoubleSide }));
  report: UvReport = { channels: 0, islandsTriangles: 0, coverage: 0, overlap: 0, outside: false, tile: null };

  constructor() {
    this.paper.position.set(0.5, 0.5, 0);
    this.plane.position.set(0.5, 0.5, 0);
    this.paper.renderOrder = 0;
    this.plane.renderOrder = 1;
    this.grid.renderOrder = 2;
    const pts: number[] = [];
    for (let i = 0; i <= 10; i++) pts.push(i / 10, 0, 0, i / 10, 1, 0, 0, i / 10, 0, 1, i / 10, 0);
    for (let i = -4; i <= 5; i++) pts.push(i, -4, 0, i, 5, 0, -4, i, 0, 5, i, 0);
    this.grid.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.tiles.frustumCulled = false;
    this.scene.add(this.paper, this.tiles, this.plane, this.grid, this.islands);
    this.setTheme(true);
  }

  setTheme(dark: boolean) {
    (this.paper.material as THREE.MeshBasicMaterial).color.set(dark ? 0x2b2d30 : 0xf7f8f9);
    (this.grid.material as THREE.LineBasicMaterial).color.set(dark ? 0xffffff : 0x000000);
    (this.grid.material as THREE.LineBasicMaterial).opacity = dark ? 0.09 : 0.1;
    this.fill.color.set(dark ? 0xffa53a : 0xe07800);
    this.line.color.set(dark ? 0xffc27a : 0xa85400);
  }

  show(entry: MaterialEntry | null, channel: number, texture: THREE.Texture | null, showTexture: boolean, flipY: boolean, renderer: THREE.WebGLRenderer) {
    this.clear();
    // glTF'te v ekseni yukarıdan başlar; görüntü her zaman dik dursun.
    this.flipped = !flipY;
    const r: UvReport = { channels: 0, islandsTriangles: 0, coverage: 0, overlap: 0, outside: false, tile: null };
    const parts: { base: THREE.BufferGeometry; pos: Float32Array; ranges: [number, number][]; total: number }[] = [];
    const box = new THREE.Box2();
    const p = new THREE.Vector2();
    for (const mesh of entry?.meshes ?? []) {
      const names = uvNames(mesh.geometry);
      r.channels = Math.max(r.channels, names.length);
      const uv = mesh.geometry.attributes[names[channel]] as THREE.BufferAttribute | undefined;
      if (!uv) continue;
      const pos = new Float32Array(uv.count * 3);
      for (let i = 0; i < uv.count; i++) {
        const u = uv.getX(i);
        const v = uv.getY(i);
        pos[i * 3] = u;
        pos[i * 3 + 1] = this.flipped ? 1 - v : v;
      }
      const base = new THREE.BufferGeometry();
      base.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      base.setIndex(mesh.geometry.index);
      const ranges = Array.isArray(mesh.material) || mesh.geometry.groups.length ? this.groupsFor(mesh, entry!) : null;
      const total = base.index?.count ?? uv.count;
      const list: [number, number][] = ranges ?? [[0, total]];
      for (const [start, count] of list) {
        for (let k = start, end = Math.min(start + count, total); k < end; k++) {
          const i = base.index ? base.index.getX(k) : k;
          box.expandByPoint(p.set(pos[i * 3], pos[i * 3 + 1]));
        }
      }
      parts.push({ base, pos, ranges: list, total });
    }

    // Bütün açılım tek bir komşu karedeyse 0–1'e taşınır: texture tekrarlandığı için görüntü aynıdır.
    const eps = 0.002;
    const tu = Math.floor(box.min.x + eps);
    const tv = Math.floor(box.min.y + eps);
    const single = parts.length > 0 && box.max.x <= tu + 1 + eps && box.max.y <= tv + 1 + eps;
    if (single && (tu || tv)) {
      r.tile = [tu, tv];
      for (const { pos } of parts) {
        for (let i = 0; i < pos.length; i += 3) {
          pos[i] -= tu;
          pos[i + 1] -= tv;
        }
      }
    }
    r.outside = parts.length > 0 && !single;
    this.buildTiles(r.outside ? box : null);

    for (const { base, ranges, total } of parts) {
      for (const [start, count] of ranges) {
        const g = base.clone();
        g.index = base.index;
        g.setDrawRange(start, count);
        r.islandsTriangles += Math.min(count, total) / 3;
        const fill = new THREE.Mesh(g, this.fill);
        const line = new THREE.Mesh(g, this.line);
        fill.renderOrder = 3;
        line.renderOrder = 4;
        fill.frustumCulled = line.frustumCulled = false;
        this.islands.add(fill, line);
      }
    }
    const m = this.plane.material as THREE.MeshBasicMaterial;
    m.map = texture;
    m.needsUpdate = true;
    this.plane.visible = showTexture && !!texture;
    const tm = this.tiles.material as THREE.MeshBasicMaterial;
    tm.map = texture;
    tm.needsUpdate = true;
    this.tiles.visible = this.plane.visible && r.outside;
    this.plane.scale.y = this.flipped ? -1 : 1;
    m.side = THREE.DoubleSide;
    this.fill.opacity = this.plane.visible ? 0.1 : 0.2;
    if (r.channels) Object.assign(r, this.measure(renderer));
    this.report = r;
  }

  private buildTiles(box: THREE.Box2 | null) {
    this.tiles.geometry.dispose();
    this.tiles.geometry = new THREE.BufferGeometry();
    if (!box) return;
    const clamp = (v: number) => THREE.MathUtils.clamp(v, -32, 33);
    const [x0, y0, x1, y1] = [Math.floor(box.min.x), Math.floor(box.min.y), Math.ceil(box.max.x), Math.ceil(box.max.y)].map(clamp);
    const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y0], [x1, y1], [x0, y1]];
    this.tiles.geometry.setAttribute('position', new THREE.Float32BufferAttribute(corners.flatMap(([x, y]) => [x, y, 0]), 3));
    this.tiles.geometry.setAttribute('uv', new THREE.Float32BufferAttribute(corners.flatMap(([x, y]) => [x, this.flipped ? 1 - y : y]), 2));
  }

  /** Çok malzemeli mesh'te yalnızca bu malzemenin yüzeyleri çizilir. */
  private groupsFor(mesh: THREE.Mesh, entry: MaterialEntry): [number, number][] | null {
    const original = (mesh.userData.originalMaterial ?? mesh.material) as THREE.Material | THREE.Material[];
    if (!Array.isArray(original)) return null;
    return mesh.geometry.groups.filter((g) => original[g.materialIndex ?? 0] === entry.material).map((g) => [g.start, g.count]);
  }

  private measure(renderer: THREE.WebGLRenderer): Pick<UvReport, 'coverage' | 'overlap'> {
    const n = 512;
    const rt = new THREE.WebGLRenderTarget(n, n, { depthBuffer: false });
    const cam = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);
    const count = new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(20 / 255, 0, 0, THREE.LinearSRGBColorSpace), side: THREE.DoubleSide, depthTest: false, transparent: true, blending: THREE.AdditiveBlending, toneMapped: false });
    const scene = new THREE.Scene();
    for (const o of this.islands.children as THREE.Mesh[]) {
      if (o.material !== this.fill) continue;
      const m = new THREE.Mesh(o.geometry, count);
      m.frustumCulled = false;
      scene.add(m);
    }
    const prevAlpha = renderer.getClearAlpha();
    const prev = renderer.getRenderTarget();
    renderer.setClearAlpha(0);
    renderer.setRenderTarget(rt);
    renderer.clear();
    renderer.render(scene, cam);
    const px = new Uint8Array(n * n * 4);
    renderer.readRenderTargetPixels(rt, 0, 0, n, n, px);
    renderer.setRenderTarget(prev);
    renderer.setClearAlpha(prevAlpha);
    rt.dispose();
    count.dispose();
    let used = 0;
    let over = 0;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i] > 8) used++;
      if (px[i] > 30) over++;
    }
    return { coverage: used / (n * n), overlap: used ? over / used : 0 };
  }

  reset() {
    this.zoom = 1;
    this.center.set(0.5, 0.5);
  }

  resize(aspect: number) {
    this.aspect = aspect;
  }

  private halfHeight() {
    return (0.56 / this.zoom) * Math.max(1, 1 / this.aspect);
  }

  pan(dx: number, dy: number, height: number) {
    const k = (this.halfHeight() * 2) / height;
    this.center.x -= dx * k;
    this.center.y += dy * k;
  }

  /** İmlecin altındaki nokta sabit kalacak şekilde yakınlaştırır. nx, ny: -1..1 */
  zoomAt(factor: number, nx: number, ny: number) {
    const before = this.halfHeight();
    this.zoom = THREE.MathUtils.clamp(this.zoom * factor, 0.15, 80);
    const d = before - this.halfHeight();
    this.center.x += nx * d * this.aspect;
    this.center.y += ny * d;
  }

  update() {
    const h = this.halfHeight();
    const w = h * this.aspect;
    Object.assign(this.camera, { left: -w, right: w, top: h, bottom: -h });
    this.camera.position.set(this.center.x, this.center.y, 1);
    this.camera.updateProjectionMatrix();
  }

  clear() {
    for (const o of this.islands.children as THREE.Mesh[]) o.geometry.dispose();
    this.islands.clear();
    (this.plane.material as THREE.MeshBasicMaterial).map = null;
    (this.tiles.material as THREE.MeshBasicMaterial).map = null;
  }
}
