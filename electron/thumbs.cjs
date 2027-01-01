// Küçük resimler ayrı bir gizli pencerede üretilir: ağır bir model arayüzü dondurmaz,
// çökerse yalnızca o pencere yeniden açılır.
const { BrowserWindow, ipcMain } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const VERSION = 2; // Görünüm değişirse artır: eski önbellek geçersiz olur.
const MAX_BYTES = 200 * 1024 * 1024;
const TIMEOUT = 60_000;
const IDLE_CLOSE = 45_000;

class ThumbService {
  constructor({ dir, preload, url, notify }) {
    Object.assign(this, { dir, preload, url, notify });
    this.queue = [];
    this.current = null;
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
      if (this.current && this.current.id === id) this.finish(result);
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
    if (this.current?.id !== id) {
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
    if (this.current) return;
    if (!this.queue.length) {
      this.idle = setTimeout(() => this.closeWindow(), IDLE_CLOSE);
      return;
    }
    this.ensureWindow();
    if (!this.ready) return;
    this.current = this.queue.pop();
    this.timer = setTimeout(() => this.fail('timeout'), TIMEOUT);
    this.win.webContents.send('thumb:job', this.current.id, this.current.file);
  }

  finish(result) {
    clearTimeout(this.timer);
    const { id, file } = this.current;
    this.current = null;
    let record;
    if (result.image) {
      fs.writeFileSync(path.join(this.dir, `${id}.webp`), Buffer.from(result.image));
      record = { url: `asset://thumb/${id}.webp`, triangles: result.triangles };
    } else {
      record = { error: result.error || 'failed' };
    }
    fs.writeFileSync(path.join(this.dir, `${id}.json`), JSON.stringify(record));
    this.notify(file.path, record);
    this.pump();
  }

  fail(reason) {
    this.closeWindow();
    if (this.current) this.finish({ error: reason });
  }

  closeWindow() {
    const w = this.win;
    this.win = null;
    this.ready = false;
    if (w && !w.isDestroyed()) w.destroy();
  }

  dispose() {
    clearTimeout(this.idle);
    clearTimeout(this.timer);
    this.queue = [];
    this.current = null;
    this.closeWindow();
  }
}

module.exports = { ThumbService };
