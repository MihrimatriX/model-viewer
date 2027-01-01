import * as THREE from 'three';
import { TGALoader } from 'three/examples/jsm/loaders/TGALoader.js';
import { DDSLoader } from 'three/examples/jsm/loaders/DDSLoader.js';
import { TIFFLoader } from 'three/examples/jsm/loaders/TIFFLoader.js';
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { readPsd } from 'ag-psd';
import { tr } from '../i18n.ts';
import { assetPath, assetUrl, isAbsolute } from './assets.ts';
import { baseName, findReferenced, type Packed } from './textureMatch.ts';

export type TextureOrigin = 'embedded' | 'file' | 'found' | 'auto' | 'manual';

export interface TextureInfo {
  name: string;
  path: string | null;
  origin: TextureOrigin;
  format: string;
  bytes: number;
  /** Gömülü görselin özgün hali: dışa aktarırken yeniden sıkıştırıp kalite kaybetmemek için. */
  blob?: Blob;
}

/** glTF'in olduğu gibi taşıyabildiği görsel biçimleri. */
export const PORTABLE: Record<string, string> = { PNG: 'image/png', JPEG: 'image/jpeg', WEBP: 'image/webp' };

/** Bir modelin texture'larının nereden geldiğini, eksiklerini ve yüklenme durumunu izler. */
export class TextureContext {
  readonly info = new Map<THREE.Texture, TextureInfo>();
  readonly missing = new Set<string>();
  readonly unreadable = new Set<string>();
  readonly targets: THREE.WebGLRenderTarget[] = [];
  private pending = new Set<Promise<unknown>>();
  images: string[] = [];
  /** Texture sonradan bağlandığında ekranın yenilenmesi için. */
  onChange?: () => void;
  flipY = true;
  readonly renderer: THREE.WebGLRenderer;
  readonly ktx2: KTX2Loader;

  constructor(renderer: THREE.WebGLRenderer, ktx2: KTX2Loader) {
    this.renderer = renderer;
    this.ktx2 = ktx2;
  }

  track<T>(p: Promise<T>): Promise<T> {
    this.pending.add(p);
    p.then(() => this.pending.delete(p), () => this.pending.delete(p));
    return p;
  }

  /** Bekleyen tüm texture'lar bitene kadar bekler (biri diğerini tetikleyebilir). */
  async settled() {
    while (this.pending.size) await Promise.allSettled([...this.pending]);
  }

