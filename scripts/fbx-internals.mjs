// three.js FBX okuyucusunun iç sınıfları dışa açık değildir. Hızlı geometri kurucusu (src/three/fbxFast.ts)
// bunlara ihtiyaç duyar; dosyayı kopyalamak yerine derlemede yalnızca dışa aktarım satırı eklenir.
// Vite derlemesi ve testler aynı dönüşümü kullanır.
const INTERNALS = ['GeometryParser', 'BinaryReader', 'BinaryParser'];

export const isFbxLoader = (id) => /three[\\/]examples[\\/]jsm[\\/]loaders[\\/]FBXLoader\.js(\?.*)?$/.test(id);

export function exposeFbxInternals(code) {
  for (const name of INTERNALS) {
    if (!code.includes(`class ${name} `)) throw new Error(`FBXLoader.js içinde ${name} bulunamadı; three.js sürümü değişmiş olabilir.`);
  }
  return `${code}\nexport { ${INTERNALS.join(', ')} };\nexport const releaseFbx = () => { fbxTree = undefined; connections = undefined; sceneGraph = undefined; };\n`;
}
