// Ekrandaki modeli tek bir GLB dosyasına çevirir. Burada yalnızca veri toplanır; yazma ve sıkıştırma worker'larda yapılır.
import type * as THREE from 'three';
import { tr } from '../i18n.ts';
import { hasOffscreen } from './canvas.ts';
import { UserError } from './load.ts';
import { makePortable, type Picture } from './portable.ts';
import { readTextures } from './textures.ts';
import { packScene, type PackedScene } from './transfer.ts';
import type { EncodeRequest } from './encode.worker.ts';
import type { ExportJob, ExportMessage } from './export.worker.ts';
import type { Session } from './viewer.ts';

export interface ExportOptions {
  /** Dosya içindeki modelin adı. */
  name: string;
  /** Meshopt ve WebP: çok daha küçük ama bunları tanımayan programlarda açılmaz. */
  small: boolean;
  /** Görsellerin en uzun kenarı; 0: özgün boyut. */
  textureSize: number;
  /** Kalacak üçgen oranı. */
  keep: number;
  /** Bir birimin metre karşılığı. */
  unit: number;
}
export interface ExportResult {
  bytes: Uint8Array<ArrayBuffer>;
  triangles: number;
  pictures: number;
  notes: string[];
}
export type ExportPhase = 'collect' | Extract<ExportMessage, { type: 'phase' }>['phase'];

const breathe = () => new Promise<void>((r) => setTimeout(r));
const ENCODERS = 4;

export async function exportModel(session: Session, renderer: THREE.WebGLRenderer, options: ExportOptions, onPhase: (p: ExportPhase, done: number, total: number) => void, signal: AbortSignal): Promise<ExportResult> {
  const { model } = session;
  onPhase('collect', 0, 0);
  const portable = session.atRest(() => makePortable({ content: model.content, clips: model.clips, name: options.name, turn: model.root.quaternion, unit: options.unit, info: model.textures.info }));
  const { pictures, lost, flipV } = portable;
  if (pictures.length && !hasOffscreen) throw new UserError(tr('Bu tarayıcı texture’lı modeli dışa aktaramıyor. Güncel bir Chrome, Edge, Firefox ya da Safari ile dene.'));
  const { scene } = packScene(portable.root, portable.clips, { display: false });
  const transfer = await copyArrays(scene);
  signal.throwIfAborted();

  const workers: Worker[] = [];
  const spawn = (w: Worker) => (workers.push(w), w);
  try {
    return await new Promise<ExportResult>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
      const writer = spawn(new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module' }));
      writer.onerror = (e) => reject(new Error(e.message || tr('Dışa aktarıcı çöktü.')));
      let phase: ExportPhase = 'collect';
      let ready = 0;
      const report = () => onPhase(phase, ready, pictures.length);
      writer.onmessage = (e: MessageEvent<ExportMessage>) => {
        const m = e.data;
        if (m.type === 'phase') {
          phase = m.phase;
          return report();
        }
        if (m.type === 'error') return reject(new Error(m.message));
        const notes: string[] = [];
        if (lost.has('hidden')) notes.push(tr('Gizli parçalar aktarılmadı.'));
        if (lost.has('bump')) notes.push(tr('Kabartma (bump) haritaları glTF’te karşılığı olmadığı için aktarılmadı.'));
        resolve({ bytes: m.bytes, triangles: m.triangles, pictures: pictures.length, notes });
      };
      const post = (m: ExportJob, list: Transferable[] = []) => writer.postMessage(m, list);
      post({ type: 'scene', scene, flipV, names: pictures.map((p) => p.name), small: options.small, keep: options.keep }, transfer);
      const deliver = (id: number, bytes: Uint8Array<ArrayBuffer>, mime: string) => {
        post({ type: 'picture', id, bytes, mime }, [bytes.buffer]);
        ready++;
        report();
      };
      preparePictures(pictures, renderer, options, signal, spawn, deliver).catch(reject);
    });
  } finally {
    for (const w of workers) w.terminate();
  }
}

/** Canlı dizilerin kopyası worker'a devredilir; büyük modelde kopyalama arayüzü kilitlemesin diye bölünür. */
async function copyArrays(scene: PackedScene): Promise<ArrayBuffer[]> {
  const copies = new Map<ArrayLike<number>, THREE.TypedArray>();
  let since = 0;
  const copy = async <T extends THREE.TypedArray>(a: T): Promise<T> => {
    let out = copies.get(a);
    if (!out) {
      out = a.slice();
      copies.set(a, out);
      since += a.byteLength;
      if (since > 24e6) {
        since = 0;
        await breathe();
      }
    }
    return out as T;
  };
  for (const g of scene.geometries) {
    for (const a of [...Object.values(g.attributes), ...Object.values(g.morphs).flat(), ...(g.index ? [g.index] : [])]) a.array = await copy(a.array);
  }
  for (const c of scene.clips) {
    for (const t of c.tracks) {
      t.times = await copy(t.times);
      t.values = await copy(t.values);
    }
  }
  return [...copies.values()].map((a) => a.buffer as ArrayBuffer);
}

async function preparePictures(
  pictures: Picture[],
  renderer: THREE.WebGLRenderer,
  { small, textureSize }: ExportOptions,
  signal: AbortSignal,
  spawn: (w: Worker) => Worker,
  deliver: (id: number, bytes: Uint8Array<ArrayBuffer>, mime: string) => void,
) {
  const limit = textureSize || 8192;
  const redo: number[] = [];
  for (const [id, p] of pictures.entries()) {
    // Değişmeyecek görsel yeniden sıkıştırılmaz: kalite kaybı olmaz, beklenmez.
    const keep = p.original && Math.max(p.width, p.height) <= limit && (p.original.mime === 'image/webp') === small;
    if (!keep) {
      redo.push(id);
      continue;
    }
    const { from, mime } = p.original!;
    const data = typeof from === 'string' ? await (await fetch(from, { signal })).arrayBuffer() : await from.arrayBuffer();
    deliver(id, new Uint8Array(data), mime);
  }

  let next = 0;
  let fail!: (e: Error) => void;
  const broken = new Promise<never>((_, reject) => (fail = reject));
  const lane = async () => {
    const worker = spawn(new Worker(new URL('./encode.worker.ts', import.meta.url), { type: 'module' }));
    worker.onerror = (e) => fail(new Error(e.message || tr('Görsel sıkıştırılamadı.')));
    while (next < redo.length) {
      signal.throwIfAborted();
      const id = redo[next++];
      const p = pictures[id];
      const k = Math.min(1, limit / Math.max(p.width, p.height));
      const width = Math.max(1, Math.round(p.width * k));
      const height = Math.max(1, Math.round(p.height * k));
      const px = await readTextures(renderer, p.layers, width, height, p.compose);
      await new Promise<void>((done) => {
        worker.onmessage = (e: MessageEvent<{ bytes: Uint8Array<ArrayBuffer>; mime: string }>) => {
          deliver(id, e.data.bytes, e.data.mime);
          done();
        };
        worker.postMessage({ id, px, width, height, webp: small, kind: p.kind } satisfies EncodeRequest, [px.buffer]);
      });
    }
  };
  await Promise.race([broken, Promise.all(Array.from({ length: Math.min(ENCODERS, redo.length) }, lane))]);
}
