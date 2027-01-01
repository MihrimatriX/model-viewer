import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Clock, FileBox, Folder, FolderPlus, Moon, RefreshCw, Search, Star, Sun } from 'lucide-react';
import {
  addFolder, forgetRecent, openFiles, openPaths, removeFolder, rescan, setSettings, toggleFavorite, useStore, type Recent, type Source,
} from '../store.ts';
import { ago, bytes, fill, leaf, num, parentDir, short } from '../format.ts';
import { formats } from '../three/load.ts';
import { IconButton, openMenu } from './bits.tsx';

type Sort = 'name' | 'new' | 'size';
const PAGE = 120;
const EMPTY: FileInfo[] = [];

const join = (root: string, dir: string) => `${root.replace(/\\+$/, '')}\\${dir}`;
const pickFolders = async () => {
  for (const f of await window.api.pickFolders()) await addFolder(f);
};

export function Library({ hidden }: { hidden: boolean }) {
  const source = useStore((s) => s.source);
  const recents = useStore((s) => s.recents);
  const favorites = useStore((s) => s.favorites);
  const scan = useStore((s) => (source.kind === 'folder' ? s.scans[source.root] : undefined));
  const folders = useStore((s) => s.folders);
  const size = useStore((s) => s.settings.cardSize);
  const [query, setQuery] = useState('');
  const [exts, setExts] = useState<Set<string>>(new Set());
  const [sort, setSort] = useState<Sort>('name');

  const base: FileInfo[] = useMemo(() => {
    if (source.kind === 'recent') return recents;
    if (source.kind === 'favorites') return favorites;
    const all = scan?.files ?? EMPTY;
    const prefix = source.dir ? `${join(source.root, source.dir)}\\` : '';
    return prefix ? all.filter((f) => f.path.startsWith(prefix)) : all;
  }, [source, recents, favorites, scan?.files]);

  const extCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const f of base) m.set(f.ext, (m.get(f.ext) ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1]);
  }, [base]);

  useEffect(() => setExts(new Set()), [source]);

  const files = useMemo(() => {
    const words = query.toLocaleLowerCase('tr').split(/\s+/).filter(Boolean);
    const out = base.filter((f) => {
      if (exts.size && !exts.has(f.ext)) return false;
      if (!words.length) return true;
      const hay = f.path.toLocaleLowerCase('tr');
      return words.every((w) => hay.includes(w));
    });
    if (source.kind === 'recent') return out; // En son açılan üstte kalır.
    const by: Record<Sort, (a: FileInfo, b: FileInfo) => number> = {
      name: (a, b) => a.name.localeCompare(b.name, 'tr', { numeric: true }),
      new: (a, b) => b.mtime - a.mtime,
      size: (a, b) => b.size - a.size,
    };
    return out.sort(by[sort]);
  }, [base, query, exts, sort, source.kind]);

  const nothingYet = !folders.length && !recents.length && !favorites.length;
  const title = source.kind === 'recent' ? 'Son açılanlar' : source.kind === 'favorites' ? 'Favoriler' : leaf(source.dir || source.root);

  return (
    <div className="library" hidden={hidden}>
      <Sidebar source={source} />
      <main>
        {nothingYet ? (
          <Welcome />
        ) : (
          <>
            <div className="lib-head">
              <h1>{title}</h1>
              <span className="count">{scan?.scanning && !base.length ? 'Taranıyor…' : `${num(files.length)} model`}</span>
              {source.kind === 'folder' && (
                <IconButton icon={RefreshCw} label="Klasörü yeniden tara" className={scan?.scanning ? 'spinning' : ''} onClick={() => rescan(source.root)} />
              )}
              <span className="grow" />
              <label className="search">
                <Search size={14} aria-hidden />
                <input id="library-search" type="search" placeholder="Ad ya da klasör ara" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Model ara" />
              </label>
              {source.kind !== 'recent' && (
                <select aria-label="Sırala" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                  <option value="name">Ada göre</option>
                  <option value="new">En yeni</option>
                  <option value="size">En büyük</option>
                </select>
              )}
              <input className="size" type="range" aria-label="Küçük resim boyutu" title="Küçük resim boyutu" min={120} max={300} step={4} value={size} style={fill(size, 120, 300)} onChange={(e) => setSettings({ cardSize: +e.target.value })} />
            </div>
            {extCounts.length > 1 && (
              <div className="chips" role="group" aria-label="Biçime göre süz">
                {extCounts.map(([ext, n]) => (
                  <button
                    key={ext}
                    type="button"
                    aria-pressed={exts.has(ext)}
                    onClick={() => {
                      const next = new Set(exts);
                      if (!next.delete(ext)) next.add(ext);
                      setExts(next);
                    }}
                  >
                    {ext} <small>{num(n)}</small>
                  </button>
                ))}
              </div>
            )}
            <Grid key={`${JSON.stringify(source)}|${query}|${[...exts]}|${sort}`} files={files} source={source} size={size} scanning={!!scan?.scanning} searching={!!query || exts.size > 0} />
          </>
        )}
      </main>
    </div>
  );
}