  /** Model içindeki bir başvuruyu okunabilir bir adrese çevirir. */
  private async resolve(url: string): Promise<{ url: string; origin: TextureOrigin; path: string | null } | null> {
    if (/^(blob|data):/.test(url)) return { url, origin: 'embedded', path: null };
    let ref = url;
    try {
      ref = (isAbsolute(url) && assetPath(url)) || decodeURIComponent(url);
    } catch {
      /* Bozuk % kodlaması: olduğu gibi kullanılır. */
    }
    const wanted = ref.replace(/\//g, '\\').toLowerCase();
    const exact = this.images.find((p) => p.toLowerCase() === wanted);
    if (exact) return { url: assetUrl(exact), origin: 'file', path: exact };
    // Yükleyici klasörü mutlak yola eklemiş olabilir: "C:\model\D:\tex\a.png".
    const absolute = ref.match(/[A-Za-z]:[\\/][^:]*$/)?.[0];
    for (const p of [ref, absolute]) {
      if (p && /^([A-Za-z]:|\\\\)/.test(p) && (await self.api.exists(p))) return { url: assetUrl(p), origin: 'file', path: p };
    }
    const found = findReferenced(ref, this.images);
    return found ? { url: assetUrl(found), origin: 'found', path: found } : null;
  }

  /** Texture nesnesini hemen döndürür, içeriğini arkadan doldurur. */
  load(url: string, onLoad?: (t: THREE.Texture) => void, onError?: (e: unknown) => void, origin?: TextureOrigin): THREE.Texture {
    const tex = new THREE.Texture();
    tex.flipY = this.flipY;
    const job = (async () => {
      const src = await this.resolve(url);
      const label = decodeURIComponentSafe(url.split(/[\\/]/).pop() ?? url);
      if (!src) {
        this.missing.add(label);
        throw new Error(`Texture bulunamadı: ${label}`);
      }
      const res = await fetch(src.url);
      if (!res.ok) throw new Error(`Texture okunamadı: ${label}`);
      const buffer = await res.arrayBuffer();
      const format = await decodeInto(tex, buffer, src.path ?? url, this.ktx2).catch((e) => {
        this.unreadable.add(label);
        throw e;
      });
      this.info.set(tex, {
        name: src.path ? src.path.split('\\').pop()! : tex.name,
        path: src.path,
        origin: origin ?? src.origin,
        format,
        bytes: buffer.byteLength,
        blob: !src.path && PORTABLE[format] ? new Blob([buffer], { type: PORTABLE[format] }) : undefined,
      });
      tex.needsUpdate = true;
    })();
    this.track(job).then(
      () => onLoad?.(tex),
      (e) => {
        tex.userData.failed = true;
        onError?.(e);
      },
    );
    return tex;
  }

  dispose() {
    for (const t of this.targets) t.dispose();
    this.targets.length = 0;
    this.info.clear();
  }
}

function decodeURIComponentSafe(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

// Three.js yükleyicilerinin bir kısmı TextureLoader'ı doğrudan kurar (3DS, LWO, VRML, 3MF...).
// Hepsinin aynı çözücüden geçmesi için tek noktadan yönlendiriyoruz.
const contexts = new WeakMap<THREE.LoadingManager, TextureContext>();
const originalLoad = THREE.TextureLoader.prototype.load;
THREE.TextureLoader.prototype.load = function (this: THREE.TextureLoader, url, onLoad, onProgress, onError) {
  const ctx = contexts.get(this.manager);
  if (!ctx) return originalLoad.call(this, url, onLoad, onProgress, onError) as never;
  return ctx.load(joinPath(this.path, this.manager.resolveURL(url)), onLoad as never, onError) as never;
};

function joinPath(base: string, url: string) {
  if (isAbsolute(url) || !base) return url;
  return base + url.replace(/\\/g, '/').replace(/^\.\//, '');
}

export function createManager(ctx: TextureContext): THREE.LoadingManager {
  const manager = new THREE.LoadingManager();
  contexts.set(manager, ctx);
  // Uzantısı ne olursa olsun (tga, psd, dds...) tüm görseller bizim çözücüden geçer.
  manager.addHandler(/./, new THREE.TextureLoader(manager));
  // USD görselleri gibi kütüphanenin kendi yükleyicisinden geçenler de beklensin; yoksa model dokusuz görünüp öyle kalır.
  manager.onStart = () => {
    void ctx.track(
      new Promise<void>((done) => {
        manager.onLoad = () => {
          done();
          ctx.onChange?.();
        };
      }),
    );
  };
  return manager;
}

const startsWith = (b: Uint8Array, sig: number[]) => sig.every((v, i) => b[i] === v);

/** Biçimi uzantıya göre değil içeriğe göre belirler: arşivlerde yanlış uzantı sık görülür. */
function sniff(b: Uint8Array, name: string): string {
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47])) return 'PNG';
  if (startsWith(b, [0xff, 0xd8])) return 'JPEG';
  if (startsWith(b, [0x47, 0x49, 0x46])) return 'GIF';
  if (startsWith(b, [0x42, 0x4d])) return 'BMP';
  if (startsWith(b, [0x52, 0x49, 0x46, 0x46])) return 'WEBP';
  if (startsWith(b, [0x44, 0x44, 0x53, 0x20])) return 'DDS';
  if (startsWith(b, [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32])) return 'KTX2';
  if (startsWith(b, [0x38, 0x42, 0x50, 0x53])) return 'PSD';
  if (startsWith(b, [0x49, 0x49, 0x2a, 0]) || startsWith(b, [0x4d, 0x4d, 0, 0x2a])) return 'TIFF';
  if (startsWith(b, [0x76, 0x2f, 0x31, 0x01])) return 'EXR';
  if (startsWith(b, [0x23, 0x3f])) return 'HDR';
  if (/\.avif$/i.test(name)) return 'AVIF';
  return /\.tga$/i.test(name) || !/\.\w+$/.test(name) ? 'TGA' : 'IMG';
}

