// Küçük resimleri arayüzden ayrı iş parçacığında üretir. Dosyaları sayfa üzerinden bulur.
import { useWebAssets } from '../three/assets.ts';

export type ToWorker = { type: 'start'; base: string } | { type: 'job'; id: string; file: ThumbRequest } | { type: 'answer'; call: number; value: unknown };
export type FromWorker = { type: 'ready' } | { type: 'failed' } | { type: 'ask'; call: number; method: 'scanTextures' | 'exists'; path: string } | { type: 'done'; id: string; result: ThumbResult };
export interface ThumbResult {
  image?: ArrayBuffer;
  spin?: ArrayBuffer;
  info?: ModelInfo;
  error?: string;
}

const post = (m: FromWorker, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);
const calls = new Map<number, (v: unknown) => void>();
const ask = (method: 'scanTextures' | 'exists') => (path: string) =>
  new Promise<never>((ok) => {
    const call = calls.size ? Math.max(...calls.keys()) + 1 : 0;
    calls.set(call, ok as (v: unknown) => void);
    post({ type: 'ask', call, method, path });
  });
self.api = { scanTextures: ask('scanTextures'), exists: ask('exists') } as unknown as Window['api'];

// Çizici yüklenirken gelen işler bekler; WebGL'siz worker'da sayfadaki yedek yola dönülür.
let render: Promise<typeof import('../thumb/render.ts')>;

self.onmessage = async ({ data: m }: MessageEvent<ToWorker>) => {
  if (m.type === 'answer') {
    calls.get(m.call)?.(m.value);
    calls.delete(m.call);
  } else if (m.type === 'start') {
    useWebAssets(m.base);
    render = import('../thumb/render.ts');
    render.then(() => post({ type: 'ready' }), () => post({ type: 'failed' }));
  } else {
    try {
      const result = await (await render).renderThumb(m.file);
      post({ type: 'done', id: m.id, result }, [result.image, result.spin]);
    } catch (e) {
      post({ type: 'done', id: m.id, result: { error: e instanceof Error ? e.message : 'failed' } });
    }
  }
};
