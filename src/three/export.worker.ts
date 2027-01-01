// Dışa aktarmanın ağır yarısı: sahneyi GLB'ye yazar, köşeleri birleştirir, istenirse sadeleştirip sıkıştırır.
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { PropertyType, WebIO, type Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, simplify, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { unpackScene, type PackedScene } from './transfer.ts';

export type ExportJob =
  | { type: 'scene'; scene: PackedScene; flipV: boolean; names: string[]; small: boolean; keep: number }
  | { type: 'picture'; id: number; bytes: Uint8Array<ArrayBuffer>; mime: string };
export type ExportMessage =
  | { type: 'phase'; phase: 'geometry' | 'pictures' | 'simplify' | 'pack' }
  | { type: 'done'; bytes: Uint8Array<ArrayBuffer>; triangles: number }
  | { type: 'error'; message: string };

const send = (m: ExportMessage, transfer: Transferable[] = []) => postMessage(m, { transfer });

const pictures = new Map<number, { bytes: Uint8Array<ArrayBuffer>; mime: string }>();
let arrived = () => {};

self.onmessage = (e: MessageEvent<ExportJob>) => {
  const m = e.data;
  if (m.type === 'picture') {
    pictures.set(m.id, m);
    arrived();
  } else run(m).catch((err) => send({ type: 'error', message: err instanceof Error ? err.message : String(err) }));
};

async function run({ scene, flipV, names, small, keep }: Extract<ExportJob, { type: 'scene' }>) {
  send({ type: 'phase', phase: 'geometry' });
  // Görseller dışa aktarıcıdan geçmez (yeniden sıkıştırırdı): yerlerine tek piksel konur, sonra asılları takılır.
  const blanks = names.map(() => new OffscreenCanvas(1, 1));
  const { object, clips } = unpackScene(scene, (id) => {
    const t = new THREE.Texture(blanks[+id] as never);
    t.flipY = false;
    t.userData.picture = id;
    return t;
  });
  if (flipV) turnUvs(object);

  const exporter = new GLTFExporter();
  exporter.register((writer) => ({
    writeTexture(map: THREE.Texture, def: { source: number }) {
      (writer as unknown as { json: { images: { name?: string }[] } }).json.images[def.source].name = map.userData.picture;
    },
  }) as never);
  const glb = (await exporter.parseAsync(object, { binary: true, trs: true, onlyVisible: false, animations: clips })) as ArrayBuffer;

  const io = new WebIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
  const doc = await io.readBinary(new Uint8Array(glb));
  doc.getRoot().getAsset().generator = 'Model Viewer';
  // Dışa aktarıcı ilk kemiği kök sayar; ortak ata değilse dosya kurala uymaz. Alan isteğe bağlıdır.
  for (const skin of doc.getRoot().listSkins()) skin.setSkeleton(null);
  // Yer tutucular birbirinin aynı; görseller takılmadan birleştirilirse hepsi tek görsele iner.
  await doc.transform(dedup({ propertyTypes: [PropertyType.ACCESSOR] }), weld());
  if (keep < 1) {
    send({ type: 'phase', phase: 'simplify' });
    await MeshoptSimplifier.ready;
    // Sapma sınırı parçanın boyuna göredir. Zaten sade modellerde oran tutmayabilir; biçim bozulacağına üçgen fazla kalır.
    await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: keep, error: keep >= 0.5 ? 0.001 : keep >= 0.25 ? 0.003 : 0.008 }));
  }
  send({ type: 'phase', phase: 'pictures' });
  const used = doc.getRoot().listTextures();
  while (used.some((t) => !pictures.has(+t.getName()))) await new Promise<void>((r) => (arrived = r));
  send({ type: 'phase', phase: 'pack' });
  for (const t of used) {
    const id = +t.getName();
    const p = pictures.get(id)!;
    t.setImage(p.bytes).setMimeType(p.mime).setName(names[id]);
    if (p.mime === 'image/webp') doc.createExtension(EXTTextureWebP).setRequired(true);
  }
  await doc.transform(dedup(), prune({ keepSolidTextures: true }));
  const triangles = countTriangles(doc);
  if (small) {
    await MeshoptEncoder.ready;
    await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'high' }));
  }
  const bytes = (await io.writeBinary(doc)) as Uint8Array<ArrayBuffer>;
  send({ type: 'done', bytes, triangles }, [bytes.buffer]);
}

function turnUvs(root: THREE.Object3D) {
  const done = new Set<THREE.TypedArray>();
  root.traverse((o) => {
    const g = (o as THREE.Mesh).geometry;
    for (const [name, a] of Object.entries(g?.attributes ?? {})) {
      const uv = a as THREE.BufferAttribute;
      if (!name.startsWith('uv') || done.has(uv.array)) continue;
      done.add(uv.array);
      for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
    }
  });
}

function countTriangles(doc: Document): number {
  let n = 0;
  const visited = (mesh: ReturnType<ReturnType<Document['getRoot']>['listMeshes']>[number]) => {
    for (const p of mesh.listPrimitives()) {
      const count = p.getIndices()?.getCount() ?? p.getAttribute('POSITION')?.getCount() ?? 0;
      if (p.getMode() === 4) n += count / 3;
      else if (p.getMode() === 5 || p.getMode() === 6) n += Math.max(0, count - 2);
    }
  };
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (mesh) visited(mesh);
  }
  return Math.round(n);
}