async function decodeInto(tex: THREE.Texture, buffer: ArrayBuffer, name: string, ktx2: KTX2Loader): Promise<string> {
  const format = sniff(new Uint8Array(buffer, 0, Math.min(16, buffer.byteLength)), name);
  const t = tex as THREE.Texture & { isDataTexture?: boolean; isCompressedTexture?: boolean };

  const setData = (d: { width?: number; height?: number; data?: unknown; type?: THREE.TextureDataType; format?: THREE.PixelFormat }, topDown: boolean) => {
    let data = d.data as Uint8Array;
    if ((data as unknown) instanceof Uint8ClampedArray) data = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    // Satır sırası tex.flipY beklentisiyle uyuşmuyorsa UV dönüşümü yerine veriyi çevir.
    if (!topDown) flipRows(data, d.width!, d.height!);
    t.image = { data, width: d.width!, height: d.height! } as never;
    t.isDataTexture = true;
    if (d.type) t.type = d.type;
    if (d.format) t.format = d.format as never;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
  };

  switch (format) {
    case 'TGA':
      setData(new TGALoader().parse(buffer) as never, true);
      break;
    case 'TIFF':
      setData(new TIFFLoader().parse(buffer) as never, true);
      break;
    case 'EXR':
      setData(new EXRLoader().parse(buffer) as never, false);
      break;
    case 'HDR':
      setData(new HDRLoader().parse(buffer) as never, true);
      break;
    case 'PSD': {
      const psd = readPsd(buffer, { skipLayerImageData: true, skipThumbnail: true, useImageData: true });
      if (!psd.imageData) throw new Error(tr('PSD birleşik görüntü içermiyor'));
      setData(psd.imageData as never, true);
      break;
    }
    case 'DDS': {
      const dds = new DDSLoader().parse(buffer, true) as unknown as { mipmaps: { width: number; height: number }[]; width: number; height: number; format: THREE.PixelFormat; mipmapCount: number; isCubemap: boolean };
      if (!dds.format || dds.isCubemap) throw new Error(tr('DDS türü desteklenmiyor'));
      setCompressed(t, dds.mipmaps, dds.width, dds.height, dds.format);
      break;
    }
    case 'KTX2': {
      const k = (await new Promise<THREE.CompressedTexture>((ok, fail) => ktx2.parse(buffer, ok as never, fail))) as THREE.CompressedTexture;
      setCompressed(t, k.mipmaps as never, k.image.width, k.image.height, k.format);
      t.type = k.type;
      break;
    }
    default: {
      if (typeof Image === 'undefined') {
        // Worker'da (web'in küçük resimleri) DOM yoktur; ImageBitmap ise sonradan çevrilemez.
        t.image = (await createImageBitmap(new Blob([buffer]), { imageOrientation: t.flipY ? 'flipY' : 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' })) as never;
        t.flipY = false;
        break;
      }
      const url = URL.createObjectURL(new Blob([buffer]));
      try {
        const img = new Image();
        img.src = url;
        await img.decode();
        t.image = img as never;
      } finally {
        URL.revokeObjectURL(url);
      }
    }
  }
  return format === 'IMG' ? (name.split('.').pop() ?? '').toUpperCase() : format;
}

function setCompressed(
  t: THREE.Texture & { isCompressedTexture?: boolean },
  mipmaps: { width: number; height: number }[],
  width: number,
  height: number,
  format: THREE.PixelFormat | THREE.CompressedPixelFormat,
) {
  t.isCompressedTexture = true;
  t.image = { width, height } as never;
  t.mipmaps = mipmaps as never;
  t.format = format as never;
  t.generateMipmaps = false;
  t.minFilter = mipmaps.length > 1 ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  if (t.flipY) {
    // Sıkıştırılmış veri yüklenirken çevrilemez; V ekseni UV dönüşümüyle ters çevrilir.
    t.flipY = false;
    t.offset.y = 1 - t.offset.y;
    t.repeat.y *= -1;
  }
}

function flipRows(data: ArrayLike<number> & { set?: unknown; subarray?: unknown }, width: number, height: number) {
  const d = data as unknown as Uint8Array;
  const row = d.length / height;
  if (!Number.isInteger(row) || !width) return;
  const tmp = d.slice(0, row);
  for (let y = 0; y < height >> 1; y++) {
    const a = y * row;
    const b = (height - 1 - y) * row;
    tmp.set(d.subarray(a, a + row));
    d.copyWithin(a, b, b + row);
    d.set(tmp, b);
  }
}

// --- Paketli kanalların three.js düzenine (R: AO, G: roughness, B: metalness) çevrilmesi ---

const PACK_GLSL: Record<Exclude<Packed, 'orm'>, string> = {
  metallicSmoothness: 'vec4(1.0, 1.0 - c.a, c.r, 1.0)',
  maskMap: 'vec4(c.g, 1.0 - c.a, c.r, 1.0)',
  gloss: 'vec4(1.0, 1.0 - c.r, 1.0, 1.0)',
  rma: 'vec4(c.b, c.r, c.g, 1.0)',
};

export function repack(ctx: TextureContext, src: THREE.Texture, kind: Exclude<Packed, 'orm'>): THREE.Texture {
  const { width, height } = src.image as { width: number; height: number };
  // Alfa kanalı boşsa (ör. JPG) smoothness bilgisi yoktur; yüzey ayna gibi görünmesin.
  const usesAlpha = kind === 'metallicSmoothness' || kind === 'maskMap';
  let expr = PACK_GLSL[kind];
  if (usesAlpha && isAlphaSolid(ctx.renderer, src)) expr = expr.replace('1.0 - c.a', '0.6');

  const rt = new THREE.WebGLRenderTarget(Math.min(width, 4096), Math.min(height, 4096), {
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    depthBuffer: false,
  });
  rt.texture.wrapS = src.wrapS;
  rt.texture.wrapT = src.wrapT;
  rt.texture.repeat.copy(src.repeat);
  rt.texture.offset.copy(src.offset);
  rt.texture.userData.flipped = src.flipY;
  drawQuad(ctx.renderer, src, rt, expr);
  ctx.targets.push(rt);
  const info = ctx.info.get(src);
  if (info) ctx.info.set(rt.texture, info);
  return rt.texture;
}

const quadScene = new THREE.Scene();
const quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
quadScene.add(quad);

/** `expr` içinde `c` ilk texture'ın rengidir; diğerleri t1, t2 adıyla okunur. */
function drawQuad(renderer: THREE.WebGLRenderer, tex: THREE.Texture | THREE.Texture[], rt: THREE.WebGLRenderTarget, expr: string) {
  const list = Array.isArray(tex) ? tex : [tex];
  const material = new THREE.ShaderMaterial({
    uniforms: Object.fromEntries(list.map((value, i) => [i ? `t${i}` : 't', { value }])),
    vertexShader: 'varying vec2 u; void main(){ u = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `${list.map((_, i) => `uniform sampler2D t${i || ''};`).join(' ')} varying vec2 u; void main(){ vec4 c = texture2D(t, u); gl_FragColor = ${expr}; }`,
    depthTest: false,
    blending: THREE.NoBlending,
    toneMapped: false,
  });
  quad.material = material;
  const prev = renderer.getRenderTarget();
  const auto = renderer.autoClear;
  renderer.autoClear = true;
  renderer.setRenderTarget(rt);
  renderer.render(quadScene, quadCamera);
  renderer.setRenderTarget(prev);
  renderer.autoClear = auto;
  material.dispose();
}

function readSmall(renderer: THREE.WebGLRenderer, tex: THREE.Texture, w: number, h: number, expr: string): Uint8Array {
  const rt = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false });
  drawQuad(renderer, tex, rt, expr);
  const px = new Uint8Array(w * h * 4);
  renderer.readRenderTargetPixels(rt, 0, 0, w, h, px);
  rt.dispose();
  return px;
}

function isAlphaSolid(renderer: THREE.WebGLRenderer, tex: THREE.Texture) {
  const px = readSmall(renderer, tex, 16, 16, 'vec4(c.a, 0.0, 0.0, 1.0)');
  for (let i = 0; i < px.length; i += 4) if (px[i] < 252) return false;
  return true;
}

/** sRGB texture örneklenirken doğrusallaşır; dosyadaki değerine geri çevirir. */
const TO_SRGB = (v: string) => `mix(pow(${v}, vec3(0.41666)) * 1.055 - 0.055, ${v} * 12.92, vec3(lessThanEqual(${v}, vec3(0.0031308))))`;

/** Satırların yukarıdan aşağı mı aşağıdan yukarı mı örneklendiği; ara dokularda kaynağınki geçerlidir. */
export const isFlipped = (tex: THREE.Texture): boolean => (tex.isRenderTargetTexture ? !!tex.userData.flipped : tex.flipY);

/**
 * Texture'ları ekran kartında birleştirip görüntünün sol üstünden başlayan RGBA olarak okur.
 * `compose` her texture'ın rengini (r0, r1...) alan GLSL ifadesidir. Okuma arayüzü bekletmez.
 */
export async function readTextures(renderer: THREE.WebGLRenderer, list: THREE.Texture[], width: number, height: number, compose: string): Promise<Uint8Array<ArrayBuffer>> {
  const sample = (tex: THREE.Texture, i: number) => {
    const c = i ? `texture2D(t${i}, vec2(u.x, ${isFlipped(tex) ? '1.0 - u.y' : 'u.y'}))` : `texture2D(t, vec2(u.x, ${isFlipped(tex) ? '1.0 - u.y' : 'u.y'}))`;
    return tex.colorSpace === THREE.SRGBColorSpace ? `vec4(${TO_SRGB(`${c}.rgb`)}, ${c}.a)` : c;
  };
  const rt = new THREE.WebGLRenderTarget(width, height, { depthBuffer: false });
  drawQuad(renderer, list, rt, compose.replace(/\br(\d)\b/g, (_, i) => `(${sample(list[+i], +i)})`));
  const px = new Uint8Array(width * height * 4);
  try {
    await renderer.readRenderTargetPixelsAsync(rt, 0, 0, width, height, px);
  } finally {
    rt.dispose();
  }
  return px;
}

/** Her türlü texture'dan (sıkıştırılmış dahil) küçük bir önizleme üretir. */
export function texturePreview(renderer: THREE.WebGLRenderer, tex: THREE.Texture, max: number): string | null {
  const img = tex.image as { width?: number; height?: number } | null;
  if (!img?.width || !img.height) return null;
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * k));
  const h = Math.max(1, Math.round(img.height * k));
  const px = readSmall(renderer, tex, w, h, tex.colorSpace === THREE.SRGBColorSpace ? `vec4(${TO_SRGB('c.rgb')}, c.a)` : 'c');
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const out = new ImageData(w, h);
  // Okunan ilk satır v=0'dır; flipY=true iken bu görüntünün alt satırıdır.
  const flip = isFlipped(tex);
  for (let y = 0; y < h; y++) {
    const from = flip ? h - 1 - y : y;
    out.data.set(px.subarray(from * w * 4, (from + 1) * w * 4), y * w * 4);
  }
  canvas.getContext('2d')!.putImageData(out, 0, 0);
  return canvas.toDataURL('image/png');
}

export function textureLabel(ctx: TextureContext, tex: THREE.Texture): string {
  return ctx.info.get(tex)?.name || tex.name || baseName(String(tex.uuid).slice(0, 8));
}
