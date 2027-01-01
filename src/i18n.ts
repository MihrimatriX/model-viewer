// Arayüz dili. Kodda metnin Türkçesi yazılır, İngilizcesi en.ts'ten gelir.
// Dil açılışta bir kez belirlenir; değiştirilince sayfa yeniden yüklenir.
import en from './en.ts';

export type Lang = 'tr' | 'en';
export const LANGS: { id: Lang; label: string }[] = [{ id: 'tr', label: 'Türkçe' }, { id: 'en', label: 'English' }];

function chosen(): string {
  if (typeof window === 'undefined') return (globalThis as { name?: string }).name || 'tr'; // Worker'a dil, adıyla geçer.
  if (window.api?.language) return window.api.language; // Masaüstünde main.cjs bilir.
  const asked = new URLSearchParams(location.search).get('dil');
  if (asked) return asked;
  try {
    const saved = JSON.parse(localStorage.getItem('model-viewer') ?? '{}') as { settings?: { language?: string } };
    if (saved.settings?.language) return saved.settings.language;
  } catch {
    // Bozuk kayıt: tarayıcının dili geçerli.
  }
  return navigator.language;
}

export const lang: Lang = chosen().toLowerCase().startsWith('tr') ? 'tr' : 'en';
export const LOCALE = lang === 'tr' ? 'tr-TR' : 'en-US';

/**
 * Metnin seçili dildeki hali. `{ad}` yerine `values.ad` yazılır.
 * Sözlükteki "{n} model|{n} models" gibi bir karşılıkta `n` 1 ise soldaki kullanılır.
 */
export function tr(text: string, values: Record<string, string | number> = {}): string {
  let out = lang === 'tr' ? text : (en[text] ?? text);
  const cut = out.indexOf('|');
  if (cut >= 0) out = String(values.n) === '1' ? out.slice(0, cut) : out.slice(cut + 1);
  return out.replace(/\{(\w+)\}/g, (all, key: string) => String(values[key] ?? all));
}

/** Aramada harf büyüklüğü ve Türkçe harf farkı gözetilmez: "KIRMIZI", "kırmızı" ve "kirmizi" aynıdır. */
export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('ı', 'i');
