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

/** Birimi bilinen modellerde okunaklı uzunluk, bilinmeyenlerde ham değer. */
export function dimensions(v: Vector3, unit: number | null): { values: string[]; unit: string } {
  const list = [v.x, v.y, v.z];
  const print = (k: number) => list.map((n) => (n * k).toLocaleString('tr-TR', { maximumSignificantDigits: 4 }));
  if (unit === null) return { values: print(1), unit: 'birim' };
  const max = Math.max(...list) * unit;
  if (max >= 1) return { values: print(unit), unit: 'm' };
  if (max >= 0.1) return { values: print(unit * 100), unit: 'cm' };
  return { values: print(unit * 1000), unit: 'mm' };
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
