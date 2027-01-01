/**
 * Aynı konum ve aynı öznitelikleri (normal, uv, renk) paylaşan köşeleri tek köşeye indirir.
 * Arama konum numarasına göre zincirlenir; bir konumu paylaşan farklı köşe sayısı küçük olduğundan hızlıdır.
 */
export class Welder {
  /** Eklenecek köşenin öznitelikleri; add() çağrılmadan önce doldurulur. */
  readonly row: Float32Array;
  /** Birleştirilmiş köşenin kaynak konum numarası. */
  source: Uint32Array;
  count = 0;
  private data: Float32Array;
  private next: Int32Array;
  private head: Int32Array;
  private readonly width: number;

  constructor(positions: number, width: number, expected: number) {
    this.width = width;
    this.row = new Float32Array(width);
    const cap = Math.max(64, Math.min(expected, Math.ceil(positions * 1.3)));
    this.head = new Int32Array(Math.max(1, positions)).fill(-1);
    this.source = new Uint32Array(cap);
    this.next = new Int32Array(cap);
    this.data = new Float32Array(cap * width);
  }

  add(position: number): number {
    const { row, width } = this;
    const data = this.data;
    const first = this.head[position];
    search: for (let i = first; i >= 0; i = this.next[i]) {
      const at = i * width;
      // NaN kendine eşit değildir; bozuk değerler birleştirilmez, sonsuz döngüye de girmez.
      for (let k = 0; k < width; k++) if (data[at + k] !== row[k]) continue search;
      return i;
    }
    if (this.count === this.source.length) this.grow();
    const id = this.count++;
    this.source[id] = position;
    this.next[id] = first;
    this.head[position] = id;
    for (let k = 0, at = id * width; k < width; k++) this.data[at + k] = row[k];
    return id;
  }

  /** Konum sayısı sonradan artan kaynaklar (OBJ) için. */
  ensurePositions(n: number) {
    if (n <= this.head.length) return;
    const head = new Int32Array(Math.max(n, this.head.length * 2)).fill(-1);
    head.set(this.head);
    this.head = head;
  }

  /** Öznitelik sütunlarını ayrı bir diziye çıkarır. */
  column(offset: number, size: number): Float32Array<ArrayBuffer> {
    const { data, width, count } = this;
    const out = new Float32Array(count * size);
    for (let i = 0, a = offset, b = 0; i < count; i++, a += width) for (let k = 0; k < size; k++) out[b++] = data[a + k];
    return out;
  }

  /** Aynı nesneyi yeni bir mesh için yeniden kullanır; yalnızca dokunulan konumlar temizlenir. */
  reset() {
    for (let i = 0; i < this.count; i++) this.head[this.source[i]] = -1;
    this.count = 0;
  }

  private grow() {
    const cap = this.source.length * 2;
    const copy = <T extends Uint32Array | Int32Array | Float32Array>(from: T, to: T) => (to.set(from as never), to);
    this.source = copy(this.source, new Uint32Array(cap));
    this.next = copy(this.next, new Int32Array(cap));
    this.data = copy(this.data, new Float32Array(cap * this.width));
  }
}
