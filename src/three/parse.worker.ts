// Büyük dosyaların çoğunu oluşturan biçimleri (FBX, OBJ, STL, PLY) arayüzden ayrı iş parçacığında çözer.
// Her dosya için yeni bir worker açılır ve iş bitince kapatılır; okuyucunun belleği tümüyle geri verilir.
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { assetUrl, isAbsolute, useWebAssets } from './assets.ts';
import { fbxMeta, parseFbxLinks, type FbxLink } from './fbxLinks.ts';
import { prepareFbx, releaseFbx, type InflatePool } from './fbxFast.ts';
import { materialLibraries, parseObj } from './objFast.ts';
import { meshFrom, pointsFrom } from './simple.ts';
import { decodeText } from './text.ts';
import { packScene, type PackedScene } from './transfer.ts';

export interface ParseRequest {
  url: string;
  base: string;
  name: string;
  ext: string;
  /** Web sürümünde uygulamanın adresi. */
  web: string | null;
}
export type ParseMessage =
  | { type: 'read'; bytes: number }
  | { type: 'done'; scene: PackedScene; bytes: number; unit?: number; meta: [string, string][]; links: FbxLink[] | null; missing: string[]; blobs: Blob[] }
  | { type: 'error'; code: 'missing' | 'empty' | 'parse'; message: string };

interface Result {
  object: THREE.Object3D;
  clips?: THREE.AnimationClip[];
  unit?: number;
  meta?: [string, string][];
  links?: FbxLink[];
}

// --- Texture'lar burada çözülmez: yalnızca istek kaydedilir, ana iş parçacığı yükler. ---
const blobs: Blob[] = [];
const missing: string[] = [];
URL.createObjectURL = (blob) => `embedded:${blobs.push(blob as Blob) - 1}`;
THREE.TextureLoader.prototype.load = function (this: THREE.TextureLoader, url: string) {
  const tex = new THREE.Texture();
  const full = this.manager.resolveURL(url);
  const absolute = isAbsolute(full) || !this.path;
  tex.userData.request = absolute ? full : this.path + full.replace(/\\/g, '/').replace(/^\.\//, '');
  return tex as never;
};
const manager = new THREE.LoadingManager();
manager.addHandler(/./, new THREE.TextureLoader(manager));

let sidecars: (list: string[]) => void;
const sidecarList = new Promise<string[]>((r) => (sidecars = r));

/** Sıkıştırılmış dizileri birkaç çekirdeğe dağıtır. Arayüze ve diğer yüklemelere pay kalsın diye çekirdeklerin yarısı kullanılır. */
const THREADS = Math.max(2, Math.min(8, navigator.hardwareConcurrency >> 1));
const inflatePool: InflatePool = async (buffer, groups) => {
  const results = await Promise.all(
    groups.map(
      (jobs) =>
        new Promise<[number, ArrayBuffer][]>((resolve, reject) => {
          const data = new Uint8Array(jobs.reduce((n, j) => n + j.length, 0));
          let end = 0;
          const parts = jobs.map((j) => {
            data.set(new Uint8Array(buffer, j.start, j.length), end);
            end += j.length;
            return [j.at, end - j.length, j.length];
          });
          const worker = new Worker(new URL('./inflate.worker.ts', import.meta.url), { type: 'module' });
          worker.onmessage = (e: MessageEvent<[number, ArrayBuffer][]>) => {
            worker.terminate();
            resolve(e.data);
          };
          worker.onerror = () => {
            worker.terminate();
            reject(new Error('inflate'));
          };
          worker.postMessage({ data: data.buffer, parts }, [data.buffer]);
        }),
    ),
  );
  return results.flat();
};

const readers: Record<string, (buffer: ArrayBuffer, r: ParseRequest) => Result | Promise<Result>> = {
  fbx: async (buffer, r) => {
    const big = buffer.byteLength > 4e6;
    await prepareFbx(buffer, big ? inflatePool : undefined, big ? THREADS : 1);
    const object = new FBXLoader(manager).parse(buffer, r.base);
    releaseFbx();
    const cm = Number(object.userData.unitScaleFactor) || 1;
    return { object, clips: object.animations, unit: cm / 100, meta: fbxMeta(buffer), links: parseFbxLinks(buffer) };
  },

  obj: async (buffer, r) => {
    const bytes = new Uint8Array(buffer);
    const refs = materialLibraries(bytes);
    const stem = r.name.replace(/\.[^.]+$/, '').toLowerCase();
    const leaf = (p: string) => p.split(/[\\/]/).pop()!.toLowerCase();
    const mtls = (await sidecarList).filter((p) => p.toLowerCase().endsWith('.mtl'));
    const mtl = mtls.find((p) => refs.some((x) => leaf(x) === leaf(p))) ?? mtls.find((p) => leaf(p) === `${stem}.mtl`);
    let materials = null;
    if (mtl) {
      const url = assetUrl(mtl);
      materials = new MTLLoader(manager).parse(decodeText(await (await fetch(url)).arrayBuffer()), url.replace(/[^/]*$/, ''));
      materials.preload();
    } else if (refs.length) missing.push(refs[0]);
    return { object: parseObj(bytes, materials) };
  },

  stl: (buffer, r) => ({ object: meshFrom(new STLLoader().parse(buffer), r.name) }),

  ply: (buffer, r) => {
    const g = new PLYLoader().parse(buffer);
    const header = new TextDecoder('latin1').decode(new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 4096)));
    return { object: g.index || /element\s+face\s+[1-9]/.test(header) ? meshFrom(g, r.name) : pointsFrom(g, r.name) };
  },
};

const post = (m: ParseMessage, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

async function run(r: ParseRequest) {
  if (r.web) useWebAssets(r.web);
  const res = await fetch(r.url).catch(() => null);
  if (!res?.ok) return post({ type: 'error', code: 'missing', message: '' });
  const buffer = await res.arrayBuffer();
  const bytes = buffer.byteLength;
  if (!bytes) return post({ type: 'error', code: 'empty', message: '' });
  post({ type: 'read', bytes });
  const { object, clips = [], unit, meta = [], links = null } = await readers[r.ext](buffer, r);
  const { scene, transfer } = packScene(object, clips);
  post({ type: 'done', scene, bytes, unit, meta, links, missing, blobs }, transfer);
}

self.onmessage = (e: MessageEvent<ParseRequest | { sidecars: string[] }>) => {
  if ('sidecars' in e.data) return sidecars(e.data.sidecars);
  run(e.data).catch((err: unknown) => post({ type: 'error', code: 'parse', message: err instanceof Error ? err.message : String(err) }));
};
