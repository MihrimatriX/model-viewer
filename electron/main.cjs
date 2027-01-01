const { app, BrowserWindow, protocol, net, ipcMain, dialog, shell, Menu, clipboard, nativeImage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const files = require('./files.cjs');
const { ThumbService } = require('./thumbs.cjs');
const { findUpdate, PAGE } = require('./update.cjs');

const DIST = path.join(__dirname, '..', 'dist');
const PRELOAD = path.join(__dirname, 'preload.cjs');
const TITLEBAR_HEIGHT = 40;

/** Windows pencerelerinin yazıları: [Türkçe, İngilizce]. Arayüzün metinleri src/en.ts'te. */
const TEXT = {
  open: ['Model aç', 'Open model'],
  models: ['3B modeller', '3D models'],
  all: ['Tüm dosyalar', 'All files'],
  folder: ['Arşiv klasörü ekle', 'Add archive folder'],
  texture: ['Texture seç', 'Choose a texture'],
  images: ['Görseller', 'Images'],
  shot: ['Ekran görüntüsünü kaydet', 'Save screenshot'],
  glb: ['GLB olarak kaydet', 'Save as GLB'],
  glbModel: ['GLB modeli', 'GLB model'],
};
/** Seçilen dil; seçilmediyse Windows'un dili. */
const language = () => ((readState().settings?.language ?? app.getLocale()).startsWith('tr') ? 'tr' : 'en');
const say = (key) => TEXT[key][language() === 'tr' ? 0 : 1];

// Testler kendi profiliyle çalışabilsin diye.
if (process.env.MODEL_VIEWER_DATA) app.setPath('userData', process.env.MODEL_VIEWER_DATA);

const STATE_FILE = path.join(app.getPath('userData'), 'state.json');
const THUMB_DIR = path.join(app.getPath('userData'), 'thumbs');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, codeCache: true } },
  { scheme: 'asset', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  start();
}

