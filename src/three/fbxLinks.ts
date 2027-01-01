// three.js'in FBX okuyucusu 3ds Max ve Maya'nın PBR malzemelerindeki texture bağlantılarını atlar.
// Bu modül o bağlantıları dosyadan doğrudan okur: hangi malzeme, hangi texture, hangi kanal.
import { tr } from '../i18n.ts';
import type { Kind } from './textureMatch.ts';

export interface FbxLink {
  material: string;
  texture: number;
  kind: Kind;
}

// Sıra önemlidir: "base_color_map" içindeki "color", "emit_color_map"tan önce yakalanmamalı.
const KINDS: [RegExp, Kind][] = [
  [/emit|emissi/, 'emissiveMap'],
  [/norm|normalcamera/, 'normalMap'],
  [/bump/, 'bumpMap'],
  [/rough/, 'roughnessMap'],
  [/gloss/, 'gloss'],
  [/metal/, 'metalnessMap'],
  [/(^|_)ao(_|$)|occlusion/, 'aoMap'],
  [/opacity|cutout/, 'alphaMap'],
  [/base_?color|diff|tex_color|albedo/, 'map'],
];

export function kindOfProperty(property: string): Kind | null {
  if (!/^(3dsmax|maya)\|/i.test(property)) return null; // Standart bağlantıları okuyucu zaten işler.
  const name = property.split('|').pop()!.toLowerCase();
  if (/amount|weight|_on$|_amt$/.test(name)) return null;
  return KINDS.find(([re]) => re.test(name))?.[1] ?? null;
}

export function parseFbxLinks(buffer: ArrayBuffer): FbxLink[] {
  const bytes = new Uint8Array(buffer);
  const binary = new TextDecoder('latin1').decode(bytes.subarray(0, 18)) === 'Kaydara FBX Binary';
  return binary ? fromBinary(bytes) : fromText(new TextDecoder().decode(bytes));
}

function fromText(text: string): FbxLink[] {
  const names = new Map<number, string>();
  for (const m of text.matchAll(/^\s*Material:\s*(-?\d+),\s*"(?:Material::)?([^"]*)"/gm)) names.set(+m[1], m[2]);
  const out: FbxLink[] = [];
  for (const m of text.matchAll(/^\s*C:\s*"OP",\s*(-?\d+),\s*(-?\d+),\s*"([^"]+)"/gm)) add(out, names, +m[1], +m[2], m[3]);
  return out;
}

function fromBinary(bytes: Uint8Array): FbxLink[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const utf8 = new TextDecoder();
  const id = (at: number) => Number(view.getBigInt64(at, true));
  const text = (at: number): string | null => {
    if (at + 5 > bytes.length || bytes[at] !== 0x53 /* S */) return null;
    const len = view.getUint32(at + 1, true);
    if (len > 512 || at + 5 + len > bytes.length) return null;
    return utf8.decode(bytes.subarray(at + 5, at + 5 + len));
  };

  const names = new Map<number, string>();
  each(bytes, '\x08MaterialL', (at) => {
    if (at + 18 > bytes.length) return;
    const name = text(at + 18);
    if (name !== null) names.set(id(at + 10), name.split('\0')[0]);
  });
  const out: FbxLink[] = [];
  // Bağlantı düğümü: "OP" + L çocuk + L ebeveyn + S özellik adı.
  each(bytes, 'OPL', (at) => {
    if (at + 20 > bytes.length || bytes[at + 11] !== 0x4c /* L */) return;
    const property = text(at + 20);
    if (property) add(out, names, id(at + 3), id(at + 12), property);
  });
  return out;
}

function add(out: FbxLink[], names: Map<number, string>, texture: number, parent: number, property: string) {
  const material = names.get(parent);
  const kind = kindOfProperty(property);
  if (material !== undefined && kind) out.push({ material, texture, kind });
}

function each(bytes: Uint8Array, pattern: string, fn: (at: number) => void) {
  const p = [...pattern].map((c) => c.charCodeAt(0));
  for (let i = bytes.indexOf(p[0]); i >= 0; i = bytes.indexOf(p[0], i + 1)) {
    if (p.every((v, k) => bytes[i + k] === v)) fn(i);
  }
}

/** FBX başlığından sürüm ve dışa aktaran program. */
export function fbxMeta(buffer: ArrayBuffer): [string, string][] {
  const meta: [string, string][] = [];
  const head = new TextDecoder('latin1').decode(new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 16384)));
  const binary = head.startsWith('Kaydara FBX Binary');
  const version = binary ? new DataView(buffer).getUint32(23, true) : Number(head.match(/FBXVersion:\s*(\d+)/)?.[1]);
  if (version) meta.push([tr('FBX sürümü'), `${(version / 1000).toFixed(1)} ${binary ? tr('(ikili)') : tr('(metin)')}`]);
  let creator: string | undefined;
  if (binary) {
    // "Creator" düğümünün değeri: 'S' + uint32 uzunluk + metin.
    const at = head.indexOf('CreatorS');
    if (at > 0) {
      const len = new DataView(buffer).getUint32(at + 8, true);
      if (len < 200) creator = head.slice(at + 12, at + 12 + len);
    }
  } else creator = head.match(/Creator:\s*"([^"]+)"/)?.[1];
  if (creator?.trim()) meta.push([tr('Oluşturan'), creator.trim()]);
  return meta;
}
