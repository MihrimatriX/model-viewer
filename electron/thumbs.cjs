// Küçük resimler ayrı bir gizli pencerede üretilir: ağır bir model arayüzü dondurmaz,
// çökerse yalnızca o pencere yeniden açılır.
const { BrowserWindow, ipcMain } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ThumbQueue } = require('../shared/thumbQueue.mjs');

const VERSION = 3; // Görünüm değişirse artır: eski önbellek geçersiz olur.
const MAX_BYTES = 400 * 1024 * 1024;
const TIMEOUT = 60_000;
const PARALLEL = Math.max(1, Math.min(3, Math.floor(os.cpus().length / 4)));
const PARALLEL_BYTES = 150 * 1024 * 1024;
const IDLE_CLOSE = 45_000;

class ThumbService {
  constructor({ dir, preload, url, notify }) {
    Object.assign(this, { dir, preload, url, notify });
    this.queue = new ThumbQueue({ parallel: PARALLEL, bytes: PARALLEL_BYTES });
    this.timers = new Map();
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
    return crypto.createHash('sha1').update(`${VERSION}|${file.path.toLowerCase()}|${file.mtime}|${file.size}|${file.up ?? ''}`).digest('hex');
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
    this.queue.add(id, file);
    this.pump();
    return { pending: true };
  }

  cancel(filePath) {
    this.queue.cancel(filePath);
  }

  /** Ekrandaki model yüklenirken yeni küçük resim işine başlanmaz; süren işler biter. */
  hold(on) {
    this.held = on;
    this.pump();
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
    if (this.queue.idle) {
      this.idle = setTimeout(() => this.closeWindow(), IDLE_CLOSE);
      return;
    }
    if (this.held) return;
    this.ensureWindow();
    if (!this.ready) return;
    for (let job; (job = this.queue.next()); ) {
      const { id, file } = job;
      this.timers.set(id, setTimeout(() => this.fail('timeout', id), TIMEOUT));
      this.win.webContents.send('thumb:job', id, file);
    }
  }

  finish(id, result) {
    const job = this.queue.done(id);
    if (!job) return;
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    let record;
    if (result.image) {
      fs.writeFileSync(path.join(this.dir, `${id}.webp`), Buffer.from(result.image));
      if (result.spin) fs.writeFileSync(path.join(this.dir, `${id}-d.webp`), Buffer.from(result.spin));
      record = { url: `asset://thumb/${id}.webp`, spin: result.spin && `asset://thumb/${id}-d.webp`, ...result.info };
    } else {
      record = { error: result.error || 'failed' };
    }
    fs.writeFileSync(path.join(this.dir, `${id}.json`), JSON.stringify(record));
    this.notify(job.file.path, record, job.file.up);
    this.pump();
  }

  /** Pencere çöktü ya da bir model takıldı. Suçlu bilinmiyorsa yalnız kalan dosya hatalı sayılır, diğerleri yeniden denenir. */
  fail(reason, id) {
    this.closeWindow();
    const jobs = this.queue.active;
    this.stopTimers();
    const culprit = id ?? (jobs.length === 1 ? jobs[0].id : null);
    const guilty = jobs.filter((j) => j.id === culprit || j.retried);
    for (const j of jobs) if (!guilty.includes(j)) this.queue.retry(j);
    for (const j of guilty) this.finish(j.id, { error: reason });
    this.pump();
  }

  stopTimers() {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  closeWindow() {
    const w = this.win;
    this.win = null;
    this.ready = false;
    if (w && !w.isDestroyed()) w.destroy();
  }

  dispose() {
    clearTimeout(this.idle);
    this.stopTimers();
    this.queue.clear();
    this.closeWindow();
  }
}

module.exports = { ThumbService };