function emptyText(source: Source, searching: boolean) {
  if (searching) return 'Aramana uyan model yok.';
  if (source.kind === 'favorites') return 'Bir modelin yıldızına basınca burada görünür.';
  if (source.kind === 'recent') return 'Açtığın modeller burada listelenir.';
  return 'Bu klasörde desteklenen model yok.';
}

function Grid({ files, source, size, scanning, searching }: { files: FileInfo[]; source: Source; size: number; scanning: boolean; searching: boolean }) {
  const [limit, setLimit] = useState(PAGE);
  const scroller = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const more = limit < files.length;
  useEffect(() => {
    if (!more) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setLimit((n) => n + PAGE), { root: scroller.current, rootMargin: '800px' });
    io.observe(end.current!);
    return () => io.disconnect();
  }, [more, limit]);

  const playlist = useMemo(() => files.map((f) => f.path), [files]);
  return (
    <div className="grid-scroll" ref={scroller}>
      {!files.length && !scanning && <p className="empty">{emptyText(source, searching)}</p>}
      <div className="grid" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${size}px, 1fr))` }}>
        {files.slice(0, limit).map((f) => <Card key={f.path} file={f} source={source} playlist={playlist} />)}
      </div>
      <div ref={end} style={{ height: 1 }} />
    </div>
  );
}

const thumbCache = new Map<string, ThumbRecord>();
const waiting = new Map<string, (r: ThumbRecord) => void>();
window.api.onThumb((path, record) => {
  thumbCache.set(path, record);
  waiting.get(path)?.(record);
});

function useThumb(file: FileInfo, ref: React.RefObject<HTMLElement | null>) {
  const [record, setRecord] = useState<ThumbRecord | undefined>(() => thumbCache.get(file.path));
  useEffect(() => {
    if (record) return;
    let asked = false;
    waiting.set(file.path, setRecord);
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting && !asked) {
          asked = true;
          void window.api.requestThumb(file).then((r) => {
            if (r.pending) return;
            thumbCache.set(file.path, r);
            setRecord(r);
          });
        } else if (!e.isIntersecting && asked) {
          asked = false; // Ekrandan çıkanı sıradan düşür: önce bakılan klasör hazırlansın.
          window.api.cancelThumb(file.path);
        }
      },
      { root: ref.current!.closest('.grid-scroll'), rootMargin: '300px' },
    );
    io.observe(ref.current!);
    return () => {
      io.disconnect();
      waiting.delete(file.path);
      if (asked) window.api.cancelThumb(file.path);
    };
  }, [file.path, record]);
  return record;
}

function Card({ file, source, playlist }: { file: FileInfo; source: Source; playlist: string[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const thumb = useThumb(file, ref);
  const favorite = useStore((s) => s.favorites.some((f) => f.path === file.path));
  const open = (background = false) => openFiles([file], { background, playlist });
  return (
    <div
      className="card"
      ref={ref}
      role="button"
      tabIndex={0}
      title={file.path}
      onClick={(e) => open(e.ctrlKey)}
      onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && open(e.ctrlKey)}
      onMouseDown={(e) => e.button === 1 && e.preventDefault()}
      onAuxClick={(e) => e.button === 1 && open(true)}
      onContextMenu={(e) =>
        openMenu(e, [
          { label: 'Aç', run: () => open() },
          { label: 'Arka planda aç', run: () => open(true) },
          { label: favorite ? 'Favorilerden çıkar' : 'Favorilere ekle', run: () => toggleFavorite(file) },
          { label: 'Klasörde göster', run: () => window.api.reveal(file.path) },
          { label: 'Dosya yolunu kopyala', run: () => window.api.copyText(file.path) },
          ...(source.kind === 'recent' ? [{ label: 'Listeden kaldır', run: () => forgetRecent(file.path) }] : []),
        ])
      }
    >
      <div className={`thumb ${thumb ? '' : 'loading'}`}>
        {thumb?.url ? <img src={thumb.url} alt="" draggable={false} /> : thumb && <FileBox size={30} strokeWidth={1.1} aria-hidden />}
        {thumb?.error && <small>{thumb.error === 'large' ? 'Büyük dosya, açınca görünür' : 'Önizleme yok'}</small>}
      </div>
      <button
        type="button"
        className={`star ${favorite ? 'on' : ''}`}
        aria-label={favorite ? 'Favorilerden çıkar' : 'Favorilere ekle'}
        onClick={(e) => {
          e.stopPropagation();
          toggleFavorite(file);
        }}
      >
        <Star size={15} aria-hidden />
      </button>
      <div className="card-text">
        <strong>{file.name.replace(/\.[^.]+$/, '')}</strong>
        <span>
          <span className="ext">{file.ext}</span>
          {bytes(file.size)}
          {!!thumb?.triangles && ` · ${short(thumb.triangles)} üçgen`}
        </span>
        <small>{source.kind === 'recent' ? ago((file as Recent).opened) : parentDir(file.path)}</small>
      </div>
    </div>
  );
}

// --- Kenar çubuğu --------------------------------------------------------------------

interface Node {
  name: string;
  dir: string;
  count: number;
  children: Node[];
}

function buildTree(root: string, files: FileInfo[]): Node {
  const top: Node = { name: leaf(root), dir: '', count: files.length, children: [] };
  const index = new Map<string, Node>([['', top]]);
  const skip = root.replace(/\\+$/, '').length + 1;
  for (const f of files) {
    let dir = '';
    let parent = top;
    for (const p of f.path.slice(skip).split('\\').slice(0, -1)) {
      dir = dir ? `${dir}\\${p}` : p;
      let n = index.get(dir);
      if (!n) {
        n = { name: p, dir, count: 0, children: [] };
        index.set(dir, n);
        parent.children.push(n);
      }
      n.count++;
      parent = n;
    }
  }
  const sort = (n: Node) => {
    n.children.sort((a, b) => a.name.localeCompare(b.name, 'tr', { numeric: true }));
    n.children.forEach(sort);
  };
  sort(top);
  return top;
}

function Sidebar({ source }: { source: Source }) {
  const folders = useStore((s) => s.folders);
  const recents = useStore((s) => s.recents.length);
  const favorites = useStore((s) => s.favorites.length);
  const theme = useStore((s) => s.settings.theme);
  const go = (s: Source) => useStore.setState({ source: s });
  return (
    <nav className="sidebar" aria-label="Kütüphane">
      <button type="button" aria-current={source.kind === 'recent'} onClick={() => go({ kind: 'recent' })}>
        <Clock size={15} aria-hidden /> <span>Son açılanlar</span> <small>{num(recents)}</small>
      </button>
      <button type="button" aria-current={source.kind === 'favorites'} onClick={() => go({ kind: 'favorites' })}>
        <Star size={15} aria-hidden /> <span>Favoriler</span> <small>{num(favorites)}</small>
      </button>
      <h2>Arşiv klasörleri</h2>
      <div className="folders">
        {folders.map((f) => <FolderTree key={f} root={f} source={source} go={go} />)}
      </div>
      <button type="button" className="add-folder" onClick={pickFolders}>
        <FolderPlus size={15} aria-hidden /> <span>Klasör ekle</span>
      </button>
      <button type="button" className="theme" onClick={() => setSettings({ theme: theme === 'dark' ? 'light' : 'dark' })}>
        {theme === 'dark' ? <Sun size={15} aria-hidden /> : <Moon size={15} aria-hidden />}
        <span>{theme === 'dark' ? 'Açık tema' : 'Koyu tema'}</span>
      </button>
    </nav>
  );
}

function FolderTree({ root, source, go }: { root: string; source: Source; go: (s: Source) => void }) {
  const scan = useStore((s) => s.scans[root]);
  const tree = useMemo(() => buildTree(root, scan?.files ?? EMPTY), [root, scan?.files]);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const row = (n: Node, depth: number): React.ReactNode => (
    <div key={n.dir || root}>
      <div className="folder-row" style={{ paddingLeft: depth * 12 }}>
        <button
          type="button"
          className={`twist ${open.has(n.dir) ? 'open' : ''}`}
          style={{ visibility: n.children.length ? 'visible' : 'hidden' }}
          aria-label={`${n.name} alt klasörleri`}
          onClick={() => {
            const next = new Set(open);
            if (!next.delete(n.dir)) next.add(n.dir);
            setOpen(next);
          }}
        >
          <ChevronRight size={13} aria-hidden />
        </button>
        <button
          type="button"
          title={n.dir ? join(root, n.dir) : root}
          aria-current={source.kind === 'folder' && source.root === root && source.dir === n.dir}
          onClick={() => go({ kind: 'folder', root, dir: n.dir })}
          onContextMenu={(e) =>
            openMenu(e, [
              { label: 'Windows’ta göster', run: () => window.api.reveal(n.dir ? join(root, n.dir) : root) },
              { label: 'Yeniden tara', run: () => rescan(root) },
              ...(n.dir ? [] : [{ label: 'Kütüphaneden çıkar', run: () => removeFolder(root), danger: true }]),
            ])
          }
        >
          {!n.dir && <Folder size={15} aria-hidden />}
          <span>{n.name}</span>
          <small>{scan?.scanning && !n.count ? '…' : num(n.count)}</small>
        </button>
      </div>
      {open.has(n.dir) && n.children.map((c) => row(c, depth + 1))}
    </div>
  );
  return <>{row(tree, 0)}</>;
}

function Welcome() {
  const groups = [...new Set(formats.map((f) => f.group))];
  return (
    <div className="welcome">
      <div className="drop-target">
        <h1>Modellerini buraya bırak</h1>
        <p>Dosyalar sekmelerde açılır. Klasör bırakırsan arşivin küçük resimlerle listelenir.</p>
        <div className="actions">
          <button type="button" className="btn primary" onClick={pickFolders}>
            <FolderPlus size={16} aria-hidden /> Arşiv klasörü ekle
          </button>
          <button type="button" className="btn solid" onClick={async () => openPaths(await window.api.pickModels())}>
            <FileBox size={16} aria-hidden /> Dosya aç
          </button>
        </div>
      </div>
      <dl className="format-list">
        {groups.map((g) => (
          <div key={g}>
            <dt>{g}</dt>
            <dd>{formats.filter((f) => f.group === g).map((f) => <span key={f.ext} title={f.name}>{f.ext}</span>)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
