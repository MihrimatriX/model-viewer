// three.js FBX okuyucusunun en yavaş iki adımını değiştirir:
//  1. Sayı dizileri tek tek JS dizisine eklenmek yerine doğrudan tipli dizi olarak okunur.
//  2. Kemiksiz ve morph'suz geometri, köşeleri birleştirilmiş (indeksli) ve malzemeye göre gruplanmış kurulur.
// Kemikli ve morph'lu geometri three.js'in kendi yolundan gider.
import * as THREE from 'three';
import * as FBX from 'three/examples/jsm/loaders/FBXLoader.js';
import type { InflateJob } from './inflate.ts';
import { balance, findCompressed, inflate } from './inflate.ts';
import { Welder } from './weld.ts';

interface Layer {
  dataSize: number;
  buffer: ArrayLike<number>;
  indices: ArrayLike<number>;
  mappingType: string;
  referenceType: string;
}
interface GeoInfo {
  vertexPositions: ArrayLike<number>;
  vertexIndices: ArrayLike<number>;
  color?: Layer;
  material?: Layer;
  normal?: Layer;
  uv?: Layer[];
}
interface GeometryParser {
  negativeMaterialIndices: boolean;
  parseGeoNode(node: unknown, skeleton: unknown): GeoInfo;
  genGeometry(node: { attrName?: string }, skeleton: unknown, morphTargets: unknown[], transform: THREE.Matrix4): THREE.BufferGeometry;
  getNormalTangentAndBitangent(v: THREE.Vector3[]): { tangent: THREE.Vector3; bitangent: THREE.Vector3 };
}
interface BinaryReader {
  dv: DataView;
  offset: number;
  getInt64Array(n: number): number[];
  getFloat32Array(n: number): number[];
  getBooleanArray(n: number): boolean[];
}
interface Internals {
  GeometryParser: { prototype: GeometryParser };
  BinaryReader: { new (b: ArrayBuffer): BinaryReader; prototype: BinaryReader & Record<string, unknown> };
  BinaryParser: { prototype: { parseSubNode(name: string, node: Record<string, unknown>, sub: SubNode): void; parseProperty(r: BinaryReader): unknown } };
  /** Okuyucu son dosyayı modül değişkenlerinde tutar; bırakılmazsa yüzlerce MB bellekte kalır. */
  releaseFbx(): void;
}
interface SubNode {
  name: string;
  singleProperty: boolean;
  propertyList: unknown[];
  a?: unknown;
}

const { GeometryParser, BinaryReader, BinaryParser, releaseFbx } = FBX as unknown as Internals;
export { releaseFbx };

// --- Sayı dizileri -------------------------------------------------------------------

function typed<T>(Type: { new (b: ArrayBuffer): T; BYTES_PER_ELEMENT: number }) {
  return function (this: BinaryReader, size: number): T {
    const bytes = size * Type.BYTES_PER_ELEMENT;
    const start = this.dv.byteOffset + this.offset;
    this.offset += bytes;
    return new Type((this.dv.buffer as ArrayBuffer).slice(start, start + bytes)); // Dilim, hizalama sorununu da çözer.
  };
}
BinaryReader.prototype.getFloat64Array = typed(Float64Array);
BinaryReader.prototype.getInt32Array = typed(Int32Array);

// Okuyucu diziyi Array.isArray ile tanır; tipli dizi de aynı yoldan geçsin.
const parseSubNode = BinaryParser.prototype.parseSubNode;
BinaryParser.prototype.parseSubNode = function (name, node, sub) {
  const value = sub.singleProperty ? sub.propertyList[0] : undefined;
  if (value instanceof Float64Array || value instanceof Int32Array) {
    node[sub.name] = sub;
    sub.a = value;
  } else parseSubNode.call(this, name, node, sub);
};

// --- Sıkıştırılmış diziler -------------------------------------------------------------

let inflated = new Map<number, ArrayBuffer>();
let skipped = new Set<number>();

export type InflatePool = (buffer: ArrayBuffer, groups: InflateJob[][]) => Promise<[number, ArrayBuffer][]>;
const inThread: InflatePool = async (buffer, groups) =>
  Promise.all(groups.flat().map(async (j) => [j.at, await inflate(new Uint8Array(buffer, j.start, j.length))] as [number, ArrayBuffer]));

/** FBXLoader.parse çağrılmadan önce dosyadaki sıkıştırılmış dizileri açar. Metin FBX'te bir şey yapmaz. */
export async function prepareFbx(buffer: ArrayBuffer, pool: InflatePool = inThread, threads = 1) {
  inflated = new Map();
  skipped = new Set();
  if (new TextDecoder('latin1').decode(new Uint8Array(buffer, 0, Math.min(18, buffer.byteLength))) !== 'Kaydara FBX Binary') return;
  const { jobs, skip } = findCompressed(buffer);
  skipped = skip;
  if (jobs.length) inflated = new Map(await pool(buffer, balance(jobs, threads)).catch(() => []));
}

