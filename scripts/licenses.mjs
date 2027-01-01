// Pakete giren üçüncü taraf kütüphanelerin lisans metinlerini toplar; derleme bunları lisanslar.txt olarak yazar.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
/** Bundler'ın görmediği, olduğu gibi kopyalanan paketler (copy-libs.mjs) ve çalışma ortamı. */
const COPIED = ['assimpjs', 'occt-import-js', 'rhino3dm', 'web-ifc'];

/** Derlemeye giren dosyalardan paket adlarını çıkaran eklenti. Worker'lar ayrı derlendiği için liste ortaktır. */
export function collectPackages() {
  const found = new Set(COPIED);
  return {
    found,
    plugin: () => ({
      name: 'collect-packages',
      generateBundle(_options, bundle) {
        for (const chunk of Object.values(bundle)) {
          for (const id of Object.keys(chunk.modules ?? {})) {
            const name = id.replaceAll('\\', '/').match(/.*\/node_modules\/((?:@[^/]+\/)?[^/]+)/)?.[1];
            if (name) found.add(name);
          }
        }
      },
    }),
  };
}

export function licenseText(packages) {
  const parts = [readFileSync(`${root}THIRD-PARTY-NOTICES.md`, 'utf8').trim()];
  for (const name of [...packages].sort()) {
    const dir = `${root}node_modules/${name}/`;
    if (!existsSync(`${dir}package.json`)) continue;
    const { version, license } = JSON.parse(readFileSync(`${dir}package.json`, 'utf8'));
    const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)/i.test(f));
    parts.push(`${'='.repeat(78)}\n${name} ${version} (${license})\n${'='.repeat(78)}\n\n${file ? readFileSync(dir + file, 'utf8').trim() : 'Paketin içinde ayrı bir lisans dosyası yok; yukarıdaki nota bak.'}`);
  }
  return `${parts.join('\n\n')}\n`;
}
