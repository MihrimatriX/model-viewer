import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Clock, FileBox, Folder, FolderPlus, Moon, RefreshCw, Search, Star, Sun } from 'lucide-react';
import {
  addFolder, forgetRecent, openFiles, openPaths, removeFolder, rescan, setSettings, toggleFavorite, useStore, type Recent, type Source,
} from '../store.ts';
import { ago, bytes, fill, leaf, num, parentDir, short } from '../format.ts';
import { formats } from '../three/load.ts';
import { IconButton, openMenu } from './bits.tsx';

type Sort = 'name' | 'new' | 'size';
const EMPTY: FileInfo[] = [];
const collator = new Intl.Collator('tr', { numeric: true }); // localeCompare'den kat kat hızlıdır.

const ORDER: Record<Sort, (a: FileInfo, b: FileInfo) => number> = {
  name: (a, b) => collator.compare(a.name, b.name),
  new: (a, b) => b.mtime - a.mtime,
  size: (a, b) => b.size - a.size,
};
/** Sıralama liste başına bir kez yapılır; arama ve süzme sıralı listeyi yalnızca eler. */
const sortedLists = new WeakMap<FileInfo[], Partial<Record<Sort, FileInfo[]>>>();
function sorted(list: FileInfo[], by: Sort): FileInfo[] {
  let known = sortedLists.get(list);
  if (!known) sortedLists.set(list, (known = {}));
  return (known[by] ??= [...list].sort(ORDER[by]));
}

const haystacks = new WeakMap<FileInfo, string>();
function haystack(f: FileInfo): string {
  let h = haystacks.get(f);
  if (h === undefined) haystacks.set(f, (h = f.path.toLocaleLowerCase('tr')));
  return h;
}

let favoriteList: FileInfo[] | null = null;
let favoritePaths = new Set<string>();
function isFavorite(list: FileInfo[], path: string) {
  if (list !== favoriteList) {
    favoriteList = list;
    favoritePaths = new Set(list.map((f) => f.path));
  }
  return favoritePaths.has(path);
}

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
    const all = source.kind === 'recent' ? base : sorted(base, sort); // Son açılanlarda en yeni üstte kalır.
    if (!words.length && !exts.size) return all;
    return all.filter((f) => (!exts.size || exts.has(f.ext)) && words.every((w) => haystack(f).includes(w)));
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
            <Grid resetKey={`${JSON.stringify(source)}|${query}|${[...exts]}|${sort}`} files={files} source={source} size={size} scanning={!!scan?.scanning} searching={!!query || exts.size > 0} />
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

const GAP = 14;
const PADDING = 40;
const OVERSCAN = 2;

/** Yalnızca ekrandaki satırlar (ve birkaç fazlası) kurulur; liste uzunluğu kaydırma hızını etkilemez. */
function Grid({ files, source, size, scanning, searching, resetKey }: { files: FileInfo[]; source: Source; size: number; scanning: boolean; searching: boolean; resetKey: string }) {
  const scroller = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ width: 0, height: 0 });
  const [top, setTop] = useState(0);
  const [text, setText] = useState(66); // Kartın küçük resim altındaki yazı yüksekliği; ilk karttan ölçülür.

  useLayoutEffect(() => {
    const el = scroller.current!;
    const measure = () => {
      if (el.clientWidth) setView({ width: el.clientWidth - PADDING, height: el.clientHeight }); // Kütüphane gizliyken 0 gelir.
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const columns = Math.max(1, Math.floor((view.width + GAP) / (size + GAP)));
  const row = (view.width - GAP * (columns - 1)) / columns + text + GAP;
  const rows = Math.ceil(files.length / columns);
  const from = Math.max(0, Math.min(Math.floor(top / row), rows - 1) - OVERSCAN);
  const to = Math.min(rows, Math.ceil((top + view.height) / row) + OVERSCAN);

  useLayoutEffect(() => {
    scroller.current!.scrollTop = 0;
    setTop(0);
  }, [resetKey]);
  useLayoutEffect(() => {
    const card = grid.current?.firstElementChild as HTMLElement | null;
    if (card?.offsetWidth) setText(card.offsetHeight - card.offsetWidth);
  }, [view.width, size, files.length > 0]);

  const latest = useRef(files);
  latest.current = files;
  const playlist = useCallback(() => latest.current.map((f) => f.path), []);

  return (
    <div
      className="grid-scroll"
      ref={scroller}
      onScroll={(e) => {
        // Satır değişmedikçe yeniden çizmeye gerek yok.
        const next = Math.floor(e.currentTarget.scrollTop / row) * row;
        if (next !== top) setTop(next);
      }}
    >
      {!files.length && !scanning && <p className="empty">{emptyText(source, searching)}</p>}
      {view.width > 0 && (
        <div style={{ height: Math.max(0, rows * row - GAP) }}>
          <div className="grid" ref={grid} style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, transform: `translateY(${from * row}px)` }}>
            {files.slice(from * columns, to * columns).map((f) => <Card key={f.path} file={f} recent={source.kind === 'recent'} playlist={playlist} />)}
          </div>
        </div>
      )}
    </div>
  );
}

const thumbCache = new Map<string, ThumbRecord>();
const waiting = new Map<string, (r: ThumbRecord) => void>();
window.api.onThumb((path, record) => {
  thumbCache.set(path, record);
  waiting.get(path)?.(record);
});

function useThumb(file: FileInfo) {
  const [record, setRecord] = useState<ThumbRecord | undefined>(() => thumbCache.get(file.path));
  useEffect(() => {
    if (record) return;
    let asked = false;
    waiting.set(file.path, setRecord);
    // Hızlı kaydırırken geçilen kartlar için istek gönderilmez.
    const timer = setTimeout(() => {
      asked = true;
      void window.api.requestThumb(file).then((r) => {
        if (r.pending) return;
        thumbCache.set(file.path, r);
        setRecord(r);
      });
    }, 70);
    return () => {
      clearTimeout(timer);
      if (waiting.get(file.path) === setRecord) waiting.delete(file.path);
      if (asked) window.api.cancelThumb(file.path); // Ekrandan çıkan sıradan düşer: önce bakılan hazırlansın.
    };
  }, [file.path, record]);
  return record;
}

const Card = memo(function Card({ file, recent, playlist }: { file: FileInfo; recent: boolean; playlist: () => string[] }) {
  const thumb = useThumb(file);
  const favorite = useStore((s) => isFavorite(s.favorites, file.path));
  const open = (background = false) => openFiles([file], { background, playlist: playlist() });
  return (
    <div
      className="card"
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
          ...(recent ? [{ label: 'Listeden kaldır', run: () => forgetRecent(file.path) }] : []),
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
        <small>{recent ? ago((file as Recent).opened) : parentDir(file.path)}</small>
      </div>
    </div>
  );
});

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
    n.children.sort((a, b) => collator.compare(a.name, b.name));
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
