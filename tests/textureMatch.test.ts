import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findReferenced, matchTextures, normalizeName, parseTextureName } from '../src/three/textureMatch.ts';

const kind = (f: string) => parseTextureName(f).kind;
const stem = (f: string) => parseTextureName(f).stem;

test('yaygın soneklerden kanal çıkarılır', () => {
  assert.equal(kind('Chair_BaseColor.png'), 'map');
  assert.equal(kind('Chair_Base_Color_2K.png'), 'map');
  assert.equal(kind('T_Rock_N.tga'), 'normalMap');
  assert.equal(kind('rock-roughness-4k.jpg'), 'roughnessMap');
  assert.equal(kind('Door_MetallicSmoothness.png'), 'metallicSmoothness');
  assert.equal(kind('Door_OcclusionRoughnessMetallic.png'), 'orm');
  assert.equal(kind('Default_metalRoughness.jpg'), 'orm');
  assert.equal(kind('Wall_MaskMap.png'), 'maskMap');
  assert.equal(kind('Cerberus_A.jpg'), 'map');
  assert.equal(kind('wood.png'), null);
  assert.equal(kind('d.png'), null);
});

test('kök ad sonek ve gürültüden arındırılır', () => {
  assert.equal(stem('Chair_Wood_BaseColor_2K.png'), 'chair wood');
  assert.equal(stem('T_Rock_N.tga'), 'rock');
  assert.equal(stem('Body_BaseColor.1001.png'), 'body');
  assert.equal(normalizeName('M_Chair_Wood'), 'chair wood');
  assert.equal(normalizeName('Metal.001'), 'metal');
});

test('DirectX normal haritası tanınır', () => {
  assert.equal(parseTextureName('Rock_Normal_DX.png').directX, true);
  assert.equal(parseTextureName('Rock_NormalGL.png').directX, false);
});

const opts = { modelName: 'C:/a/chair.fbx', soleModel: true };
const mat = (name: string, existing = {}, meshNames: string[] = []) => ({ name, existing, meshNames });

test('malzeme adına göre doğru set seçilir', () => {
  const files = ['Wood_Albedo.png', 'Wood_Normal.png', 'Metal_Albedo.png', 'Metal_Roughness.png'];
  const [a, b, c] = matchTextures([mat('M_Wood'), mat('Metal.001'), mat('Glass')], files, opts);
  assert.deepEqual(a, { map: 'Wood_Albedo.png', normalMap: 'Wood_Normal.png' });
  assert.deepEqual(b, { map: 'Metal_Albedo.png', roughnessMap: 'Metal_Roughness.png' });
  assert.deepEqual(c, {});
});

test('renk haritası biliniyorsa yalnızca aynı setin kanalları eklenir', () => {
  const files = ['x/Wood_Albedo.png', 'x/Wood_Normal.png', 'x/Metal_Normal.png'];
  const [a] = matchTextures([mat('lambert1', { map: 'x/Wood_Albedo.png' })], files, opts);
  assert.deepEqual(a, { normalMap: 'x/Wood_Normal.png' });
});

test('tek malzeme ve tek model varsa isim tutmasa da tek set atanır', () => {
  const files = ['abc_BaseColor.png', 'abc_Normal.png'];
  assert.equal(matchTextures([mat('lambert1')], files, opts)[0].map, 'abc_BaseColor.png');
  assert.deepEqual(matchTextures([mat('lambert1')], files, { ...opts, soleModel: false })[0], {});
});

test('sözcük içi rastlantılar eşleşme sayılmaz', () => {
  const [a] = matchTextures([mat('arm'), mat('leg')], ['farmhouse_Albedo.png'], opts);
  assert.deepEqual(a, {});
});

test('paketli kanal, tekil kanallarla çakışmaz', () => {
  const [a] = matchTextures([mat('Door')], ['Door_Albedo.png', 'Door_ORM.png', 'Door_Roughness.png', 'Door_Metallic.png'], opts);
  assert.deepEqual(a, { map: 'Door_Albedo.png', roughnessMap: 'Door_Roughness.png', metalnessMap: 'Door_Metallic.png' });
  const [b] = matchTextures([mat('Door')], ['Door_Albedo.png', 'Door_MetallicSmoothness.png', 'Door_Roughness.png'], opts);
  assert.deepEqual(b, { map: 'Door_Albedo.png', metallicSmoothness: 'Door_MetallicSmoothness.png' });
});

test('kopuk yol dosya adıyla, gerekirse farklı uzantıyla bulunur', () => {
  const files = ['C:\\arsiv\\a\\Wood.png', 'C:\\arsiv\\textures\\Wood.png', 'C:\\arsiv\\textures\\Skin.jpg'];
  assert.equal(findReferenced('D:\\work\\textures\\wood.PNG', files), files[1]);
  assert.equal(findReferenced('/Users/x/Skin.tga', files), files[2]);
  assert.equal(findReferenced('yok.png', files), null);
});
