// Büyük OBJ dosyaları için bayt düzeyinde okuyucu. Sonuç three.js OBJLoader ile aynı nesne, malzeme ve
// yüzeyleri verir; farkı, metni satırlara bölmemesi ve köşeleri birleştirilmiş (indeksli) üretmesidir.
import * as THREE from 'three';
import { detectEncoding } from './text.ts';
import { Welder } from './weld.ts';

export interface MaterialSource {
  create(name: string): THREE.Material | undefined;
}

interface Section {
  name: string;
  smooth: boolean;
  start: number;
  count: number;
}

const NL = 10;
const CR = 13;
const BACKSLASH = 92;
const SLASH = 47;
const POW10 = Array.from({ length: 23 }, (_, i) => Number(`1e${i}`));

/** Dosyanın başvurduğu malzeme kitaplıkları (mtllib). Çoğunlukla baştadır, ama her yerde olabilir. */
export function materialLibraries(bytes: Uint8Array): string[] {
  const out: string[] = [];
  const decoder = new TextDecoder(detectEncoding(bytes));
  const word = [109, 116, 108, 108, 105, 98]; // mtllib
  for (let i = bytes.indexOf(109); i >= 0; i = bytes.indexOf(109, i + 1)) {
    if ((i && bytes[i - 1] !== NL && bytes[i - 1] !== CR) || !word.every((c, k) => bytes[i + k] === c)) continue;
    let end = i;
    while (end < bytes.length && bytes[end] !== NL && bytes[end] !== CR) end++;
    out.push(decoder.decode(bytes.subarray(i + 6, end)).trim());
  }
  return out;
}

class Floats {
  data: Float64Array;
  length = 0;
  constructor(capacity: number) {
    this.data = new Float64Array(capacity);
  }
  push3(a: number, b: number, c: number) {
    if (this.length + 3 > this.data.length) {
      const d = new Float64Array(this.data.length * 2);
      d.set(this.data);
      this.data = d;
    }
    this.data[this.length++] = a;
    this.data[this.length++] = b;
    this.data[this.length++] = c;
  }
}