const parseProperty = BinaryParser.prototype.parseProperty;
BinaryParser.prototype.parseProperty = function (reader) {
  const at = reader.offset;
  const skip = skipped.has(at);
  const data = skip ? undefined : inflated.get(at);
  if (!skip && !data) return parseProperty.call(this, reader);
  const type = String.fromCharCode(reader.dv.getUint8(at));
  const size = reader.dv.getUint32(at + 1, true);
  reader.offset = at + 13 + reader.dv.getUint32(at + 9, true);
  if (!data) return [];
  inflated.delete(at);
  if (type === 'd') return new Float64Array(data);
  if (type === 'i') return new Int32Array(data);
  const inner = new BinaryReader(data);
  return type === 'l' ? inner.getInt64Array(size) : type === 'f' ? inner.getFloat32Array(size) : inner.getBooleanArray(size);
};

// --- Geometri ------------------------------------------------------------------------

const By = { Corner: 0, Polygon: 1, Vertex: 2, Same: 3 } as const;

const modeOf = (l: Layer) =>
  l.mappingType === 'ByPolygonVertex' ? By.Corner : l.mappingType === 'ByPolygon' ? By.Polygon : l.mappingType === 'AllSame' ? By.Same : By.Vertex;

/** Köşenin bu katmandaki veri konumu. */
function resolver(l: Layer) {
  const mode = modeOf(l);
  const { indices, dataSize } = l;
  const direct = l.referenceType !== 'IndexToDirect' || !indices.length;
  return (corner: number, polygon: number, vertex: number) => {
    const i = mode === By.Corner ? corner : mode === By.Vertex ? vertex : mode === By.Polygon ? polygon : 0;
    return (direct ? i : indices[i]) * dataSize;
  };
}

const original = GeometryParser.prototype.genGeometry;
GeometryParser.prototype.genGeometry = function (node, skeleton, morphTargets, transform) {
  if (skeleton || morphTargets.length) return original.call(this, node, skeleton, morphTargets, transform);
  return buildGeometry(this, this.parseGeoNode(node, null), transform, node.attrName);
};

function buildGeometry(parser: GeometryParser, info: GeoInfo, transform: THREE.Matrix4, name?: string): THREE.BufferGeometry {
  const pvi = info.vertexIndices;
  const src = info.vertexPositions;
  const corners = pvi.length;
  const normal = info.normal?.buffer.length ? info.normal : undefined;
  const uvs = (info.uv ?? []).filter((l) => l.buffer.length && corners);
  const multi = info.material && info.material.mappingType !== 'AllSame' ? info.material : undefined;
  const normalAt = normal && resolver(normal);
  const colorAt = info.color && resolver(info.color);
  const uvAt = uvs.map(resolver);
  const materialAt = multi && resolver(multi);

  // Köşe başına: normal (3) + renk (3) + uv (2 × kanal)
  const width = 3 + (info.color ? 3 : 0) + uvs.length * 2;
  const welder = new Welder(src.length / 3, width, corners);
  const row = welder.row;

  let indices = new Uint32Array(Math.max(3, corners * 2));
  let count = 0;
  let faceMaterial = multi ? new Int32Array(corners) : null; // Üçgen başına malzeme
  const push = (a: number, b: number, c: number, m: number) => {
    if (count + 3 > indices.length) {
      const grown = new Uint32Array(indices.length * 2);
      grown.set(indices);
      indices = grown;
    }
    if (faceMaterial) {
      const t = count / 3;
      if (t >= faceMaterial.length) {
        const grown = new Int32Array(faceMaterial.length * 2);
        grown.set(faceMaterial);
        faceMaterial = grown;
      }
      faceMaterial[t] = m;
    }
    indices[count++] = a;
    indices[count++] = b;
    indices[count++] = c;
  };

  const face: number[] = []; // Birleştirilmiş köşe numaraları
  const faceSrc: number[] = []; // Konum numaraları
  let polygon = 0;
  for (let start = 0; start < corners; polygon++) {
    let end = start;
    while (end < corners && pvi[end] >= 0) end++;
    const n = Math.min(end, corners - 1) - start + 1;
    if (n < 3) {
      start = end + 1;
      continue; // İki köşeli "yüzey" çizilemez.
    }
    for (let k = 0; k < n; k++) faceSrc[k] = pvi[start + k] < 0 ? ~pvi[start + k] : pvi[start + k];
    // Normal içermeyen dosyada yüzey düz gölgelenir: normal çokgenden hesaplanır.
    if (!normalAt) newell(src, faceSrc, n, row);
    for (let k = 0; k < n; k++) {
      const corner = start + k;
      const vertex = faceSrc[k];
      let w = 3;
      if (normalAt) {
        const at = normalAt(corner, polygon, vertex);
        row[0] = normal!.buffer[at];
        row[1] = normal!.buffer[at + 1];
        row[2] = normal!.buffer[at + 2];
      }
      if (colorAt) {
        const at = colorAt(corner, polygon, vertex);
        const b = info.color!.buffer;
        row[w++] = b[at];
        row[w++] = b[at + 1];
        row[w++] = b[at + 2];
      }
      for (let u = 0; u < uvs.length; u++) {
        const at = uvAt[u](corner, polygon, vertex);
        const b = uvs[u].buffer;
        row[w++] = b[at];
        row[w++] = b[at + 1];
      }
      face[k] = welder.add(vertex);
    }
    let m = 0;
    if (materialAt) {
      m = multi!.buffer[materialAt(start, polygon, faceSrc[0])];
      if (m < 0) {
        parser.negativeMaterialIndices = true;
        m = 0;
      }
    }
    if (n === 3) push(face[0], face[1], face[2], m);
    else if (n === 4) {
      if (splitsOnFirstDiagonal(src, faceSrc)) {
        push(face[0], face[1], face[2], m);
        push(face[0], face[2], face[3], m);
      } else {
        push(face[1], face[2], face[3], m);
        push(face[1], face[3], face[0], m);
      }
    } else {
      const v: THREE.Vector3[] = [];
      for (let k = 0; k < n; k++) v.push(new THREE.Vector3(src[faceSrc[k] * 3], src[faceSrc[k] * 3 + 1], src[faceSrc[k] * 3 + 2]));
      const { tangent, bitangent } = parser.getNormalTangentAndBitangent(v);
      const flat = v.map((p) => new THREE.Vector2(p.dot(tangent), p.dot(bitangent)));
      for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(flat, [])) push(face[a], face[b], face[c], m);
    }
    start = end + 1;
  }

  const g = new THREE.BufferGeometry();
  if (name) g.name = name;
  const unique = welder.count;
  const position = new Float32Array(unique * 3);
  for (let i = 0; i < unique; i++) {
    const s = welder.source[i] * 3;
    position[i * 3] = src[s];
    position[i * 3 + 1] = src[s + 1];
    position[i * 3 + 2] = src[s + 2];
  }
  g.setAttribute('position', new THREE.BufferAttribute(position, 3).applyMatrix4(transform));
  let w = 0;
  const column = (size: number) => {
    const out = welder.column(w, size);
    w += size;
    return new THREE.BufferAttribute(out, size);
  };
  g.setAttribute('normal', column(3).applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(transform)));
  if (!normal) g.userData.computedNormals = true;
  if (info.color) g.setAttribute('color', column(3));
  uvs.forEach((_, i) => g.setAttribute(i ? `uv${i}` : 'uv', column(2)));

  const order = faceMaterial && count ? groupByMaterial(g, indices, count, faceMaterial) : indices.subarray(0, count);
  g.setIndex(new THREE.BufferAttribute(unique <= 65535 ? new Uint16Array(order) : order.slice(), 1));
  return g;
}

