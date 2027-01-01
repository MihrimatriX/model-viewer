import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupFiles, searcher, toggleTag, type Tags } from '../src/library.ts';

const file = (path: string, size = 1): FileInfo => {
  const name = path.split('\\').pop()!;
  return { path, name, ext: name.split('.').pop()!.toLowerCase(), size, mtime: 0 };
};
const names = (files: FileInfo[]) => groupFiles(files, {}).map((g) => [g.main.ext, g.files.length]);

test('aynı klasördeki ve biçim klasörlerindeki aynı model tek grupta toplanır', () => {
  assert.deepEqual(names([file('D:\\a\\Kutu.obj'), file('D:\\a\\Kutu.fbx'), file('D:\\a\\Kutu.stl')]), [['fbx', 3]]);
  assert.deepEqual(names([file('D:\\m\\dxf\\650S.dxf'), file('D:\\m\\lwo\\650S.lwo'), file('D:\\m\\650S.obj')]), [['obj', 3]]);
  assert.deepEqual(names([file('D:\\m\\dxf\\650S.dxf'), file('D:\\m\\obj\\650S\\650S.obj')]), [['obj', 2]]);
  assert.deepEqual(names([file('D:\\HDM FBX\\HDM 06.FBX'), file('D:\\HDM obj\\HDM 06.obj')]), [['fbx', 2]]);
  assert.deepEqual(names([file('D:\\a\\Sian fbx\\Sian.fbx'), file('D:\\a\\Sian stl\\Sian.stl')]), [['fbx', 2]]);
});

test('farklı klasörlerdeki aynı ad ya da farklı ad birleşmez', () => {
  assert.equal(groupFiles([file('D:\\ev\\scene.fbx'), file('D:\\araba\\scene.obj')], {}).length, 2);
  assert.equal(groupFiles([file('D:\\a\\turbo.fbx'), file('D:\\a\\turbo2.fbx')], {}).length, 2);
});

test('kapak seçimi ve son açılan sırası', () => {
  const list = [file('D:\\a\\Kutu.stl'), file('D:\\a\\Kutu.fbx')];
  const [g] = groupFiles(list, {});
  assert.equal(groupFiles(list, { [g.key]: 'd:\\a\\kutu.stl' })[0].main.ext, 'stl');
  assert.equal(groupFiles(list, {}, true)[0].main.ext, 'stl');
});

test('etiket eklenir, hepsinde varsa kaldırılır, aramada bulunur', () => {
  let tags: Tags = toggleTag({}, ['D:\\a.fbx'], 'kırmızı');
  tags = toggleTag(tags, ['D:\\a.fbx', 'D:\\b.fbx'], 'kırmızı');
  assert.deepEqual(Object.keys(tags), ['d:\\a.fbx', 'd:\\b.fbx']);
  assert.equal(searcher('#kır', tags)!(file('D:\\b.fbx')), true);
  assert.equal(searcher('#kır', tags)!(file('D:\\kırmızı.fbx')), false);
  assert.equal(searcher('kırmızı araba', tags)!(file('D:\\Araba\\a.fbx')), false);
  assert.deepEqual(toggleTag(tags, ['D:\\a.fbx', 'D:\\b.fbx'], 'kırmızı'), {});
});
