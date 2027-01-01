// Disk tarama: model dosyaları, texture'lar, klasör içeriği.
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const FORMATS = require('../shared/formats.json');

const MODEL_EXT = new Set(FORMATS.map((f) => f.ext));
const SCAN_EXT = new Set(FORMATS.filter((f) => f.scan).map((f) => f.ext));
const IMAGE_EXT = new Set([
  'png', 'jpg', 'jpeg', 'jpe', 'jfif', 'webp', 'bmp', 'gif', 'avif', 'tga', 'dds',
  'tif', 'tiff', 'psd', 'exr', 'hdr', 'ktx2',
]);
// Modellerin yanında okunabilen yardımcı dosyalar.
const SIDE_EXT = new Set(['bin', 'buffer', 'mtl', 'md5anim', 'skin', 'shader', 'lws', 'material']);

const TEXTURE_DIR = /^(textures?|tex|maps?|images?|img|materials?|mats?|bitmaps?|sourceimages|dokular?|kaplama(lar)?|.*\.fbm)$/i;
const SKIP_DIR = new Set(['node_modules', '.git', '.svn', '.vs', '$recycle.bin', 'system volume information']);
const UNITY_GENERATED = new Set(['library', 'temp', 'logs', 'obj', 'usersettings']);

const collator = new Intl.Collator('tr', { numeric: true, sensitivity: 'base' });
const extOf = (p) => path.extname(p).slice(1).toLowerCase();

async function readDir(dir) {
  try {
    return await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return []; // Erişim yok ya da silinmiş: tarama bunun için durmamalı.
  }
}

async function describe(file) {
  try {
    const s = await fsp.stat(file);
    return { path: file, name: path.basename(file), ext: extOf(file), size: s.size, mtime: Math.round(s.mtimeMs) };
  } catch {
    return null;
  }
}

/** Klasördeki tüm modelleri alt klasörlerle birlikte bulur. */
async function scanFolder(root, limit = 50000) {
  const found = [];
  let queue = [root];
  while (queue.length && found.length < limit) {
    const batch = queue.splice(0, 24);
    const results = await Promise.all(
      batch.map(async (dir) => {
        const entries = await readDir(dir);
        const isUnity = entries.some((e) => e.isDirectory() && e.name === 'ProjectSettings');
        const files = [];
        const dirs = [];
        for (const e of entries) {
          const lower = e.name.toLowerCase();
          if (e.isDirectory()) {
            if (SKIP_DIR.has(lower) || (isUnity && UNITY_GENERATED.has(lower))) continue;
            dirs.push(path.join(dir, e.name));
          } else if (e.isFile() && SCAN_EXT.has(extOf(e.name))) {
            files.push(path.join(dir, e.name));
          }
        }
        return { dirs, files: (await Promise.all(files.map(describe))).filter(Boolean) };
      }),
    );
    for (const r of results) {
      found.push(...r.files);
      queue = queue.concat(r.dirs);
    }
  }
  return found.slice(0, limit);
}

/** Aynı klasördeki modeller (önceki / sonraki gezinmesi için). */
async function siblings(file) {
  const dir = path.dirname(file);
  const own = extOf(file);
  const entries = await readDir(dir);
  return entries
    .filter((e) => e.isFile() && (SCAN_EXT.has(extOf(e.name)) || extOf(e.name) === own))
    .map((e) => path.join(dir, e.name))
    .sort(collator.compare);
}

/**
 * Modelin çevresindeki texture'ları listeler. Bakılan yerler: modelin klasörü (3 seviye),
 * üst iki klasördeki "Textures", "Materials" benzeri klasörler (2 seviye).
 */
async function scanTextures(model) {
  const images = [];
  const sidecars = [];
  const seen = new Set();
  const max = 4000;
  const dir = path.dirname(model);

  async function walk(d, depth) {
    if (seen.has(d) || images.length >= max) return;
    seen.add(d);
    const subs = [];
    for (const e of await readDir(d)) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) {
        if (depth > 0 && !SKIP_DIR.has(e.name.toLowerCase())) subs.push(full);
      } else if (e.isFile()) {
        const x = extOf(e.name);
        if (IMAGE_EXT.has(x)) images.push(full);
        else if (SIDE_EXT.has(x)) sidecars.push(full);
      }
      if (images.length >= max) return;
    }
    for (const s of subs) await walk(s, depth - 1);
  }

  await walk(dir, 3);
  let up = dir;
  for (let i = 0; i < 2; i++) {
    const parent = path.dirname(up);
    if (parent === up) break;
    up = parent;
    for (const e of await readDir(up)) {
      if (e.isDirectory() && TEXTURE_DIR.test(e.name)) await walk(path.join(up, e.name), 2);
    }
  }

  // Klasörde birden çok farklı model varsa isimsiz eşleştirme güvenilmez.
  const stems = new Set(
    (await readDir(dir))
      .filter((e) => e.isFile() && MODEL_EXT.has(extOf(e.name)))
      .map((e) => path.parse(e.name).name.toLowerCase()),
  );
  return { images, sidecars, modelsInFolder: stems.size };
}

/** Bırakılan yolları model / klasör / görsel / desteklenmeyen olarak ayırır. */
async function classify(paths) {
  const out = { models: [], folders: [], images: [], unknown: [] };
  for (const p of paths) {
    let s;
    try {
      s = await fsp.stat(p);
    } catch {
      out.unknown.push(p);
      continue;
    }
    if (s.isDirectory()) out.folders.push(p);
    else if (MODEL_EXT.has(extOf(p))) out.models.push(await describe(p));
    else if (IMAGE_EXT.has(extOf(p))) out.images.push(p);
    else out.unknown.push(p);
  }
  return out;
}

module.exports = { MODEL_EXT, IMAGE_EXT, SIDE_EXT, FORMATS, extOf, describe, scanFolder, scanTextures, siblings, classify };