/** Üçgenleri malzemeye göre sıralar: dağınık gruplar yerine malzeme başına tek çizim çağrısı. */
function groupByMaterial(g: THREE.BufferGeometry, indices: Uint32Array, count: number, material: Int32Array): Uint32Array {
  const tris = count / 3;
  const totals = new Map<number, number>();
  for (let t = 0; t < tris; t++) totals.set(material[t], (totals.get(material[t]) ?? 0) + 1);
  const cursor = new Map<number, number>();
  let at = 0;
  for (const [m, n] of [...totals].sort((a, b) => a[0] - b[0])) {
    g.addGroup(at, n * 3, m);
    cursor.set(m, at);
    at += n * 3;
  }
  if (totals.size === 1) return indices.subarray(0, count);
  const out = new Uint32Array(count);
  for (let t = 0; t < tris; t++) {
    const to = cursor.get(material[t])!;
    out[to] = indices[t * 3];
    out[to + 1] = indices[t * 3 + 1];
    out[to + 2] = indices[t * 3 + 2];
    cursor.set(material[t], to + 3);
  }
  return out;
}

function newell(p: ArrayLike<number>, face: number[], n: number, out: Float32Array) {
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < n; i++) {
    const a = face[i] * 3;
    const b = face[i + 1 === n ? 0 : i + 1] * 3;
    x += (p[a + 1] - p[b + 1]) * (p[a + 2] + p[b + 2]);
    y += (p[a + 2] - p[b + 2]) * (p[a] + p[b]);
    z += (p[a] - p[b]) * (p[a + 1] + p[b + 1]);
  }
  const l = Math.hypot(x, y, z) || 1;
  out[0] = x / l;
  out[1] = y / l;
  out[2] = z / l;
}

/** Dörtgen 0–2 köşegeninden bölünebiliyor mu? İçbükey dörtgende yanlış köşegen yüzeyi dışarı taşırır. */
function splitsOnFirstDiagonal(p: ArrayLike<number>, f: number[]) {
  const a = f[0] * 3, b = f[1] * 3, c = f[2] * 3, d = f[3] * 3;
  const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
  const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
  const wx = p[d] - p[a], wy = p[d + 1] - p[a + 1], wz = p[d + 2] - p[a + 2];
  const n1x = uy * vz - uz * vy, n1y = uz * vx - ux * vz, n1z = ux * vy - uy * vx;
  const n2x = vy * wz - vz * wy, n2y = vz * wx - vx * wz, n2z = vx * wy - vy * wx;
  return n1x * n2x + n1y * n2y + n1z * n2z >= 0;
}