export function parseObj(input: Uint8Array, materials: MaterialSource | null): THREE.Group {
  const encoding = detectEncoding(input);
  const bytes = encoding === 'utf-16le' ? new TextEncoder().encode(new TextDecoder(encoding).decode(input)) : input;
  const decoder = new TextDecoder(encoding === 'utf-16le' ? 'utf-8' : encoding);
  const end = bytes.length;
  let p = 0;

  // --- Sözcük okuma: satır sonunu aşmaz, "\" ile bölünen satırı birleştirir. ---
  const skipSpace = () => {
    while (p < end) {
      const c = bytes[p];
      if (c === 32 || c === 9 || c === CR) p++;
      else if (c === BACKSLASH && (bytes[p + 1] === NL || (bytes[p + 1] === CR && bytes[p + 2] === NL))) p += bytes[p + 1] === NL ? 2 : 3;
      else return c !== NL;
    }
    return false;
  };
  const skipLine = () => {
    const at = bytes.indexOf(NL, p);
    p = at < 0 ? end : at + 1;
  };
  const rest = () => {
    const start = p;
    skipLine();
    return decoder.decode(bytes.subarray(start, p)).trim();
  };
  const number = (): number => {
    if (!skipSpace()) return NaN;
    const start = p;
    let c = bytes[p];
    const negative = c === 45;
    if (negative || c === 43) c = bytes[++p];
    let mantissa = 0;
    let digits = 0;
    let scale = 0;
    for (; c >= 48 && c <= 57; c = bytes[++p]) {
      mantissa = mantissa * 10 + (c - 48);
      digits++;
    }
    if (c === 46) {
      for (c = bytes[++p]; c >= 48 && c <= 57; c = bytes[++p]) {
        mantissa = mantissa * 10 + (c - 48);
        digits++;
        scale--;
      }
    }
    if (digits && (c === 101 || c === 69)) {
      c = bytes[++p];
      const down = c === 45;
      if (down || c === 43) c = bytes[++p];
      let e = 0;
      for (; c >= 48 && c <= 57; c = bytes[++p]) e = e * 10 + (c - 48);
      scale += down ? -e : e;
    }
    // 2^53 altındaki mantis ve 10^22'ye kadar üs için sonuç kesindir; gerisi tarayıcıya bırakılır.
    const plain = p >= end || bytes[p] <= 32 || bytes[p] === BACKSLASH;
    if (digits && plain && mantissa <= Number.MAX_SAFE_INTEGER && scale >= -22 && scale <= 22) {
      const v = scale < 0 ? mantissa / POW10[-scale] : mantissa * POW10[scale];
      return negative ? -v : v;
    }
    while (p < end && bytes[p] > 32) p++;
    return parseFloat(decoder.decode(bytes.subarray(start, p)));
  };
  /** Tam sayı; yoksa 0 (OBJ numaraları 1'den başlar). */
  const integer = (): number => {
    let c = bytes[p];
    const negative = c === 45;
    if (negative || c === 43) c = bytes[++p];
    let v = 0;
    for (; c >= 48 && c <= 57; c = bytes[++p]) v = v * 10 + (c - 48);
    return negative ? -v : v;
  };

  const guess = Math.max(3000, end >> 5);
  const v = new Floats(guess);
  const vn = new Floats(guess);
  const vt = new Floats(guess);
  let colors: Floats | null = null;
  const color = new THREE.Color();

  const group = new THREE.Group();
  const made = new Map<string, THREE.Material>();
  const welder = new Welder(1, 8, 1 << 16); // normal 3 + uv 2 + renk 3
  const row = welder.row;

  // --- Etkin nesne ---
  let name = '';
  let declared = false;
  let smooth = true;
  let sections: Section[] = [];
  let indices = new Uint32Array(1 << 16);
  let count = 0;
  let hasUv = false;
  let hasColor = false;
  let linePoints: number[] = [];
  let lineUvs: number[] = [];
  let kind: 'Mesh' | 'Line' | 'Points' = 'Mesh';

  const length = () => (kind === 'Mesh' ? count : linePoints.length / 3);
  const closeSection = () => {
    const last = sections[sections.length - 1];
    if (last) last.count = length() - last.start;
  };

  const flush = () => {
    closeSection();
    const total = length();
    if (!total) return;
    const g = new THREE.BufferGeometry();
    const used = sections.filter((s) => s.count > 0);
    if (!used.length) used.push({ name: '', smooth, start: 0, count: total });
    if (kind === 'Mesh') {
      const n = welder.count;
      const position = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const s = welder.source[i] * 3;
        position[i * 3] = v.data[s];
        position[i * 3 + 1] = v.data[s + 1];
        position[i * 3 + 2] = v.data[s + 2];
      }
      g.setAttribute('position', new THREE.BufferAttribute(position, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(welder.column(0, 3), 3));
      if (hasUv) g.setAttribute('uv', new THREE.BufferAttribute(welder.column(3, 2), 2));
      if (hasColor) g.setAttribute('color', new THREE.BufferAttribute(welder.column(5, 3), 3));
    } else {
      g.setAttribute('position', new THREE.Float32BufferAttribute(linePoints, 3));
      if (lineUvs.length === (linePoints.length / 3) * 2) g.setAttribute('uv', new THREE.Float32BufferAttribute(lineUvs, 2));
    }

    // Aynı malzemenin dağınık bölümleri tek çizim çağrısında toplanır.
    const byMaterial = new Map<THREE.Material, Section[]>();
    for (const s of used) {
      const m = materialFor(s);
      const list = byMaterial.get(m);
      if (list) list.push(s);
      else byMaterial.set(m, [s]);
    }
    const list = [...byMaterial.keys()];
    if (kind === 'Mesh') {
      const index = welder.count <= 65535 ? new Uint16Array(count) : new Uint32Array(count);
      let at = 0;
      list.forEach((m, i) => {
        const start = at;
        for (const s of byMaterial.get(m)!) {
          index.set(indices.subarray(s.start, s.start + s.count), at);
          at += s.count;
        }
        if (list.length > 1) g.addGroup(start, at - start, i);
      });
      g.setIndex(new THREE.BufferAttribute(at === count ? index : index.slice(0, at), 1));
    } else if (used.length > 1) {
      for (const s of used) g.addGroup(s.start, s.count, list.indexOf(materialFor(s)));
    }
    const material = list.length > 1 ? list : list[0];
    const object =
      kind === 'Mesh' ? new THREE.Mesh(g, material) : kind === 'Line' ? new THREE.LineSegments(g, material) : new THREE.Points(g, material);
    object.name = name;
    group.add(object);
  };

  const materialFor = (s: Section): THREE.Material => {
    const key = `${s.name}|${kind}|${materials ? '' : `${s.smooth}|${hasColor}`}`;
    let m = made.get(key);
    if (m) return m;
    const source = materials?.create(s.name) as THREE.MeshPhongMaterial | undefined;
    if (source && kind === 'Mesh') m = source;
    else {
      const base = { name: s.name, color: source?.color ?? 0xffffff };
      if (kind === 'Line') m = new THREE.LineBasicMaterial(base);
      else if (kind === 'Points') m = new THREE.PointsMaterial({ ...base, size: source ? 10 : 1, sizeAttenuation: false });
      else m = new THREE.MeshPhongMaterial({ name: s.name, flatShading: !s.smooth, vertexColors: hasColor });
    }
    made.set(key, m);
    return m;
  };

  const startObject = (next: string) => {
    if (!declared && !length()) {
      name = next;
      declared = true;
      return;
    }
    flush();
    const last = sections[sections.length - 1];
    welder.reset();
    count = 0;
    hasUv = hasColor = false;
    linePoints = [];
    lineUvs = [];
    kind = 'Mesh';
    name = next;
    declared = true;
    smooth = true;
    // Yeni nesne, başka usemtl gelene kadar önceki malzemeyi sürdürür.
    sections = last?.name ? [{ name: last.name, smooth: last.smooth, start: 0, count: 0 }] : [];
  };

  const face: number[] = []; // v, vt, vn üçlüleri (0'dan başlar, yoksa -1)
  const ids: number[] = [];
  const addFace = () => {
    let n = 0;
    let withUv = true;
    let withNormal = true;
    const vCount = v.length / 3;
    const tCount = vt.length / 3;
    const nCount = vn.length / 3;
    while (skipSpace()) {
      const before = p;
      const a = integer();
      let t = 0;
      let m = 0;
      if (bytes[p] === SLASH) {
        p++;
        t = integer();
        if (bytes[p] === SLASH) {
          p++;
          m = integer();
        }
      }
      while (p < end && bytes[p] > 32 && bytes[p] !== BACKSLASH) p++; // Tanınmayan artık
      if (p === before) p++;
      const vi = a > 0 ? a - 1 : a + vCount;
      if (!a || vi < 0 || vi >= vCount) continue; // Dosyada olmayan köşe
      const ti = t > 0 ? t - 1 : t + tCount;
      const ni = m > 0 ? m - 1 : m + nCount;
      if (!t || ti < 0 || ti >= tCount) withUv = false;
      if (!m || ni < 0 || ni >= nCount) withNormal = false;
      face[n * 3] = vi;
      face[n * 3 + 1] = ti;
      face[n * 3 + 2] = ni;
      n++;
    }
    if (n < 3) return;
    if (kind !== 'Mesh') {
      // Kenar çizgisi ve yüzey aynı nesnede: yüzeyler esas alınır.
      kind = 'Mesh';
      linePoints = [];
      lineUvs = [];
      for (const s of sections) s.start = s.count = 0;
    }
    if (withUv) hasUv = true;
    welder.ensurePositions(vCount);
    if (count + (n - 2) * 3 > indices.length) {
      const grown = new Uint32Array(Math.max(indices.length * 2, count + n * 3));
      grown.set(indices);
      indices = grown;
    }
    const corner = (k: number) => {
      const at = k * 3;
      const ni = face[at + 2] * 3;
      if (withNormal) {
        row[0] = vn.data[ni];
        row[1] = vn.data[ni + 1];
        row[2] = vn.data[ni + 2];
      }
      const ti = face[at + 1] * 3;
      row[3] = withUv ? vt.data[ti] : 0;
      row[4] = withUv ? vt.data[ti + 1] : 0;
      const ci = face[at] * 3;
      if (colors && ci < colors.length && !Number.isNaN(colors.data[ci])) {
        hasColor = true;
        row[5] = colors.data[ci];
        row[6] = colors.data[ci + 1];
        row[7] = colors.data[ci + 2];
      } else row[5] = row[6] = row[7] = 1;
      return welder.add(face[at]);
    };
    if (withNormal) {
      for (let k = 0; k < n; k++) ids[k] = corner(k);
      for (let k = 1; k < n - 1; k++) {
        indices[count++] = ids[0];
        indices[count++] = ids[k];
        indices[count++] = ids[k + 1];
      }
    } else {
      // Normal yoksa her üçgen kendi düz normalini alır.
      for (let k = 1; k < n - 1; k++) {
        flatNormal(v.data, face[0] * 3, face[k * 3] * 3, face[(k + 1) * 3] * 3, row);
        indices[count++] = corner(0);
        indices[count++] = corner(k);
        indices[count++] = corner(k + 1);
      }
    }
  };

  const addPrimitive = (type: 'Line' | 'Points') => {
    const list: number[] = [];
    const uvs: number[] = [];
    const vCount = v.length / 3;
    const tCount = vt.length / 3;
    while (skipSpace()) {
      const a = integer();
      let t = 0;
      if (bytes[p] === SLASH) {
        p++;
        t = integer();
      }
      while (p < end && bytes[p] > 32) p++;
      const vi = a > 0 ? a - 1 : a + vCount;
      if (a && vi >= 0 && vi < vCount) list.push(vi);
      const ti = t > 0 ? t - 1 : t + tCount;
      if (t && ti >= 0 && ti < tCount) uvs.push(ti);
    }
    if (count) return; // Yüzeyli nesnedeki kenar çizgileri ayrıca çizilmez.
    kind = type;
    const put = (i: number) => linePoints.push(v.data[i * 3], v.data[i * 3 + 1], v.data[i * 3 + 2]);
    if (type === 'Points') list.forEach(put);
    else {
      for (let i = 0; i + 1 < list.length; i++) {
        put(list[i]);
        put(list[i + 1]);
      }
      for (let i = 0; i + 1 < uvs.length; i++) for (const u of [uvs[i], uvs[i + 1]]) lineUvs.push(vt.data[u * 3], vt.data[u * 3 + 1]);
    }
  };

  while (p < end) {
    if (!skipSpace()) {
      p++;
      continue;
    }
    const c = bytes[p];
    const d = bytes[p + 1];
    const spaced = d === 32 || d === 9;
    if (c === 118 /* v */) {
      if (spaced) {
        p++;
        v.push3(number(), number(), number());
        if (skipSpace()) {
          const r = number();
          const g = number();
          const b = number();
          if (!Number.isNaN(b)) {
            // Renksiz köşeler NaN ile işaretlenir: numaralar kaymasın.
            if (!colors) colors = new Floats(Math.max(3000, v.data.length));
            while (colors.length < v.length - 3) colors.push3(NaN, NaN, NaN);
            color.setRGB(r, g, b, THREE.SRGBColorSpace);
            colors.push3(color.r, color.g, color.b);
          }
        }
      } else if (d === 110 /* vn */) {
        p += 2;
        vn.push3(number(), number(), number());
      } else if (d === 116 /* vt */) {
        p += 2;
        vt.push3(number(), number(), 0);
      }
      skipLine();
    } else if (c === 102 && spaced /* f */) {
      p++;
      addFace();
      skipLine();
    } else if (c === 117 && bytes[p + 3] === 109 /* usemtl */) {
      p += 6;
      const next = rest();
      closeSection();
      const last = sections[sections.length - 1];
      if (last && !last.count) sections.pop();
      // Malzemeden önce gelen yüzeyler ilk bildirilen malzemeye girer.
      sections.push({ name: next, smooth: last?.smooth ?? smooth, start: last ? length() : 0, count: 0 });
    } else if (c === 111 || c === 103 /* o, g */) {
      p++;
      startObject(rest());
    } else if (c === 115 /* s */) {
      p++;
      const value = rest().toLowerCase();
      smooth = value !== '0' && value !== 'off';
      const last = sections[sections.length - 1];
      if (last) last.smooth = smooth;
    } else if (c === 108 && spaced /* l */) {
      p++;
      addPrimitive('Line');
      skipLine();
    } else if (c === 112 && spaced /* p */) {
      p++;
      addPrimitive('Points');
      skipLine();
    } else skipLine();
  }
  flush();

  if (!group.children.length && v.length) {
    // Yalnızca köşe içeren dosya nokta bulutudur.
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(v.data.subarray(0, v.length)), 3));
    const colored = (colors as Floats | null)?.length === v.length;
    if (colored) g.setAttribute('color', new THREE.BufferAttribute(Float32Array.from(colors!.data.subarray(0, v.length)), 3));
    group.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 1, sizeAttenuation: false, vertexColors: colored })));
  }
  return group;
}

function flatNormal(p: Float64Array, a: number, b: number, c: number, out: Float32Array) {
  const x1 = p[c] - p[b], y1 = p[c + 1] - p[b + 1], z1 = p[c + 2] - p[b + 2];
  const x2 = p[a] - p[b], y2 = p[a + 1] - p[b + 1], z2 = p[a + 2] - p[b + 2];
  const x = y1 * z2 - z1 * y2;
  const y = z1 * x2 - x1 * z2;
  const z = x1 * y2 - y1 * x2;
  const l = Math.sqrt(x * x + y * y + z * z) || 1;
  out[0] = x / l;
  out[1] = y / l;
  out[2] = z / l;
}
