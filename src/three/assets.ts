/** Windows yolunu asset:// adresine çevirir. */
export function assetUrl(path: string): string {
  return 'asset://local/' + path.replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/').replace(/^([A-Za-z])%3A/, '$1:');
}

export function assetPath(url: string): string {
  const p = decodeURIComponent(new URL(url).pathname);
  return (/^\/[a-z]:/i.test(p) ? p.slice(1) : p).replace(/\//g, '\\');
}
