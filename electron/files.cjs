// Disk erişimi: tarama kuralları shared/scan.mjs'dedir, burada yalnızca okuma vardır.
const fsp = require('node:fs/promises');
const path = require('node:path');
const { createScanner, extOf, IMAGE_EXT, SIDE_EXT } = require('../shared/scan.mjs');
const FORMATS = require('../shared/formats.json');

async function readDir(dir) {
  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory() || e.isFile()).map((e) => ({ name: e.name, dir: e.isDirectory() }));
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

const { MODEL_EXT, scanFolder, scanTextures, siblings } = createScanner(FORMATS, { readDir, describe, join: path.join, dirname: path.dirname });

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
