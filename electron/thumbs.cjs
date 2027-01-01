// Küçük resimler ayrı bir gizli pencerede üretilir: ağır bir model arayüzü dondurmaz,
// çökerse yalnızca o pencere yeniden açılır.
const { BrowserWindow, ipcMain } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const VERSION = 2; // Görünüm değişirse artır: eski önbellek geçersiz olur.
const MAX_BYTES = 400 * 1024 * 1024;
const TIMEOUT = 60_000;
// Dosyalar worker'larda çözüldüğü için birkaçı aynı anda hazırlanabilir. Bellek taşmasın diye
// aynı anda işlenen toplam boyut da sınırlıdır; tek başına büyük bir dosya yine işlenir.
const PARALLEL = Math.max(1, Math.min(3, Math.floor(os.cpus().length / 4)));
const PARALLEL_BYTES = 150 * 1024 * 1024;
const IDLE_CLOSE = 45_000;

class ThumbService {
  constructor({ dir, preload, url, notify }) {
    Object.assign(this, { dir, preload, url, notify });
    this.queue = [];
    this.active = new Map();
    this.win = null;
    this.ready = false;
    fs.mkdirSync(dir, { recursive: true });

    ipcMain.on('thumb:worker-ready', (e) => {
      if (this.win && e.sender === this.win.webContents) {
        this.ready = true;
        this.pump();
      }
    });
    ipcMain.on('thumb:worker-done', (e, id, result) => {
      this.finish(id, result);
    });
  }

  key(file) {
    return crypto.createHash('sha1').update(`${VERSION}|${file.path.toLowerCase()}|${file.mtime}|${file.size}`).digest('hex');
  }

  request(file) {
    const id = this.key(file);
    const meta = path.join(this.dir, `${id}.json`);
    if (fs.existsSync(meta)) {
      try {
        return JSON.parse(fs.readFileSync(meta, 'utf8'));
      } catch {
        fs.rmSync(meta, { force: true }); // Yarım yazılmış: yeniden üret.
      }
    }
    if (file.size > MAX_BYTES) return { error: 'large' };
    if (!this.active.has(id)) {
      this.queue = this.queue.filter((j) => j.id !== id);
      this.queue.push({ id, file }); // Son istenen önce işlenir (ekranda görünen o).
    }
    this.pump();
    return { pending: true };
  }

  cancel(filePath) {
    this.queue = this.queue.filter((j) => j.file.path !== filePath);
  }

  ensureWindow() {
    if (this.win) return;
    this.ready = false;
    this.win = new BrowserWindow({
      show: false,
      width: 400,
      height: 400,
      webPreferences: { preload: this.preload, sandbox: true, contextIsolation: true, backgroundThrottling: false },
    });
    this.win.webContents.on('render-process-gone', () => this.fail('crash'));
    this.win.loadURL(this.url);
  }

  pump() {
    clearTimeout(this.idle);
    if (!this.queue.length && !this.active.size) {
      this.idle = setTimeout(() => this.closeWindow(), IDLE_CLOSE);
      return;
    }
    if (!this.queue.length) return;
    this.ensureWindow();
    if (!this.ready) return;
    while (this.queue.length && this.active.size < PARALLEL) {
      let room = PARALLEL_BYTES;
      for (const j of this.active.values()) room -= j.file.size;
      // Son istenen önce; sığmıyorsa beklemek yerine sığan en yeni dosya öne alınır.
      const at = this.active.size ? this.queue.findLastIndex((j) => j.file.size <= room) : this.queue.length - 1;
      if (at < 0) return;
      const [next] = this.queue.splice(at, 1);
      this.active.set(next.id, { ...next, timer: setTimeout(() => this.fail('timeout', next.id), TIMEOUT) });
      this.win.webContents.send('thumb:job', next.id, next.file);
    }
  }

  finish(id, result) {
    const job = this.active.get(id);
    if (!job) return;
    clearTimeout(job.timer);
    this.active.delete(id);
    let record;
    if (result.image) {
      fs.writeFileSync(path.join(this.dir, `${id}.webp`), Buffer.from(result.image));
      record = { url: `asset://thumb/${id}.webp`, triangles: result.triangles };
    } else {
      record = { error: result.error || 'failed' };
    }
    fs.writeFileSync(path.join(this.dir, `${id}.json`), JSON.stringify(record));
    this.notify(job.file.path, record);
    this.pump();
  }

  /** Pencere çöktü ya da bir model takıldı. Suçlu bilinmiyorsa yalnız kalan dosya hatalı sayılır, diğerleri yeniden denenir. */
  fail(reason, id) {
    this.closeWindow();
    const jobs = [...this.active.values()];
    for (const j of jobs) clearTimeout(j.timer);
    const culprit = id ?? (jobs.length === 1 ? jobs[0].id : null);
    for (const j of jobs) {
      if (j.id === culprit || j.retried) continue;
      this.active.delete(j.id);
      this.queue.unshift({ id: j.id, file: j.file, retried: true });
    }
    for (const j of jobs) if (this.active.has(j.id)) this.finish(j.id, { error: reason });
    this.pump();
  }

  closeWindow() {
    const w = this.win;
    this.win = null;
    this.ready = false;
    if (w && !w.isDestroyed()) w.destroy();
  }

  dispose() {
    clearTimeout(this.idle);
    for (const j of this.active.values()) clearTimeout(j.timer);
    this.queue = [];
    this.active.clear();
    this.closeWindow();
  }
}

module.exports = { ThumbService };
