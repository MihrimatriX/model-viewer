// Yayımlanacak siteyi _site/ içine kurar: docs/ tanıtım sayfası (en/ altında İngilizcesi), uygulama/ web sürümü.
// SURUM_DOSYASI verilirse (GitHub'ın "releases/latest" yanıtı) sayfaya indirme düğmesi girer; yayımlanmış sürüm yoksa düğme hiç çıkmaz.
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import en from '../src/en.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const site = `${root}_site/`;
if (!existsSync(`${root}dist-web/index.html`)) throw new Error('Önce web sürümünü derle: npm run build:web');

rmSync(site, { recursive: true, force: true });
cpSync(`${root}docs`, site, { recursive: true });
cpSync(`${root}dist-web`, `${site}uygulama`, { recursive: true });

const formats = JSON.parse(readFileSync(`${root}shared/formats.json`, 'utf8'));
const groups = Map.groupBy(formats, (f) => f.group);
const list = (t) => [...groups].map(([name, all]) => `<dt>${t(name)}</dt><dd>${all.map((f) => `<span title="${t(f.name)}">${f.ext}</span>`).join(' ')}</dd>`);

const file = process.env.SURUM_DOSYASI;
const release = file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
const setup = release?.assets?.find((a) => a.name.endsWith('.exe'));
const size = setup && Math.round(setup.size / 2 ** 20);

/** webp üst bilgisinden genişlik (VP8X). */
const width = (name) => {
  const b = readFileSync(`${root}docs/img/${name}`);
  return 1 + b.readUIntLE(24, 3);
};

const LANGS = [
  {
    page: 'index.html',
    t: (text) => text,
    download: 'Windows için indir',
    note: (v) => `Sürüm ${v}. Kurulum imzasız olduğu için Windows ilk açılışta uyarabilir: Ek bilgi, sonra Yine de çalıştır.`,
    all: 'Bütün sürümler',
  },
  {
    page: 'en/index.html',
    t: (text) => en[text] ?? text,
    download: 'Download for Windows',
    note: (v) => `Version ${v}. The installer is not code-signed, so Windows may warn you the first time: choose More info, then Run anyway.`,
    all: 'All versions',
  },
];

for (const { page, t, download, note, all } of LANGS) {
  const values = {
    sayi: formats.length,
    bicimler: `<dl>${list(t).join('\n  ')}</dl>`,
    kameraW: width('kamera.webp'),
    indir: setup ? `<a class="dugme ana" href="${setup.browser_download_url}">${download}<small>${size} MB</small></a>` : '',
    acSinif: setup ? '' : 'ana',
    indirNot: setup ? `<p class="not">${note(release.tag_name.replace(/^v/, ''))} <a href="https://github.com/MihrimatriX/model-viewer/releases">${all}</a></p>` : '',
  };
  const html = readFileSync(`${site}${page}`, 'utf8').replace(/\{\{(\w+)\}\}/g, (field, key) => {
    if (!(key in values)) throw new Error(`${page}: karşılığı olmayan alan ${field}`);
    return values[key];
  });
  writeFileSync(`${site}${page}`, html);
}
console.log(`_site/ hazır: ${formats.length} biçim, ${setup ? `indirme ${release.tag_name}` : 'indirme düğmesi yok'}`);
