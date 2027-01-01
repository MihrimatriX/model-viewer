/** Modellerin okunduğu adres kökü: masaüstünde Electron'un protokolü, web'de service worker karşılar. */
let root = 'asset://local/';
let app = '/';

/** Web sürümünde `base`, uygulamanın bulunduğu adrestir. Her worker'da da bir kez çağrılır. */
export function useWebAssets(base: string) {
  app = base;
  root = `${base}dosya/`;
}
/** Worker'lara iletilecek taban; masaüstünde gerekmez. */
export const webBase = () => (app === '/' ? null : app);

/** Uygulamanın kendi dosyası (wasm, worker). */
export const appUrl = (file: string) => app + file;

/** Yolu, okunabileceği adrese çevirir. */
export function assetUrl(path: string): string {
  return root + path.replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/').replace(/^([A-Za-z])%3A/, '$1:');
}

/** Gömülü ya da çözülmüş adres: başına klasör eklenmez. */
export const isAbsolute = (url: string) => /^(blob|data|embedded):/.test(url) || url.startsWith(root);

export function assetPath(url: string): string | null {
  const { href } = new URL(url); // ".." parçaları burada çözülür.
  return href.startsWith(root) ? decodeURIComponent(href.slice(root.length)).replace(/\//g, '\\') : null;
}
