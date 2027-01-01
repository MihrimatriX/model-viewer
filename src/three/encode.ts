// Ham RGBA'yı JPEG, PNG ya da WebP'ye çevirir. Tuval saydam piksellerin rengini sildiği için saydamlık içeren
// görseller ayrıca ele alınır; yoksa yaprak ve çıkartmaların kenarında koyu çizgiler oluşur.

import { canvasBlob, makeCanvas } from './canvas.ts';

export interface Encoded {
  bytes: Uint8Array<ArrayBuffer>;
  mime: string;
}

type Pixels = Uint8Array<ArrayBuffer>;

/** Saydamlığı kanala taşıyan en az bir piksel var mı? */
export function hasAlpha(px: Uint8Array): boolean {
  for (let i = 3; i < px.length; i += 4) if (px[i] !== 255) return true;
  return false;
}

async function viaCanvas(px: Pixels, width: number, height: number, mime: string, quality: number): Promise<Encoded> {
  const canvas = makeCanvas(width, height);
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, px.byteLength), width, height), 0, 0);
  const blob = await canvasBlob(canvas, mime, quality);
  return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: blob.type };
}

/** Safari tuvalden WebP yazamaz, sormadan PNG verir; orada standart biçimlere dönülür. */
let webpWriter: Promise<boolean> | undefined;
const writesWebp = () => (webpWriter ??= canvasBlob(makeCanvas(1, 1), 'image/webp', 0.8).then((b) => b.type === 'image/webp', () => false));

export async function encodePixels(px: Pixels, width: number, height: number, webp: boolean, kind: 'color' | 'normal' | 'data'): Promise<Encoded> {
  const clear = hasAlpha(px);
  const quality = kind === 'normal' ? 0.93 : kind === 'data' ? 0.9 : webp ? 0.84 : 0.92;
  if (!clear) {
    const file = await viaCanvas(px, width, height, webp ? 'image/webp' : 'image/jpeg', quality);
    return webp && file.mime !== 'image/webp' ? viaCanvas(px, width, height, 'image/jpeg', quality) : file;
  }
  if (!webp || !(await writesWebp())) return { bytes: await encodePng(px, width, height), mime: 'image/png' };

  const mask: Pixels = new Uint8Array(px.length);
  const solid: Pixels = px.slice();
  for (let i = 3; i < px.length; i += 4) {
    mask[i] = px[i];
    solid[i] = 255;
  }
  const [color, alpha] = await Promise.all([viaCanvas(solid, width, height, 'image/webp', quality), viaCanvas(mask, width, height, 'image/webp', quality)]);
  return { bytes: joinWebp(color.bytes, alpha.bytes, width, height), mime: 'image/webp' };
}

// --- WebP ------------------------------------------------------------------------

/** RIFF parçaları: dört harfli ad → veri. */
export function webpChunks(file: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const out = new Map<string, Uint8Array>();
  for (let at = 12; at + 8 <= file.length; ) {
    const size = view.getUint32(at + 4, true);
    out.set(String.fromCharCode(...file.subarray(at, at + 4)), file.subarray(at + 8, at + 8 + size));
    at += 8 + size + (size & 1);
  }
  return out;
}

/** Birinin rengiyle diğerinin saydamlığını tek dosyada birleştirir; ikisi biçimde zaten ayrı parçalardır. */
export function joinWebp(color: Uint8Array, alpha: Uint8Array, width: number, height: number): Pixels {
  const vp8 = webpChunks(color).get('VP8 ');
  const mask = webpChunks(alpha).get('ALPH');
  if (!vp8 || !mask) return new Uint8Array(alpha);
  const header = new Uint8Array(10);
  header[0] = 0x10; // Saydamlık var.
  const view = new DataView(header.buffer);
  view.setUint16(4, (width - 1) & 0xffff, true);
  header[6] = (width - 1) >> 16;
  view.setUint16(7, (height - 1) & 0xffff, true);
  header[9] = (height - 1) >> 16;
  const parts: [string, Uint8Array][] = [['VP8X', header], ['ALPH', mask], ['VP8 ', vp8]];
  const body = parts.reduce((n, [, d]) => n + 8 + d.length + (d.length & 1), 4);
  const out = new Uint8Array(8 + body);
  const o = new DataView(out.buffer);
  const text = (at: number, s: string) => out.set([...s].map((c) => c.charCodeAt(0)), at);
  text(0, 'RIFF');
  o.setUint32(4, body, true);
  text(8, 'WEBP');
  let at = 12;
  for (const [name, d] of parts) {
    text(at, name);
    o.setUint32(at + 4, d.length, true);
    out.set(d, at + 8);
    at += 8 + d.length + (d.length & 1);
  }
  return out;
}

// --- PNG -------------------------------------------------------------------------

const CRC = new Uint32Array(256).map((_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

export async function encodePng(px: Uint8Array, width: number, height: number): Promise<Pixels> {
  const row = width * 4;
  const raw = new Uint8Array((row + 1) * height);
  const sub = new Uint8Array(row);
  const up = new Uint8Array(row);
  for (let y = 0; y < height; y++) {
    const at = y * row;
    let subSum = 0;
    let upSum = 0;
    for (let i = 0; i < row; i++) {
      const v = px[at + i];
      const s = (sub[i] = v - (i > 3 ? px[at + i - 4] : 0));
      const u = (up[i] = v - (y ? px[at + i - row] : 0));
      subSum += s > 127 ? 256 - s : s & 255;
      upSum += u > 127 ? 256 - u : u & 255;
    }
    // Her satırda komşusuna daha çok benzeyen yön seçilir.
    raw[y * (row + 1)] = upSum < subSum ? 2 : 1;
    raw.set(upSum < subSum ? up : sub, y * (row + 1) + 1);
  }
  const packed = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());

  const out = new Uint8Array(8 + 25 + 12 + packed.length + 12);
  const view = new DataView(out.buffer);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  let at = 8;
  const chunk = (name: string, data: Uint8Array) => {
    view.setUint32(at, data.length);
    for (let i = 0; i < 4; i++) out[at + 4 + i] = name.charCodeAt(i);
    out.set(data, at + 8);
    let c = -1;
    for (let i = at + 4; i < at + 8 + data.length; i++) c = CRC[(c ^ out[i]) & 255] ^ (c >>> 8);
    view.setUint32(at + 8 + data.length, ~c >>> 0);
    at += 12 + data.length;
  };
  const head = new Uint8Array(13);
  const h = new DataView(head.buffer);
  h.setUint32(0, width);
  h.setUint32(4, height);
  head.set([8, 6, 0, 0, 0], 8); // 8 bit, RGBA.
  chunk('IHDR', head);
  chunk('IDAT', packed);
  chunk('IEND', new Uint8Array(0));
  return out;
}
