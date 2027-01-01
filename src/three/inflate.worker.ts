import { inflate } from './inflate.ts';

self.onmessage = async (e: MessageEvent<{ data: ArrayBuffer; parts: [at: number, start: number, length: number][] }>) => {
  const { data, parts } = e.data;
  const out: [number, ArrayBuffer][] = [];
  // Bozuk bir dizi diğerlerini durdurmasın; onu okuyucu kendi yöntemiyle dener.
  for (const [at, start, length] of parts) await inflate(new Uint8Array(data, start, length)).then((b) => out.push([at, b]), () => {});
  (self as unknown as Worker).postMessage(out, out.map(([, b]) => b));
};
