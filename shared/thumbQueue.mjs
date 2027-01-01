// Küçük resim sırası: masaüstü ve web aynı sırayı izler.

/** Birlikte beliren kartlar bir kümedir: en son küme önce, küme içinde en üstteki kart önce işlenir. */
export class ThumbQueue {
  #waiting = [];
  #active = new Map();
  #batch = 0;
  #asked = 0;

  /** Dosyalar worker'larda çözüldüğü için birkaçı aynı anda hazırlanır; bellek taşmasın diye toplam boyutları sınırlıdır. */
  constructor({ parallel, bytes }) {
    this.parallel = parallel;
    this.bytes = bytes;
  }

  get active() {
    return [...this.#active.values()];
  }

  get idle() {
    return !this.#waiting.length && !this.#active.size;
  }

  add(id, file) {
    if (this.#active.has(id)) return;
    this.#waiting = this.#waiting.filter((j) => j.id !== id);
    const now = Date.now();
    if (now - this.#asked > 300) this.#batch++;
    this.#asked = now;
    this.#waiting.push({ id, file, batch: this.#batch });
  }

  /** Yarıda kalan işi en sona koyar. */
  retry({ id, file }) {
    this.#active.delete(id);
    this.#waiting.push({ id, file, batch: 0, retried: true });
  }

  cancel(path) {
    this.#waiting = this.#waiting.filter((j) => j.file.path !== path);
  }

  /** Başlatılacak sıradaki iş; yer yoksa null. Sıradaki sığmıyorsa beklemek yerine sığan ilk dosya öne alınır. */
  next() {
    if (this.#active.size >= this.parallel) return null;
    let room = this.bytes;
    for (const j of this.#active.values()) room -= j.file.size;
    let at = -1;
    this.#waiting.forEach((j, i) => {
      if ((!this.#active.size || j.file.size <= room) && (at < 0 || j.batch > this.#waiting[at].batch)) at = i;
    });
    if (at < 0) return null;
    const [job] = this.#waiting.splice(at, 1);
    this.#active.set(job.id, job);
    return job;
  }

  /** İşi bitirir; iptal edilmiş ya da bilinmeyen işte undefined. */
  done(id) {
    const job = this.#active.get(id);
    this.#active.delete(id);
    return job;
  }

  clear() {
    this.#waiting = [];
    this.#active.clear();
  }
}
