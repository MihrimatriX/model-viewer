import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { dimensions, lengthText, parseLength } from '../src/format.ts';

test('uzunluk, yazıldığı gibi anlaşılır', () => {
  const read = (text: string) => {
    const v = parseLength(text, 'cm');
    return v && [+v.meters.toPrecision(12), v.unit];
  };
  assert.deepEqual(read('4,6 m'), [4.6, 'm']);
  assert.deepEqual(read('4.6m'), [4.6, 'm']);
  assert.deepEqual(read(' 460 '), [4.6, 'cm']); // Birim yazılmadı: ekranda görünen birim.
  assert.deepEqual(read('460 CM'), [4.6, 'cm']);
  assert.deepEqual(read('1.250,5 mm'), [1.2505, 'mm']);
  assert.deepEqual(read('1.250.000 mm'), [1250, 'mm']);
  assert.deepEqual(read('10 inç'), [0.254, 'in']);
  assert.deepEqual(read('10"'), [0.254, 'in']);
  for (const bad of ['', 'abc', '0', '0 m', '-3 m', '5 fil', 'm', ',']) assert.equal(read(bad), null, bad);
});

test('ölçüler modelin cetveline göre yazılır', () => {
  const size = new Vector3(17.71, 16.16, 46.09);
  assert.deepEqual(dimensions(size, { unit: 0.01 }), { values: ['17,71', '16,16', '46,09'], unit: 'cm' });
  // "cm ise m olsun": sayılar aynı, birim farklı.
  assert.deepEqual(dimensions(size, { unit: 1, showIn: 'm' }), { values: ['17,71', '16,16', '46,09'], unit: 'm' });
  // Yalnızca gösterim: boy aynı.
  assert.deepEqual(dimensions(size, { unit: 0.01, showIn: 'm' }), { values: ['0,1771', '0,1616', '0,4609'], unit: 'm' });
  assert.deepEqual(dimensions(size, { unit: null }), { values: ['17,71', '16,16', '46,09'], unit: 'birim' });
  assert.equal(lengthText(1, { unit: 0.0254, showIn: 'in' }), '1 inç');
  assert.equal(lengthText(2, { unit: 1 }), '2 m');
});
