// Ağır dönüştürücüler (assimp, OpenCascade, web-ifc) ana iş parçacığını kilitlemesin diye burada çalışır.
/* global importScripts, assimpjs, occtimportjs, WebIFC */

const LIBS = new URL('../libs/', self.location.href).href;

function readSync(url) {
  const xhr = new XMLHttpRequest();
  xhr.open('GET', url, false);
  xhr.responseType = 'arraybuffer';
  try {
    xhr.send();
  } catch {
    return null;
  }
  return xhr.status === 200 && xhr.response ? new Uint8Array(xhr.response) : null;
}

async function runAssimp({ name, buffer, baseUrl }) {
  importScripts(LIBS + 'assimpjs.js');
  const ajs = await assimpjs({ locateFile: () => LIBS + 'assimpjs.wasm' });
  const cache = new Map();
  // Modelin başvurduğu yan dosyalar (animasyon, iskelet...) yalnızca istenirse okunur.
  const read = (file) => {
    const clean = file.replace(/\\/g, '/').replace(/^\.\//, '');
    if (clean === name) return new Uint8Array(buffer);
    if (!cache.has(clean)) {
      cache.set(clean, readSync(baseUrl + clean.split('/').map(encodeURIComponent).join('/')));
    }
    return cache.get(clean);
  };
  const result = ajs.ConvertFile(name, 'glb2', new Uint8Array(buffer), (f) => read(f) !== null, (f) => read(f) || new Uint8Array());
  if (!result.IsSuccess() || result.FileCount() === 0) throw new Error(result.GetErrorCode() || 'assimp');
  const glb = result.GetFile(0).GetContent().slice().buffer;
  return { payload: { glb }, transfer: [glb] };
}

async function runOcct({ name, buffer }) {
  importScripts(LIBS + 'occt-import-js.js');
  const occt = await occtimportjs({ locateFile: () => LIBS + 'occt-import-js.wasm' });
  const ext = name.split('.').pop().toLowerCase();
  const read = ext.startsWith('st') ? occt.ReadStepFile : ext.startsWith('ig') ? occt.ReadIgesFile : occt.ReadBrepFile;
  const result = read(new Uint8Array(buffer), null);
  if (!result.success) throw new Error('occt');
  // Düz JS dizileri kopyalanırken arayüzü dondurur; tipli diziler devredilir.
  const transfer = [];
  const typed = (holder, Type) => {
    if (!holder) return;
    holder.array = new Type(holder.array);
    transfer.push(holder.array.buffer);
  };
  for (const m of result.meshes) {
    typed(m.attributes.position, Float32Array);
    typed(m.attributes.normal, Float32Array);
    typed(m.index, Uint32Array);
  }
  return { payload: { root: result.root, meshes: result.meshes }, transfer };
}

async function runIfc({ buffer }) {
  importScripts(LIBS + 'web-ifc-api-iife.js');
  const api = new WebIFC.IfcAPI();
  api.SetWasmPath(LIBS, true);
  await api.Init(undefined, true);
  const id = api.OpenModel(new Uint8Array(buffer), { COORDINATE_TO_ORIGIN: true });
  if (id < 0) throw new Error('ifc');
  const elements = [];
  const transfer = [];
  api.StreamAllMeshes(id, (flat) => {
    const parts = [];
    for (let i = 0; i < flat.geometries.size(); i++) {
      const placed = flat.geometries.get(i);
      const g = api.GetGeometry(id, placed.geometryExpressID);
      const vertices = api.GetVertexArray(g.GetVertexData(), g.GetVertexDataSize()).slice();
      const indices = api.GetIndexArray(g.GetIndexData(), g.GetIndexDataSize()).slice();
      g.delete();
      if (!indices.length) continue;
      const { x, y, z, w } = placed.color;
      parts.push({ vertices, indices, color: [x, y, z, w], matrix: Array.from(placed.flatTransformation) });
      transfer.push(vertices.buffer, indices.buffer);
    }
    if (!parts.length) return;
    let name = '';
    try {
      name = api.GetLine(id, flat.expressID)?.Name?.value ?? '';
    } catch {
      // Ad okunamazsa parça yine de gösterilir.
    }
    const type = api.GetNameFromTypeCode(api.GetLineType(id, flat.expressID)) ?? '';
    elements.push({ name: name || type, type, parts });
  });
  api.CloseModel(id);
  return { payload: { elements }, transfer };
}

const ENGINES = { assimp: runAssimp, occt: runOcct, ifc: runIfc };

self.onmessage = async (e) => {
  try {
    const res = await fetch(e.data.url).catch(() => null);
    if (!res?.ok) return self.postMessage({ ok: false, code: 'missing' });
    const buffer = await res.arrayBuffer();
    if (!buffer.byteLength) return self.postMessage({ ok: false, code: 'empty' });
    self.postMessage({ read: buffer.byteLength });
    const { payload, transfer } = await ENGINES[e.data.engine]({ ...e.data, buffer });
    self.postMessage({ ok: true, ...payload }, transfer);
  } catch (err) {
    self.postMessage({ ok: false, error: String(err?.message ?? err) });
  }
};
