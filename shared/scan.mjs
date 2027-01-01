// Klasör tarama kuralları. Masaüstünde Node'un, web'de tarayıcının dosya erişimiyle aynı biçimde çalışır.

/** Uzantı, noktasız ve küçük harfle; ".gitignore" gibi adlarda boş. */
export function extOf(path) {
  const name = path.slice(Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')) + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export const IMAGE_EXT = new Set([
  'png', 'jpg', 'jpeg', 'jpe', 'jfif', 'webp', 'bmp', 'gif', 'avif', 'tga', 'dds',
  'tif', 'tiff', 'psd', 'exr', 'hdr', 'ktx2',
]);
/** Modellerin yanında okunabilen yardımcı dosyalar. */
export const SIDE_EXT = new Set(['bin', 'buffer', 'mtl', 'md5anim', 'skin', 'shader', 'lws', 'material']);

const TEXTURE_DIR = /^(textures?|tex|maps?|images?|img|materials?|mats?|bitmaps?|sourceimages|dokular?|kaplama(lar)?|.*\.fbm)$/i;
const SKIP_DIR = new Set(['node_modules', '.git', '.svn', '.vs', '$recycle.bin', 'system volume information']);
const UNITY_GENERATED = new Set(['library', 'temp', 'logs', 'obj', 'usersettings']);
const collator = new Intl.Collator('tr', { numeric: true, sensitivity: 'base' });

/**
 * @param formats shared/formats.json
 * @param io.readDir(yol)  → [{ name, dir }]; okunamayan klasörde boş liste
 * @param io.describe(yol) → { path, name, ext, size, mtime } ya da null
 * @param io.join, io.dirname  Yol işlemleri
 */
export function createScanner(formats, { readDir, describe, join, dirname }) {
  const MODEL_EXT = new Set(formats.map((f) => f.ext));
  const SCAN_EXT = new Set(formats.filter((f) => f.scan).map((f) => f.ext));

  /** Klasördeki tüm modelleri alt klasörlerle birlikte bulur. */
  async function scanFolder(root, limit = 50000) {
    const found = [];
    let queue = [root];
    while (queue.length && found.length < limit) {
      const batch = queue.splice(0, 24);
      const results = await Promise.all(
        batch.map(async (dir) => {
          const entries = await readDir(dir);
          const isUnity = entries.some((e) => e.dir && e.name === 'ProjectSettings');
          const files = [];
          const dirs = [];
          for (const e of entries) {
            const lower = e.name.toLowerCase();
            if (e.dir) {
              if (SKIP_DIR.has(lower) || (isUnity && UNITY_GENERATED.has(lower))) continue;
              dirs.push(join(dir, e.name));
            } else if (SCAN_EXT.has(extOf(e.name))) {
              files.push(join(dir, e.name));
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
    const dir = dirname(file);
    const own = extOf(file);
    return (await readDir(dir))
      .filter((e) => !e.dir && (SCAN_EXT.has(extOf(e.name)) || extOf(e.name) === own))
      .map((e) => join(dir, e.name))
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
    const dir = dirname(model);

    async function walk(d, depth) {
      if (seen.has(d) || images.length >= max) return;
      seen.add(d);
      const subs = [];
      for (const e of await readDir(d)) {
        const full = join(d, e.name);
        if (e.dir) {
          if (depth > 0 && !SKIP_DIR.has(e.name.toLowerCase())) subs.push(full);
        } else {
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
      const parent = dirname(up);
      if (parent === up) break;
      up = parent;
      for (const e of await readDir(up)) {
        if (e.dir && TEXTURE_DIR.test(e.name)) await walk(join(up, e.name), 2);
      }
    }

    // Klasörde birden çok farklı model varsa isimsiz eşleştirme güvenilmez.
    const stems = new Set(
      (await readDir(dir))
        .filter((e) => !e.dir && MODEL_EXT.has(extOf(e.name)))
        .map((e) => e.name.replace(/\.[^.]*$/, '').toLowerCase()),
    );
    return { images, sidecars, modelsInFolder: stems.size };
  }

  return { MODEL_EXT, scanFolder, siblings, scanTextures };
}
