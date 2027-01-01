import type { Vector3 } from 'three';

const int = new Intl.NumberFormat('tr-TR');
export const num = (n: number) => int.format(Math.round(n));

export function short(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1e6) return `${(n / 1e3).toLocaleString('tr-TR', { maximumFractionDigits: n < 1e5 ? 1 : 0 })}K`;
  return `${(n / 1e6).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}M`;
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} bayt`;
  const units = ['KB', 'MB', 'GB'];
  let i = -1;
  do {
    n /= 1024;
    i++;
  } while (n >= 1024 && i < units.length - 1);
  return `${n.toLocaleString('tr-TR', { maximumFractionDigits: n < 10 ? 1 : 0 })} ${units[i]}`;
}

export const UNITS = {
  mm: { label: 'mm', meters: 0.001 },
  cm: { label: 'cm', meters: 0.01 },
  m: { label: 'm', meters: 1 },
  in: { label: 'inç', meters: 0.0254 },
};
export type Unit = keyof typeof UNITS;

/** Modelin cetveli: bir birimin metre karşılığı (bilinmiyorsa null) ve kullanıcının istediği gösterim birimi. */
export interface Ruler {
  unit: number | null;
  showIn?: Unit | null;
}

/** Dört anlamlı basamak: kamera yaklaştıkça da, bina boyunda da okunaklı kalır. */
const digits = (n: number, useGrouping = true) => n.toLocaleString('tr-TR', { maximumSignificantDigits: 4, useGrouping });

/** Uzunluğun yazılacağı birim; modelin birimi bilinmiyorsa null. */
export function unitFor(n: number, { unit, showIn }: Ruler): Unit | null {
  if (unit === null) return null;
  const m = n * unit;
  return showIn ?? (m >= 1 ? 'm' : m >= 0.1 ? 'cm' : 'mm');
}

/** Uzunluğun `as` birimindeki sayısı; elle düzeltilebilsin diye binlik ayracı konmaz. */
export const lengthDigits = (n: number, { unit }: Ruler, as: Unit | null, grouping = false) => digits(as ? (n * unit!) / UNITS[as].meters : n, grouping);

/** Birimi bilinen modellerde okunaklı uzunluk, bilinmeyenlerde ham değer. */
export function dimensions(v: Vector3, ruler: Ruler): { values: string[]; unit: string } {
  const list = [v.x, v.y, v.z];
  const as = unitFor(Math.max(...list), ruler);
  return { values: list.map((n) => lengthDigits(n, ruler, as, true)), unit: as ? UNITS[as].label : 'birim' };
}

export function lengthText(n: number, ruler: Ruler): string {
  const as = unitFor(n, ruler);
  return `${lengthDigits(n, ruler, as, true)} ${as ? UNITS[as].label : 'birim'}`;
}

const UNIT_WORDS: [RegExp, Unit][] = [[/^(mm|milimetre)$/, 'mm'], [/^(cm|santim|santimetre)$/, 'cm'], [/^(m|mt|metre)$/, 'm'], [/^(in|inç|inc|inch|"|″)$/, 'in']];

/** "4,6 m", "460cm", '15 inç' gibi bir uzunluk; birim yazılmamışsa `fallback` sayılır. Anlaşılmazsa null. */
export function parseLength(text: string, fallback: Unit): { meters: number; unit: Unit } | null {
  const m = /^([\d.,\s]*\d)\s*(\D*)$/.exec(text.trim());
  if (!m) return null;
  const raw = m[1].replace(/\s/g, '');
  const at = Math.max(raw.lastIndexOf(','), raw.lastIndexOf('.'));
  // Sondaki ayraç ondalıktır; aynı ayraç birden çok geçiyorsa hepsi binliktir.
  const decimal = at >= 0 && raw.indexOf(raw[at]) === at;
  const value = decimal ? +`${raw.slice(0, at).replace(/[.,]/g, '')}.${raw.slice(at + 1)}` : +raw.replace(/[.,]/g, '');
  const word = m[2].trim().toLocaleLowerCase('tr');
  const unit = word ? UNIT_WORDS.find(([r]) => r.test(word))?.[1] : fallback;
  const meters = unit && value * UNITS[unit].meters;
  return unit && meters && Number.isFinite(meters) ? { meters, unit } : null;
}

export function clock(s: number): string {
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(2).padStart(5, '0')}`;
}

export function ago(t: number): string {
  const d = Math.floor((Date.now() - t) / 86_400_000);
  if (d <= 0) return 'bugün';
  if (d === 1) return 'dün';
  if (d < 30) return `${d} gün önce`;
  return new Date(t).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' });
}

export const parentDir = (p: string) => p.split('\\').slice(0, -1).pop() ?? '';
export const leaf = (p: string) => p.replace(/\\+$/, '').split('\\').pop() || p;

/** Kaydırıcının dolu kısmı için CSS değişkeni. */
export const fill = (value: number, min: number, max: number) =>
  ({ '--fill': `${Math.min(100, Math.max(0, ((value - min) / (max - min || 1)) * 100))}%` }) as React.CSSProperties;
