// İkili FBX'teki sıkıştırılmış dizileri okuyucudan önce, paralel ve yerel zlib ile açar.
// Okuyucu aynı işi tek iş parçacığında JavaScript ile yapar ve sürenin çoğunu buna harcar.

export interface InflateJob {
  /** Dizi özelliğinin dosyadaki konumu (tür baytı). */
  at: number;
  start: number;
  length: number;
}

/** Görüntülemede kullanılmayan, hiç açılmasına gerek olmayan diziler. */
const UNUSED = new Set(['Edges', 'Smoothing', 'Tangents', 'TangentsW', 'TangentsIndex', 'Binormals', 'BinormalsW', 'BinormalsIndex', 'NormalsW', 'Visibility']);
/** Küçük diziler okuyucuya bırakılır: akış kurma maliyeti kazancı geçer. */
const MIN = 2048;

/** Dosyadaki sıkıştırılmış dizileri bulur. `skip`, hiç okunmayacak dizilerin konumlarıdır. */
export function findCompressed(buffer: ArrayBuffer): { jobs: InflateJob[]; skip: Set<number> } {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const jobs: InflateJob[] = [];
  const skip = new Set<number>();
  const wide = view.getUint32(23, true) >= 7500;
  const size = wide ? 8 : 4;
  const word = (at: number) => (wide ? Number(view.getBigUint64(at, true)) : view.getUint32(at, true));
  const header = size * 3 + 1;

  const walk = (from: number, end: number) => {
    let at = from;
    while (at + header <= end) {
      const next = word(at);
      if (!next || next > buffer.byteLength || next <= at) return;
      const count = word(at + size);
      const nameLength = bytes[at + size * 3];
      const nameAt = at + header;
      let p = nameAt + nameLength;
      for (let i = 0; i < count; i++) {
        const type = String.fromCharCode(bytes[p]);
        const fixed = FIXED[type];
        if (fixed !== undefined) p += 1 + fixed;
        else if (type === 'S' || type === 'R') p += 5 + view.getUint32(p + 1, true);
        else if (ARRAY.has(type)) {
          const encoding = view.getUint32(p + 5, true);
          const length = view.getUint32(p + 9, true);
          if (encoding === 1) {
            const name = String.fromCharCode(...bytes.subarray(nameAt, nameAt + nameLength));
            if (UNUSED.has(name)) skip.add(p);
            else if (length >= MIN) jobs.push({ at: p, start: p + 13, length });
            p += 13 + length;
          } else p += 13 + view.getUint32(p + 1, true) * ARRAY.get(type)!;
        } else return; // Tanınmayan tür: kalanını okuyucu ele alır.
      }
      if (p < next) walk(p, next);
      at = next;
    }
  };
  walk(27, buffer.byteLength);
  return { jobs, skip };
}

const FIXED: Record<string, number> = { C: 1, B: 1, Y: 2, I: 4, F: 4, D: 8, L: 8 };
const ARRAY = new Map([['b', 1], ['c', 1], ['i', 4], ['f', 4], ['l', 8], ['d', 8]]);

export async function inflate(data: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> {
  return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
}

/** İşleri boyutlarına göre dengeli gruplara böler. */
export function balance(jobs: InflateJob[], groups: number): InflateJob[][] {
  const out = Array.from({ length: groups }, () => ({ load: 0, list: [] as InflateJob[] }));
  for (const j of [...jobs].sort((a, b) => b.length - a.length)) {
    const g = out.reduce((a, b) => (b.load < a.load ? b : a));
    g.load += j.length;
    g.list.push(j);
  }
  return out.map((g) => g.list).filter((l) => l.length);
}
