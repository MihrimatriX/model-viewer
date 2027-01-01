import * as THREE from 'three';
import { tr } from '../i18n.ts';
import { checkerTexture } from './environment.ts';
import { uvNames } from './stats.ts';

export type ShadeMode = 'textured' | 'solid' | 'wire' | 'uv' | 'normals' | 'faces' | 'channel';
export type Channel = 'map' | 'normalMap' | 'roughnessMap' | 'metalnessMap' | 'aoMap' | 'emissiveMap' | 'alphaMap';

export const CHANNELS: { id: Channel; label: string }[] = [
  { id: 'map', label: tr('Renk (ışıksız)') },
  { id: 'normalMap', label: 'Normal' },
  { id: 'roughnessMap', label: 'Roughness' },
  { id: 'metalnessMap', label: 'Metallic' },
  { id: 'aoMap', label: 'Ambient occlusion' },
  { id: 'emissiveMap', label: 'Emissive' },
  { id: 'alphaMap', label: tr('Opaklık') },
];

const offset = { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 };

/** Görünüm modlarının geçici malzemeleri. Modelin kendi malzemelerine dokunulmaz. */
export class Shading {
  private solid = new THREE.MeshStandardMaterial({ color: 0xa9acb2, roughness: 0.62, metalness: 0, side: THREE.DoubleSide, ...offset });
  private wire = new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true, transparent: true, opacity: 0.5, toneMapped: false });
  private normals = new THREE.MeshNormalMaterial({ side: THREE.DoubleSide, ...offset });
  private noUv = new THREE.MeshStandardMaterial({ color: 0x8d3b46, roughness: 0.9, side: THREE.DoubleSide, ...offset });
  private faces = new THREE.MeshStandardMaterial({ roughness: 0.7, side: THREE.DoubleSide, ...offset });
  private checkers = new Map<string, THREE.MeshStandardMaterial>();
  private channels = new WeakMap<THREE.Material, Map<Channel, THREE.Material>>();
  /** Yüzeyin üstüne ikinci geçişte çizilen kenarlar. */
  readonly overlay = new THREE.MeshBasicMaterial({ color: 0x000000, wireframe: true, transparent: true, opacity: 0.55, depthWrite: false, toneMapped: false });

  constructor() {
    this.faces.onBeforeCompile = (s) => {
      s.fragmentShader = s.fragmentShader.replace(
        '#include <color_fragment>',
        '#include <color_fragment>\n diffuseColor.rgb = gl_FrontFacing ? vec3(0.16, 0.30, 0.55) : vec3(0.72, 0.05, 0.04);',
      );
    };
    this.faces.customProgramCacheKey = () => 'faces';
  }

  setTheme(dark: boolean) {
    this.wire.color.set(dark ? 0xe6e8ec : 0x1c1d20);
  }

  overlayFor(mode: ShadeMode) {
    const light = mode === 'textured' || mode === 'channel';
    this.overlay.color.set(light ? 0x8fe3ff : 0x000000);
    this.overlay.opacity = light ? 0.42 : 0.5;
    return this.overlay;
  }

  /** Modun gerektirdiği malzemeyi verir; 'textured' için özgün malzeme döner. */
  materialFor(mesh: THREE.Mesh, original: THREE.Material | THREE.Material[], mode: ShadeMode, channel: Channel, uvIndex: number, flipY: boolean) {
    switch (mode) {
      case 'textured':
        return original;
      case 'solid':
        return this.solid;
      case 'wire':
        return this.wire;
      case 'normals':
        return this.normals;
      case 'faces':
        return this.faces;
      case 'uv': {
        const count = uvNames(mesh.geometry).length;
        return count ? this.checker(Math.min(uvIndex, count - 1), flipY) : this.noUv;
      }
      case 'channel':
        return Array.isArray(original) ? original.map((m) => this.channelOf(m, channel)) : this.channelOf(original, channel);
    }
  }

  private checker(index: number, flipY: boolean) {
    const key = `${index}|${flipY}`;
    let m = this.checkers.get(key);
    if (!m) {
      const map = checkerTexture(flipY);
      map.channel = index;
      m = new THREE.MeshStandardMaterial({ map, roughness: 0.75, side: THREE.DoubleSide, ...offset });
      this.checkers.set(key, m);
    }
    return m;
  }

  private channelOf(src: THREE.Material, channel: Channel): THREE.Material {
    let perMaterial = this.channels.get(src);
    if (!perMaterial) this.channels.set(src, (perMaterial = new Map()));
    const std = src as THREE.MeshStandardMaterial;
    const tex = (std[channel] as THREE.Texture | null | undefined) ?? null;
    const cached = perMaterial.get(channel) as THREE.MeshBasicMaterial | undefined;
    if (cached && cached.map === tex && cached.userData.version === src.version) return cached;
    cached?.dispose();

    const m = new THREE.MeshBasicMaterial({ map: tex, side: src.side, toneMapped: false, ...offset });
    m.userData.version = src.version;
    if (channel === 'map') {
      m.color.copy(std.color ?? new THREE.Color(1, 1, 1));
      m.vertexColors = src.vertexColors;
      m.alphaTest = src.alphaTest;
      m.transparent = src.transparent;
      m.opacity = src.opacity;
      m.alphaMap = std.alphaMap ?? null;
    } else if (channel === 'emissiveMap') {
      m.color.copy(std.emissive ?? new THREE.Color(0));
    } else if (tex) {
      // Veri kanalları ham değeriyle görünsün (sRGB dönüşümü geri alınır).
      const pick = { normalMap: 't.rgb', roughnessMap: 'vec3(t.g)', metalnessMap: 'vec3(t.b)', aoMap: 'vec3(t.r)', alphaMap: 'vec3(t.g)' }[channel];
      m.onBeforeCompile = (s) => {
        s.fragmentShader = s.fragmentShader.replace(
          '#include <map_fragment>',
          `vec4 t = texture2D(map, vMapUv); diffuseColor.rgb = pow(${pick}, vec3(2.2));`,
        );
      };
      m.customProgramCacheKey = () => `channel-${channel}`;
    } else {
      // Texture yoksa malzemenin sabit değeri gösterilir.
      const v = { normalMap: -1, roughnessMap: std.roughness ?? 1, metalnessMap: std.metalness ?? 0, aoMap: 1, alphaMap: src.opacity }[channel];
      if (v < 0) m.color.setRGB(0.5, 0.5, 1, THREE.SRGBColorSpace);
      else m.color.setRGB(v, v, v, THREE.SRGBColorSpace);
    }
    perMaterial.set(channel, m);
    return m;
  }
}
