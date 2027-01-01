import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kindOfProperty, parseFbxLinks } from '../src/three/fbxLinks.ts';

test('3ds Max ve Maya PBR özellikleri kanala çevrilir', () => {
  assert.equal(kindOfProperty('3dsMax|main|base_color_map'), 'map');
  assert.equal(kindOfProperty('3dsMax|main|emit_color_map'), 'emissiveMap');
  assert.equal(kindOfProperty('3dsMax|main|metalness_map'), 'metalnessMap');
  assert.equal(kindOfProperty('Maya|TEX_roughness_map'), 'roughnessMap');
  assert.equal(kindOfProperty('Maya|TEX_ao_map'), 'aoMap');
  assert.equal(kindOfProperty('3dsMax|main|bump_map_amt'), null);
  assert.equal(kindOfProperty('DiffuseColor'), null);
});

const expected = [{ material: 'Boya', texture: 42, kind: 'roughnessMap' }];

test('metin FBX bağlantıları okunur', () => {
  const text = 'Material: 7, "Material::Boya", "" {\n}\n  C: "OP",42,7, "3dsMax|main|roughness_map"\n  C: "OP",43,7, "DiffuseColor"\n';
  assert.deepEqual(parseFbxLinks(new TextEncoder().encode(text).buffer), expected);
});

test('ikili FBX bağlantıları okunur', () => {
  const i64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(n)); return b; };
  const str = (s: string) => { const b = Buffer.alloc(4); b.writeUInt32LE(Buffer.byteLength(s)); return Buffer.concat([Buffer.from('S'), b, Buffer.from(s)]); };
  const data = Buffer.concat([
    Buffer.from('Kaydara FBX Binary  \0'),
    Buffer.from('\x08MaterialL'), i64(7), str('Boya\0\x01Material'),
    Buffer.from('\x01CS\x02\0\0\0OPL'), i64(42), Buffer.from('L'), i64(7), str('3dsMax|main|roughness_map'),
  ]);
  assert.deepEqual(parseFbxLinks(new Uint8Array(data).buffer), expected);
});
