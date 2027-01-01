// Yayımlanan son sürüm kurulu olandan yeni mi? GitHub'a yalnızca bu sorulur; kullanıcı ya da modelleri hakkında bir şey gönderilmez.
const PAGE = 'https://github.com/MihrimatriX/model-viewer/releases/latest';
const FEED = 'https://api.github.com/repos/MihrimatriX/model-viewer/releases/latest';

const parts = (v) => v.replace(/^v|-.*$/g, '').split('.').map(Number);

function isNewer(a, b) {
  const [x, y] = [parts(a), parts(b)];
  if (x.some(Number.isNaN)) return false;
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return b.includes('-') && !a.includes('-'); // 1.5.0-0 gibi bir ön sürümü kuran, 1.5.0 çıkınca haber alsın.
}

/** Daha yeni sürümün numarası; yoksa ya da internet yoksa null. */
async function findUpdate(fetch, current) {
  try {
    const res = await fetch(FEED, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const tag = String((await res.json()).tag_name ?? '');
    return isNewer(tag, current) ? tag.replace(/^v/, '') : null;
  } catch {
    return null;
  }
}

module.exports = { findUpdate, isNewer, PAGE };
