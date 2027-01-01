// Uygulamayı örnek modelle açar; model ekrana gelmezse ya da sürüm numarası tutmazsa hata verir.
// release.yml her sürümü yayımlamadan önce kurup bununla dener.
//   node scripts/smoke.mjs "C:\…\Model Viewer.exe" [görüntü.png]
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const [exe, picture] = process.argv.slice(2);
if (!exe) throw new Error('Uygulamanın yolu verilmedi.');
const root = resolve(import.meta.dirname, '..');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const LIMIT = 60_000;

// Kendi profiliyle çalışır; kurulu uygulamanın ayarlarına dokunmaz.
const profile = mkdtempSync(join(tmpdir(), 'model-viewer-'));
const app = spawn(exe, ['--remote-debugging-port=0', join(root, 'src/web/ornek.glb')], {
  env: { ...process.env, MODEL_VIEWER_DATA: profile },
  stdio: 'ignore',
});
let exited = null;
app.once('error', (e) => (exited = e.message));
app.once('exit', (code) => (exited ??= `çıkış kodu ${code}`));

const deadline = Date.now() + LIMIT;
/** Sonuç gelene kadar yineler; süre dolarsa ya da uygulama kapanırsa hata verir. */
async function until(what, attempt) {
  while (Date.now() < deadline) {
    if (exited !== null) throw new Error(`Uygulama kapandı (${exited}).`);
    const result = await attempt();
    if (result) return result;
    await sleep(250);
  }
  throw new Error(`${LIMIT / 1000} saniyede olmadı: ${what}`);
}

/** Sayfaya bağlanır; dönen işlev DevTools komutu gönderir. */
async function connect(url, errors) {
  const socket = new WebSocket(url);
  await new Promise((ok, fail) => {
    socket.onopen = ok;
    socket.onerror = () => fail(new Error('Pencereye bağlanılamadı.'));
  });
  const waiting = new Map();
  let id = 0;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === 'Runtime.exceptionThrown') {
      const d = message.params.exceptionDetails;
      errors.push(d.exception?.description ?? d.text);
    }
    waiting.get(message.id)?.(message.result);
    waiting.delete(message.id);
  };
  return (method, params = {}) => new Promise((ok) => {
    waiting.set(++id, ok);
    socket.send(JSON.stringify({ id, method, params }));
  });
}

const STATE = `JSON.stringify({
  hud: document.querySelector('.hud')?.innerText.replace(/\\s+/g, ' '),
  alert: document.querySelector('[role=alert]')?.innerText,
  version: document.querySelector('.version')?.innerText.replace(/\\s+/g, ' '),
})`;

try {
  const page = await until('pencere açılması', async () => {
    // Boş bir port seçilir ve numarası profile yazılır.
    const port = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').then((s) => s.split('\n')[0], () => null);
    if (!port) return null;
    const list = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json(), () => []);
    return list.find((t) => t.type === 'page' && t.url.endsWith('/index.html'));
  });
  const errors = [];
  const send = await connect(page.webSocketDebuggerUrl, errors);
  await send('Runtime.enable');
  const state = await until('modelin ekrana gelmesi', async () => {
    const { result } = await send('Runtime.evaluate', { expression: STATE });
    const now = JSON.parse(result.value);
    return (now.hud || now.alert) && now;
  }).finally(async () => {
    if (!picture) return;
    await sleep(1500); // Model belirirken değil, yerine oturunca çekilsin.
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(picture, Buffer.from(shot.data, 'base64'));
  });
  if (state.alert) throw new Error(state.alert);
  if (!state.version?.includes(version)) throw new Error(`Sürüm ${version} olmalıydı, ekranda: ${state.version}`);
  if (errors.length) throw new Error(errors.join('\n'));
  console.log(`Açıldı: ${state.version} | ${state.hud}`);
} finally {
  if (exited === null) {
    const closed = new Promise((ok) => app.once('exit', ok));
    app.kill();
    await closed;
  }
  rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
process.exit(0); // Açık kalan bağlantı betiği bekletmesin.