function start() {
  let win = null;
  let thumbs = null;
  let rendererReady = false;
  let pendingOpen = modelArgs(process.argv, process.cwd());

  app.on('second-instance', (_e, argv, cwd) => {
    openInWindow(modelArgs(argv, cwd));
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  function openInWindow(list) {
    if (!list.length) return;
    if (win && rendererReady) win.webContents.send('open-files', list);
    else pendingOpen.push(...list);
  }

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    registerProtocols();
    thumbs = new ThumbService({
      dir: THUMB_DIR,
      preload: PRELOAD,
      url: 'app://viewer/thumb.html',
      notify: (file, record, up) => win?.webContents.send('thumb:done', file, record, up),
    });
    registerIpc();
    createWindow();
  });

  app.on('window-all-closed', () => app.quit());

  function createWindow() {
    const state = readState();
    const bounds = state.window || {};
    const dark = state.settings?.theme !== 'light';
    win = new BrowserWindow({
      width: bounds.width || 1440,
      height: bounds.height || 900,
      x: bounds.x,
      y: bounds.y,
      minWidth: 920,
      minHeight: 560,
      show: false,
      title: 'Model Viewer',
      icon: path.join(DIST, 'icon.png'),
      backgroundColor: dark ? '#1d1e20' : '#e9eaec',
      titleBarStyle: 'hidden',
      titleBarOverlay: overlay(dark),
      webPreferences: { preload: PRELOAD, sandbox: true, contextIsolation: true, spellcheck: false },
    });
    if (bounds.maximized) win.maximize();
    win.once('ready-to-show', () => win.show());
    win.on('close', () => {
      const s = readState();
      s.window = { ...win.getNormalBounds(), maximized: win.isMaximized() };
      writeState(s);
      thumbs.dispose();
    });
    win.on('closed', () => (win = null));
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.on('before-input-event', (_e, input) => {
      if (input.type === 'keyDown' && input.key === 'F12' && !app.isPackaged) win.webContents.toggleDevTools();
    });
    win.loadURL('app://viewer/index.html');
  }

  function registerIpc() {
    ipcMain.handle('state:load', () => readState());
    ipcMain.on('state:save', (_e, patch) => writeState({ ...readState(), ...patch }));

    ipcMain.handle('files:classify', (_e, paths) => files.classify(paths));
    ipcMain.handle('files:describe', async (_e, paths) => Promise.all(paths.map(files.describe)));
    ipcMain.handle('files:scan', (_e, folder) => files.scanFolder(folder));
    ipcMain.handle('files:textures', (_e, model) => files.scanTextures(model));
    ipcMain.handle('files:siblings', (_e, model) => files.siblings(model));
    ipcMain.handle('files:exists', (_e, p) => fs.existsSync(p));
    ipcMain.on('files:reveal', (_e, p) => shell.showItemInFolder(p));

    ipcMain.handle('dialog:models', async () => {
      const r = await dialog.showOpenDialog(win, {
        title: say('open'),
        properties: ['openFile', 'multiSelections'],
        filters: [
          { name: say('models'), extensions: files.FORMATS.map((f) => f.ext) },
          { name: say('all'), extensions: ['*'] },
        ],
      });
      return r.canceled ? [] : r.filePaths;
    });
    ipcMain.handle('dialog:folder', async () => {
      const r = await dialog.showOpenDialog(win, { title: say('folder'), properties: ['openDirectory', 'multiSelections'] });
      return r.canceled ? [] : r.filePaths;
    });
    ipcMain.handle('dialog:image', async (_e, near) => {
      const r = await dialog.showOpenDialog(win, {
        title: say('texture'),
        defaultPath: near ? path.dirname(near) : undefined,
        properties: ['openFile'],
        filters: [{ name: say('images'), extensions: [...files.IMAGE_EXT] }],
      });
      return r.canceled ? null : r.filePaths[0];
    });

    ipcMain.handle('image:save', async (_e, bytes, name) => {
      const r = await dialog.showSaveDialog(win, {
        title: say('shot'),
        defaultPath: path.join(app.getPath('pictures'), name),
        filters: [{ name: 'PNG', extensions: ['png'] }],
      });
      if (r.canceled) return null;
      await fs.promises.writeFile(r.filePath, Buffer.from(bytes));
      return r.filePath;
    });
    ipcMain.handle('model:save', async (_e, bytes, near, name) => {
      // Aynı adda bir GLB zaten varsa (çoğu arşivde vardır) onun üzerine yazmayı önermez.
      const { dir, name: stem, ext } = path.parse(path.join(path.dirname(near), name));
      let target = path.join(dir, stem + ext);
      for (let i = 2; fs.existsSync(target); i++) target = path.join(dir, `${stem.replace(/ \(\d+\)$/, '')} (${i})${ext}`);
      const r = await dialog.showSaveDialog(win, {
        title: say('glb'),
        defaultPath: target,
        filters: [{ name: say('glbModel'), extensions: ['glb'] }],
      });
      if (r.canceled) return null;
      await fs.promises.writeFile(r.filePath, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
      return r.filePath;
    });
    ipcMain.on('image:copy', (_e, bytes) => clipboard.writeImage(nativeImage.createFromBuffer(Buffer.from(bytes))));
    ipcMain.on('text:copy', (_e, text) => clipboard.writeText(text));

    ipcMain.handle('thumb:request', (_e, file) => thumbs.request(file));
    ipcMain.on('thumb:cancel', (_e, p) => thumbs.cancel(p));
    ipcMain.on('thumb:hold', (_e, on) => thumbs.hold(on));

    ipcMain.on('window:theme', (_e, dark) => {
      win?.setTitleBarOverlay(overlay(dark));
      win?.setBackgroundColor(dark ? '#1d1e20' : '#e9eaec');
    });
    ipcMain.on('language:get', (e) => (e.returnValue = language()));
    ipcMain.on('language:set', (_e, lang) => {
      const state = readState();
      writeState({ ...state, settings: { ...state.settings, language: lang } });
      rendererReady = false;
      win?.webContents.reload();
    });
    ipcMain.handle('update:check', () => findUpdate(net.fetch, app.getVersion()));
    ipcMain.on('update:open', () => shell.openExternal(PAGE));
    ipcMain.on('renderer:ready', () => {
      rendererReady = true;
      const list = pendingOpen;
      pendingOpen = [];
      openInWindow(list);
    });
  }
}

function overlay(dark) {
  return dark
    ? { color: '#1d1e20', symbolColor: '#c9cbd0', height: TITLEBAR_HEIGHT - 1 }
    : { color: '#e9eaec', symbolColor: '#3b3d42', height: TITLEBAR_HEIGHT - 1 };
}

/** Komut satırından / "Birlikte aç" ile gelen model yolları. */
function modelArgs(argv, cwd) {
  return argv
    .slice(1)
    .filter((a) => !a.startsWith('-') && files.MODEL_EXT.has(files.extOf(a)))
    .map((a) => path.resolve(cwd, a))
    .filter((p) => fs.existsSync(p));
}

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function writeState(state) {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  const tmp = `${STATE_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state));
  fs.renameSync(tmp, STATE_FILE); // Yarım dosya kalmasın.
}

const MIME = {
  html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', wasm: 'application/wasm',
  json: 'application/json', png: 'image/png', svg: 'image/svg+xml', woff2: 'font/woff2',
};
// Modeller dış kaynak isteyemez; yalnızca yerel dosyalar okunur.
const CSP = [
  "default-src 'self'",
  "script-src 'self' blob: 'unsafe-eval' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' asset: blob: data:",
  "connect-src 'self' asset: blob: data:",
].join('; ');

function registerProtocols() {
  protocol.handle('app', async (req) => {
    const rel = decodeURIComponent(new URL(req.url).pathname);
    const file = path.normalize(path.join(DIST, rel));
    if (!file.startsWith(DIST + path.sep)) return new Response(null, { status: 403 });
    try {
      const body = await fs.promises.readFile(file);
      const ext = files.extOf(file);
      const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
      if (ext === 'html') headers['Content-Security-Policy'] = CSP;
      return new Response(body, { headers });
    } catch {
      return new Response(null, { status: 404 });
    }
  });

  protocol.handle('asset', async (req) => {
    const url = new URL(req.url);
    let file;
    if (url.hostname === 'thumb') {
      file = path.join(THUMB_DIR, path.basename(url.pathname));
    } else {
      // asset://local/C:/klasör/dosya  ya da  asset://local//sunucu/paylaşım/dosya
      let p = decodeURIComponent(url.pathname);
      if (/^\/[a-z]:/i.test(p)) p = p.slice(1);
      file = path.normalize(p);
      const ext = files.extOf(file);
      if (!files.MODEL_EXT.has(ext) && !files.IMAGE_EXT.has(ext) && !files.SIDE_EXT.has(ext)) {
        return new Response(null, { status: 403 });
      }
    }
    try {
      const res = await net.fetch(pathToFileURL(file).toString());
      const headers = new Headers(res.headers);
      headers.set('Access-Control-Allow-Origin', '*');
      return new Response(res.body, { status: 200, headers });
    } catch {
      return new Response(null, { status: 404, headers: { 'Access-Control-Allow-Origin': '*' } });
    }
  });
}
