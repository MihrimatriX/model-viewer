// İki nokta arası ölçümler. Çizgiler modelin önünde çizilir; değerler arayüzde, çizginin ortasında yazılır.
import * as THREE from 'three';

export interface Measurement {
  a: THREE.Vector3;
  b: THREE.Vector3;
}

const COLOR = 0xffb45e;

export class Measures {
  readonly list: Measurement[] = [];
  /** İlk noktası konmuş, ikincisi beklenen ölçüm. */
  start: THREE.Vector3 | null = null;
  hover: THREE.Vector3 | null = null;
  readonly group = new THREE.Group();
  private readonly line = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: COLOR, depthTest: false, transparent: true, toneMapped: false }),
  );
  private readonly dots = new THREE.Points(new THREE.BufferGeometry(), dotMaterial());

  constructor() {
    this.group.userData.helper = true;
    for (const o of [this.line, this.dots]) {
      o.userData.helper = true;
      o.frustumCulled = false;
      o.renderOrder = 20;
      this.group.add(o);
    }
    this.update();
  }

  get empty() {
    return !this.list.length && !this.start;
  }

  /** Nokta ekler; ikinci noktada ölçüm tamamlanır. */
  add(p: THREE.Vector3) {
    if (this.start) {
      if (this.start.distanceTo(p) > 0) this.list.push({ a: this.start, b: p.clone() });
      this.start = null;
    } else this.start = p.clone();
    this.update();
  }

  /** Yarım kalan ölçümü, yoksa son ölçümü siler. */
  undo() {
    if (this.start) this.start = null;
    else this.list.pop();
    this.update();
  }

  clear() {
    this.list.length = 0;
    this.start = this.hover = null;
    this.update();
  }

  update() {
    const lines = this.list.flatMap((m) => [m.a, m.b]);
    if (this.start && this.hover) lines.push(this.start, this.hover);
    const dots = [...lines];
    if (this.start && !this.hover) dots.push(this.start);
    if (!this.start && this.hover) dots.push(this.hover);
    for (const [o, points] of [[this.line, lines], [this.dots, dots]] as const) {
      // Var olan tampon büyümez; nokta sayısı değişince yenisi kurulur.
      if ((o.geometry.attributes.position?.count ?? 0) !== points.length) {
        o.geometry.dispose();
        o.geometry = new THREE.BufferGeometry();
      }
      if (points.length) o.geometry.setFromPoints(points);
      o.visible = points.length > 0;
    }
  }

  dispose() {
    for (const o of [this.line, this.dots]) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  }
}

function dotMaterial() {
  const m = new THREE.PointsMaterial({ color: COLOR, size: 9, sizeAttenuation: false, depthTest: false, transparent: true, toneMapped: false });
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace(
      '#include <opaque_fragment>',
      'float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard; outgoingLight = mix(outgoingLight, vec3(0.08), smoothstep(0.34, 0.4, d)); diffuseColor.a *= 1.0 - smoothstep(0.46, 0.5, d);\n#include <opaque_fragment>',
    );
  };
  m.customProgramCacheKey = () => 'nokta';
  return m;
}
