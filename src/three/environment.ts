import * as THREE from 'three';
import { tr } from '../i18n.ts';
import { makeCanvas } from './canvas.ts';

export type EnvPreset = 'studio' | 'soft' | 'sun' | 'contrast';

export const ENV_PRESETS: { id: EnvPreset; label: string }[] = [
  { id: 'studio', label: tr('Stüdyo') },
  { id: 'soft', label: tr('Yumuşak') },
  { id: 'sun', label: tr('Gün ışığı') },
  { id: 'contrast', label: tr('Kontrast') },
];

/** Ana ışık şiddeti ve ortam çarpanı. */
export const ENV_LIGHT: Record<EnvPreset, { key: number; ambient: number; color: number }> = {
  studio: { key: 1.25, ambient: 0.72, color: 0xffffff },
  soft: { key: 0.5, ambient: 1.0, color: 0xffffff },
  sun: { key: 3.0, ambient: 0.8, color: 0xfff1dc },
  contrast: { key: 1.1, ambient: 0.9, color: 0xffffff },
};

function sky(top: THREE.ColorRepresentation, horizon: THREE.ColorRepresentation, ground: THREE.ColorRepresentation, gain: number) {
  return new THREE.Mesh(
    new THREE.SphereGeometry(50, 48, 24),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        a: { value: new THREE.Color(top) },
        b: { value: new THREE.Color(horizon) },
        c: { value: new THREE.Color(ground) },
        k: { value: gain },
      },
      vertexShader: 'varying vec3 d; void main(){ d = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader:
        'uniform vec3 a, b, c; uniform float k; varying vec3 d; void main(){ float y = normalize(d).y; vec3 col = y > 0.0 ? mix(b, a, pow(y, 0.55)) : mix(b, c, pow(-y, 0.35)); gl_FragColor = vec4(col * k, 1.0); }',
    }),
  );
}

function panel(x: number, y: number, z: number, w: number, h: number, power: number, color: THREE.ColorRepresentation = 0xffffff) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
  m.position.set(x, y, z);
  m.lookAt(0, 0, 0);
  return m;
}

function buildScene(preset: EnvPreset): THREE.Scene {
  const s = new THREE.Scene();
  if (preset === 'studio') {
    // Fotoğraf stüdyosu: tepede geniş yumuşak kutu, iki yanda uzun şerit, arkada kenar ışığı.
    s.add(
      sky(0xb9bcc2, 0x7d8087, 0x4a4c51, 0.5),
      panel(0, 22, -3, 24, 9, 4.6),
      panel(-24, 9, 7, 7, 26, 3.6),
      panel(24, 11, 3, 6, 26, 3.0),
      panel(6, 8, -26, 30, 5, 2.6),
      panel(0, 7, 28, 22, 6, 1.5),
    );
  }
  if (preset === 'soft') s.add(sky(0xffffff, 0xdfe3e8, 0x8b8d92, 1.15));
  if (preset === 'sun') s.add(sky(0x5f93d6, 0xd9e4ee, 0x6d6353, 1.1), panel(18, 24, 14, 5, 5, 60, 0xfff0d6));
  if (preset === 'contrast') {
    s.add(sky(0x23262b, 0x17191c, 0x0c0d0e, 1), panel(-16, 6, 4, 5, 20, 14), panel(16, 8, -6, 4, 20, 12), panel(0, 18, 2, 14, 7, 5));
  }
  return s;
}

/** Ortam haritaları dosya gerektirmeden üretilir ve ilk kullanımda önbelleğe alınır. */
export class Environments {
  private cache = new Map<EnvPreset, THREE.Texture>();
  private pmrem: THREE.PMREMGenerator;

  constructor(renderer: THREE.WebGLRenderer) {
    this.pmrem = new THREE.PMREMGenerator(renderer);
  }

  get(preset: EnvPreset): THREE.Texture {
    let t = this.cache.get(preset);
    if (!t) {
      const scene = buildScene(preset);
      t = this.pmrem.fromScene(scene, 0.03).texture;
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        (m.material as THREE.Material | undefined)?.dispose?.();
      });
      this.cache.set(preset, t);
    }
    return t;
  }
}

/** Modelin arkasında aydınlanan, kenarlara doğru koyulaşan fon. Bantlaşmasın diye hafif grenlidir. */
export function backdropTexture(center: string, edge: string): THREE.Texture {
  const c = makeCanvas(640, 640);
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(c.width * 0.5, c.height * 0.44, 0, c.width * 0.5, c.height * 0.5, c.width * 0.72);
  grad.addColorStop(0, center);
  grad.addColorStop(1, edge);
  g.fillStyle = grad;
  g.fillRect(0, 0, c.width, c.height);
  const img = g.getImageData(0, 0, c.width, c.height);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 2.4;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Harf ve sayılı UV kontrol deseni: gerilme, ayna ve yön hataları okunabilir. */
export function checkerTexture(flipY: boolean): THREE.Texture {
  const n = 8;
  const cell = 128;
  const c = makeCanvas(n * cell, n * cell);
  const g = c.getContext('2d')!;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const hue = (x / n) * 320;
      const light = (x + y) % 2 ? 74 - y * 2.5 : 48 - y * 2;
      g.fillStyle = `hsl(${hue} 46% ${light}%)`;
      g.fillRect(x * cell, y * cell, cell, cell);
      g.fillStyle = (x + y) % 2 ? 'rgba(0,0,0,.62)' : 'rgba(255,255,255,.88)';
      g.font = `600 ${cell * 0.4}px "Segoe UI", sans-serif`;
      g.fillText(`${'ABCDEFGH'[x]}${n - y}`, (x + 0.5) * cell, (y + 0.52) * cell);
    }
  }
  g.strokeStyle = 'rgba(0,0,0,.35)';
  g.lineWidth = 2;
  for (let i = 0; i <= n; i++) {
    g.strokeRect(-2, i * cell, c.width + 4, 0);
    g.strokeRect(i * cell, -2, 0, c.height + 4);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.flipY = flipY;
  t.anisotropy = 8;
  return t;
}
