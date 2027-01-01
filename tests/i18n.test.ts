// Arayüzdeki her metnin İngilizcesi var mı, çeviriden kaçan metin kalmış mı?
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parseSync } from 'vite';
import en from '../src/en.ts';

interface Node { type: string; [key: string]: unknown }
const TURKISH = /[çğıöşüÇĞİÖŞÜ]/;
const SHOWN = new Set(['title', 'label', 'aria-label', 'placeholder', 'alt', 'text']);
/** Her iki dilde aynı yazılanlar. */
const SAME = new Set(['px', 'UV', 'Esc', 'Ctrl K', 'Ctrl E']);
/** Dosya yolu olarak saklanan adlar ve dil seçiminde kendi dilinde yazılanlar; çevrilmez. */
const KEPT = new Set(['Görseller', 'Tek dosyalar', 'Türkçe']);

const used = new Set<string>();
const loose: string[] = [];
const word = (s: string) => /\p{L}{2}/u.test(s) && !SAME.has(s.trim());

function walk(n: unknown, file: string): void {
  if (Array.isArray(n)) return n.forEach((x) => walk(x, file));
  if (!n || typeof n !== 'object') return;
  const node = n as Node;
  if (node.type === 'CallExpression' && (node.callee as Node).name === 'tr') {
    const [first, ...rest] = node.arguments as Node[];
    for (const x of first.type === 'ConditionalExpression' ? [first.consequent, first.alternate] : [first]) {
      if ((x as Node).type === 'Literal') used.add((x as Node).value as string);
    }
    return walk(rest, file);
  }
  if (node.type === 'JSXText' && word(node.value as string)) loose.push(`${file}: ${(node.value as string).trim()}`);
  if (node.type === 'JSXAttribute') {
    const value = node.value as Node | null;
    if (value?.type === 'Literal') {
      if (SHOWN.has((node.name as Node).name as string) && word(value.value as string)) loose.push(`${file}: ${value.value}`);
      return;
    }
  }
  if (node.type === 'Literal' && typeof node.value === 'string' && TURKISH.test(node.value) && !KEPT.has(node.value)) loose.push(`${file}: ${node.value}`);
  for (const [k, v] of Object.entries(node)) if (k !== 'type' && typeof v === 'object') walk(v, file);
}

for (const file of globSync('src/**/*.{ts,tsx}')) {
  if (!/(en|i18n|env\.d)\.ts$/.test(file)) walk(parseSync(file, readFileSync(file, 'utf8')).program.body, file);
}
for (const f of JSON.parse(readFileSync('shared/formats.json', 'utf8')) as { name: string; group: string }[]) for (const s of [f.name, f.group]) if (TURKISH.test(s) || s in en) used.add(s);

test('arayüzde çeviriden geçmeyen metin yok', () => assert.deepEqual(loose, []));

test('her metnin İngilizcesi var', () => assert.deepEqual([...used].filter((k) => !(k in en)), []));

test('sözlükte kullanılmayan satır yok', () => assert.deepEqual(Object.keys(en).filter((k) => !used.has(k)), []));

test('çeviri aynı değerleri taşır', () => {
  const slots = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort();
  for (const [k, v] of Object.entries(en)) for (const form of v.split('|')) assert.deepEqual(slots(form), slots(k), k);
});

test('İngilizce sayılar, çoğullar ve uzunluklar', async () => {
  (globalThis as { name?: string }).name = 'en'; // Worker'a dil böyle geçer.
  const { tr, fold } = await import('../src/i18n.ts');
  const { ago, lengthText, num, parseLength, percent } = await import('../src/format.ts');
  assert.equal(tr('{n} model', { n: 1 }), '1 model');
  assert.equal(tr('{n} model', { n: num(1200) }), '1,200 models');
  assert.equal(ago(Date.now() - 3 * 86_400_000), '3 days ago');
  assert.equal(percent(0.256), '26%');
  assert.equal(lengthText(4.6, { unit: 1 }), '4.6 m');
  assert.equal(lengthText(2, { unit: 0.0254, showIn: 'in' }), '2 in');
  assert.deepEqual(parseLength('1,200 mm', 'cm'), { meters: 1.2, unit: 'mm' });
  assert.deepEqual(parseLength('4,6 m', 'cm'), { meters: 4.6, unit: 'm' });
  assert.equal(parseLength('10 inches', 'cm')?.unit, 'in');
  assert.equal(fold('KIRMIZI İnci'), fold('kırmızı inci'));
  assert.equal(fold('kirmizi'), fold('Kırmızı'));
});

test('sürüm karşılaştırması', async () => {
  const { isNewer, findUpdate } = createRequire(import.meta.url)('../electron/update.cjs') as {
    isNewer(a: string, b: string): boolean;
    findUpdate(fetch: () => Promise<Response>, current: string): Promise<string | null>;
  };
  assert.ok(isNewer('v1.10.0', '1.9.3'));
  assert.ok(isNewer('v1.5.0', '1.5.0-0'));
  assert.ok(!isNewer('v1.4.0', '1.5.0-0'));
  for (const old of ['v1.4.0', 'v1.3.9', 'v0.9.9', '', 'son']) assert.ok(!isNewer(old, '1.4.0'), old);
  const answer = (body: unknown, ok = true) => async () => ({ ok, json: async () => body }) as Response;
  assert.equal(await findUpdate(answer({ tag_name: 'v1.5.0' }), '1.4.0'), '1.5.0');
  assert.equal(await findUpdate(answer({}, false), '1.4.0'), null);
  assert.equal(await findUpdate(async () => Promise.reject(new Error('ağ yok')), '1.4.0'), null);
});
