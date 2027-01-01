// Küçük resim hizmetinin web karşılığı: önbellek tarayıcıda, çizim worker'da.
import { ThumbQueue, type ThumbJob } from '../../shared/thumbQueue.mjs';
import * as db from './db.ts';
import { access, fileAt, scanTextures } from './files.ts';
import type { FromWorker, ThumbResult, ToWorker } from './thumb.worker.ts';

const VERSION = 1; // Görünüm değişirse artır: eski önbellek geçersiz olur.
const MAX_BYTES = 400 * 1024 * 1024;
const TIMEOUT = 60_000;
const IDLE_CLOSE = 45_000;
/** Bu biçimlerin okuyucusu XML'i DOM ile çözer; worker'da çalışmaz. */
const NEEDS_DOM = new Set(['dae', '3mf', 'amf', '3dm', 'kmz', 'vtk', 'vtp']);

interface Saved extends Partial<ModelInfo> {
  image?: Blob;
  spin?: Blob;
  error?: string;
}

const queue = new ThumbQueue<ThumbRequest>({ parallel: 2, bytes: 150 * 1024 * 1024 });
const timers = new Map<string, number>();
const shown = new Map<string, ThumbRecord>();
/** Klasör izni beklerken istenenler; izin gelince üretilir. */
const locked = new Map<string, ThumbRequest>();
const listeners = new Set<(path: string, record: ThumbRecord, up?: string) => void>();
let held = false;
let idle = 0;

const keyOf = (f: ThumbRequest) => `${VERSION}|${f.path.toLowerCase()}|${f.mtime}|${f.size}|${f.up ?? ''}`;

function toRecord(id: string, { image, spin, ...info }: Saved): ThumbRecord {
  const record = { ...info, url: image && URL.createObjectURL(image), spin: spin && URL.createObjectURL(spin) };
  shown.set(id, record);
  return record;
}

export function onThumb(cb: (path: string, record: ThumbRecord, up?: string) => void) {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}

export async function requestThumb(file: ThumbRequest): Promise<ThumbRecord> {
  const id = keyOf(file);
  const known = shown.get(id);
  if (known) return known;
  const saved = await db.read<Saved>('thumbs', id);
  if (saved) return shown.get(id) ?? toRecord(id, saved);
  if (file.size > MAX_BYTES) return { error: 'large' };
  if (!(await access(file.path, false))) {
    locked.set(id, file);
    return { error: 'locked' };
  }
  queue.add(id, file);
  pump();
  return { pending: true };
}

export function cancelThumb(path: string) {
  queue.cancel(path);
}

/** Ekrandaki model yüklenirken yeni küçük resim işine başlanmaz. */
export function holdThumbs(on: boolean) {
  held = on;
  pump();
}

/** Yeni izin geldi: beklemiş olanlardan okunabilenler sıraya girer. */
export async function retryLocked() {
  for (const [id, file] of [...locked]) {
    if (!(await access(file.path, false))) continue;
    locked.delete(id);
    queue.add(id, file);
  }
  pump();
}

function pump() {
  clearTimeout(idle);
  if (queue.idle) {
    idle = window.setTimeout(closeWorker, IDLE_CLOSE);
    return;
  }
  if (held) return;
  for (let job; (job = queue.next()); ) {
    const { id } = job;
    timers.set(id, window.setTimeout(() => fail(id), TIMEOUT));
    void start(job);
  }
}

async function start({ id, file }: ThumbJob<ThumbRequest>) {
  const own = NEEDS_DOM.has(file.ext) ? null : await openWorker();
  if (own) return post({ type: 'job', id, file }, own);
  try {
    finish(id, await (await openFrame())(file));
  } catch (e) {
    finish(id, { error: e instanceof Error ? e.message : 'failed' });
  }
}

function finish(id: string, { image, spin, info, error }: ThumbResult) {
  const job = queue.done(id);
  if (!job) return;
  clearTimeout(timers.get(id));
  timers.delete(id);
  const webp = { type: 'image/webp' };
  const saved: Saved = image ? { ...info, image: new Blob([image], webp), spin: spin && new Blob([spin], webp) } : { error: error ?? 'failed' };
  db.write('thumbs', id, saved).catch(() => {}); // Yer kalmadıysa yalnızca bu oturumda görünür.
  const record = toRecord(id, saved);
  for (const fn of listeners) fn(job.file.path, record, job.file.up);
  pump();
}

/** Bir model takıldı ya da worker çöktü: suçlu hatalı sayılır, diğerleri bir kez daha denenir. */
function fail(id?: string) {
  closeWorker();
  const jobs = queue.active;
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  const culprit = id ?? (jobs.length === 1 ? jobs[0].id : null);
  const guilty = jobs.filter((j) => j.id === culprit || j.retried);
  for (const j of jobs) if (!guilty.includes(j)) queue.retry(j);
  for (const j of guilty) finish(j.id, { error: 'crash' });
  pump();
}

// --- Çizen taraf --------------------------------------------------------------------------

let worker: Promise<Worker | null> | null = null;
let live: Worker | null = null;
/** Tarayıcı worker'da WebGL vermiyor: bundan sonra hep çerçeve kullanılır. */
let noWorker = false;
const post = (m: ToWorker, w: Worker) => w.postMessage(m);

function openWorker(): Promise<Worker | null> {
  if (noWorker) return Promise.resolve(null);
  return (worker ??= new Promise((ok) => {
    const w = (live = new Worker(new URL('./thumb.worker.ts', import.meta.url), { type: 'module' }));
    w.onmessage = async ({ data: m }: MessageEvent<FromWorker>) => {
      if (m.type === 'ready') ok(w);
      else if (m.type === 'done') finish(m.id, m.result);
      else if (m.type === 'ask') post({ type: 'answer', call: m.call, value: m.method === 'exists' ? !!(await fileAt(m.path).catch(() => null)) : await scanTextures(m.path) }, w);
      else {
        noWorker = true;
        closeWorker();
        ok(null);
      }
    };
    w.onerror = () => w === live && fail();
    post({ type: 'start', base: new URL('.', document.baseURI).href }, w);
  }));
}

function closeWorker() {
  live?.terminate(); // Okuyucuların ve ekran kartının belleği geri verilir.
  live = worker = null;
}

type Render = (file: ThumbRequest) => Promise<ThumbResult>;
let frame: Promise<Render> | null = null;
function openFrame(): Promise<Render> {
  return (frame ??= new Promise((ok) => {
    window.addEventListener('thumb-frame', (e) => ok((e as CustomEvent<Render>).detail), { once: true });
    const el = document.createElement('iframe');
    el.hidden = true;
    el.src = 'thumb.html';
    document.body.append(el);
  }));
}
