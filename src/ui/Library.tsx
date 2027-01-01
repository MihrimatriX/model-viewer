import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check as CheckIcon, Eye, FileBox, FolderPlus, Layers, Menu, RefreshCw, Search, Star, Tag as TagIcon, X } from 'lucide-react';
import {
  addToCollection, allFiles, comparePair, createCollection, forgetRecent, openFiles, openPaths, openSample, peekFile, peeking, removeFromCollection, rescan, setCover, setSettings, toast,
  toggleFavorite, unlockFolders, useStore, type Recent, type Source,
} from '../store.ts';
import { groupFiles, idOf, searcher, singles, type Group } from '../library.ts';
import { ago, bytes, fill, leaf, num, parentDir, short } from '../format.ts';
import { lang, tr } from '../i18n.ts';
import { forgetsFolders, isTouch, isWeb } from '../platform.ts';
import { formats } from '../three/load.ts';
import { SPIN } from '../thumb/spin.ts';
import { IconButton, openMenu, placeItems, Popover, type MenuItem } from './bits.tsx';
import { join, pickFolders, Sidebar, startDrag } from './Sidebar.tsx';
import { TagDot, TagEditor } from './Tags.tsx';
import { useThumb } from './thumbs.ts';

type Sort = 'name' | 'new' | 'size';
const EMPTY: FileInfo[] = [];
const collator = new Intl.Collator(lang, { numeric: true }); // localeCompare'den kat kat hızlıdır.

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

let favoriteList: FileInfo[] | null = null;
let favoritePaths = new Set<string>();
function isFavorite(list: FileInfo[], files: FileInfo[]) {
  if (list !== favoriteList) {
    favoriteList = list;
    favoritePaths = new Set(list.map((f) => f.path));
  }
  return files.some((f) => favoritePaths.has(f.path));
}

const stem = (f: FileInfo) => f.name.replace(/\.[^.]+$/, '');
function useSourceFiles(source: Source): FileInfo[] {
  const recents = useStore((s) => s.recents);
  const favorites = useStore((s) => s.favorites);
  const collections = useStore((s) => s.collections);
  const tags = useStore((s) => s.tags);
  const scans = useStore((s) => s.scans);
  const scan = source.kind === 'folder' ? scans[source.root]?.files : undefined;
  // Etikette dosyalar her yerden toplanır; diğer kaynaklar taramalar değişince yeniden kurulmasın.
  const everywhere = source.kind === 'tag' ? scans : null;
  return useMemo(() => {
    if (source.kind === 'recent') return recents;
    if (source.kind === 'favorites') return favorites;
    if (source.kind === 'collection') return collections.find((c) => c.id === source.id)?.files ?? EMPTY;
    if (source.kind === 'tag') return allFiles().filter((f) => tags[idOf(f.path)]?.includes(source.tag));
    const all = scan ?? EMPTY;
    const prefix = source.dir ? `${join(source.root, source.dir)}\\` : '';
    return prefix ? all.filter((f) => f.path.startsWith(prefix)) : all;
  }, [source, recents, favorites, scan, everywhere, source.kind === 'collection' && collections, source.kind === 'tag' && tags]);
}

export function Library({ hidden }: { hidden: boolean }) {
  const source = useStore((s) => s.source);
  const scanning = useStore((s) => source.kind === 'folder' && !!s.scans[source.root]?.scanning);
  const locked = useStore((s) => source.kind === 'folder' && !!s.scans[source.root]?.locked);
  const nothingYet = useStore((s) => !s.folders.length && !s.recents.length && !s.favorites.length && !s.collections.length);
  const collection = useStore((s) => (source.kind === 'collection' ? s.collections.find((c) => c.id === source.id)?.name : undefined));
  const { cardSize: size, grouped } = useStore((s) => s.settings);
  const covers = useStore((s) => s.covers);
  const tags = useStore((s) => s.tags);
  const [query, setQuery] = useState('');
  const [exts, setExts] = useState<Set<string>>(new Set());
  const [sort, setSort] = useState<Sort>('name');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [nav, setNav] = useState(false); // Dar ekranda kenar çubuğu üste açılır.

  const base = useSourceFiles(source);
  const extCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const f of base) m.set(f.ext, (m.get(f.ext) ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1]);
  }, [base]);

  useEffect(() => {
    setExts(new Set());
    setPicked(new Set());
    setNav(false);
  }, [source]);

  const all = useMemo(() => {
    const list = source.kind === 'recent' ? base : sorted(base, sort); // Son açılanlarda en yeni üstte kalır.
    return grouped ? groupFiles(list, covers, source.kind === 'recent') : singles(list);
  }, [base, sort, grouped, covers, source.kind]);
  const groups = useMemo(() => {
    const match = searcher(query, tags);
    if (!match && !exts.size) return all;
    const out: Group[] = [];
    for (const g of all) {
      // Biçim süzülürken kartta o biçim gösterilir.
      const main = exts.size ? g.files.find((f) => exts.has(f.ext)) : g.main;
      if (main && (!match || g.files.some(match))) out.push(main === g.main ? g : { ...g, main });
    }
    return out;
  }, [all, query, exts, tags]);
  const fileCount = useMemo(() => groups.reduce((n, g) => n + g.files.length, 0), [groups]);

  const title = { recent: tr('Son açılanlar'), favorites: tr('Favoriler'), collection: collection ?? '', tag: source.kind === 'tag' ? source.tag : '', folder: source.kind === 'folder' ? leaf(source.dir || source.root) : '' }[source.kind];
  const selection = useMemo(() => groups.filter((g) => picked.has(g.key)), [groups, picked]);

  return (
    <div className={`library ${nav ? 'nav-open' : ''}`} hidden={hidden}>
      <Sidebar source={source} />
      <div className="nav-back" onClick={() => setNav(false)} />
      <main>
        <LockedNote />
        {nothingYet ? (
          <Welcome />
        ) : (
          <>
            <div className="lib-head">
              <IconButton icon={Menu} label={tr('Klasörler ve koleksiyonlar')} className="nav-button" active={nav} onClick={() => setNav(!nav)} />
              {source.kind === 'tag' && <TagDot tag={source.tag} />}
              <h1>{title}</h1>
              <span className="count">
                {scanning && !base.length ? tr('Taranıyor…') : locked ? tr('İzin bekliyor') : tr('{n} model', { n: num(groups.length) })}
                {fileCount > groups.length && ` · ${tr('{n} dosya', { n: num(fileCount) })}`}
              </span>
              {source.kind === 'folder' && (
                <IconButton icon={RefreshCw} label={tr('Klasörü yeniden tara')} className={scanning ? 'spinning' : ''} onClick={() => rescan(source.root)} />
              )}
              <span className="grow" />
              <label className="search">
                <Search size={14} aria-hidden />
                <input id="library-search" type="search" placeholder={tr('Ad, klasör ya da #etiket ara')} value={query} onChange={(e) => setQuery(e.target.value)} aria-label={tr('Model ara')} />
              </label>
              {source.kind !== 'recent' && (
                <select aria-label={tr('Sırala')} value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                  <option value="name">{tr('Ada göre')}</option>
                  <option value="new">{tr('En yeni')}</option>
                  <option value="size">{tr('En büyük')}</option>
                </select>
              )}
              <IconButton icon={Layers} label={tr('Aynı modelin biçimlerini tek kartta topla')} active={grouped} onClick={() => setSettings({ grouped: !grouped })} />
              <input className="size" type="range" aria-label={tr('Kart boyutu')} title={tr('Kart boyutu')} min={150} max={380} step={2} value={size} style={fill(size, 150, 380)} onChange={(e) => setSettings({ cardSize: +e.target.value })} />
            </div>
            {extCounts.length > 1 && (
              <div className="chips" role="group" aria-label={tr('Biçime göre süz')}>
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
            <Grid
              resetKey={`${JSON.stringify(source)}|${query}|${[...exts]}|${sort}|${grouped}`}
              groups={groups}
              source={source}
              size={Math.max(150, size)}
              scanning={scanning || locked}
              searching={!!query || exts.size > 0}
              picked={picked}
              setPicked={setPicked}
              hidden={hidden}
            />
            {selection.length > 0 && <SelectionBar selection={selection} source={source} clear={() => setPicked(new Set())} />}
          </>
        )}
      </main>
    </div>
  );
}

/** Tarayıcı, eklenmiş klasörleri yeni oturumda yeniden onaylatır. */
function LockedNote() {
  const locked = useStore((s) => s.folders.filter((f) => s.scans[f]?.locked).join(', '));
  if (!locked) return null;
  return (
    <div className="lib-note" role="status">
      <span>{tr('Tarayıcı “{ad}” klasörünü okumak için yeniden izin istiyor.', { ad: locked })}</span>
      <button type="button" className="btn primary" onClick={() => void unlockFolders()}>{tr('İzin ver')}</button>
    </div>
  );
}

function emptyText(source: Source, searching: boolean) {
  if (searching) return tr('Aramana uyan model yok.');
  if (source.kind === 'favorites') return tr('Bir modelin yıldızına basınca burada görünür.');
  if (source.kind === 'recent') return tr('Açtığın modeller burada listelenir.');
  if (source.kind === 'collection') return tr('Bu koleksiyon boş. Kartları soldaki adına sürükle ya da seçip “Koleksiyona ekle” de.');
  if (source.kind === 'tag') return tr('Bu etiketi taşıyan model yok.');
  return tr('Bu klasörde desteklenen model yok.');
}

// --- Izgara --------------------------------------------------------------------------

const GAP = 16;
const PADDING = 40;
const OVERSCAN = 2;
/** Kartın görselinin altındaki yazı alanı; adın iki satırı sığar. CSS'teki .card-text ile aynı. */
const TEXT = 92;

interface GridProps {
  groups: Group[];
  source: Source;
  size: number;
  scanning: boolean;
  searching: boolean;
  resetKey: string;
  picked: Set<string>;
  setPicked: (s: Set<string>) => void;
  hidden: boolean;
}

/** Yalnızca ekrandaki satırlar (ve birkaç fazlası) kurulur; liste uzunluğu kaydırma hızını etkilemez. */
function Grid({ groups, source, size, scanning, searching, resetKey, picked, setPicked, hidden }: GridProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ width: 0, height: 0 });
  const [top, setTop] = useState(0);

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

  // Telefonda kart boyu ne olursa olsun yan yana iki kart sığar.
  if (view.width < 500) size = Math.min(size, (view.width - GAP) / 2);
  const columns = Math.max(1, Math.floor((view.width + GAP) / (size + GAP)));
  const row = ((view.width - GAP * (columns - 1)) / columns) * 0.75 + TEXT + GAP;
  const rows = Math.ceil(groups.length / columns);
  const from = Math.max(0, Math.min(Math.floor(top / row), rows - 1) - OVERSCAN);
  const to = Math.min(rows, Math.ceil((top + view.height) / row) + OVERSCAN);

  useLayoutEffect(() => {
    scroller.current!.scrollTop = 0;
    setTop(0);
  }, [resetKey]);

  const live = useRef({ groups, picked, last: -1 });
  Object.assign(live.current, { groups, picked });
  const playlist = useCallback(() => live.current.groups.map((g) => g.main.path), []);
  const pick = useCallback((index: number, range: boolean) => {
    const { groups, picked, last } = live.current;
    const next = new Set(picked);
    if (range && last >= 0) for (let i = Math.min(last, index); i <= Math.max(last, index); i++) next.add(groups[i].key);
    else if (!next.delete(groups[index].key)) next.add(groups[index].key);
    live.current.last = index;
    setPicked(next);
  }, [setPicked]);

  /** Seçili bir kart sürüklenince bütün seçim taşınır. */
  const carried = useCallback((index: number) => {
    const { groups, picked } = live.current;
    return (picked.has(groups[index].key) ? groups.filter((g) => picked.has(g.key)) : [groups[index]]).flatMap((g) => g.files);
  }, []);

  /** Ok tuşlarıyla gezerken ekran dışındaki kart önce kaydırılıp kurulur, sonra odaklanır. */
  const focus = (index: number) => {
    const el = scroller.current!;
    const i = Math.max(0, Math.min(groups.length - 1, index));
    const y = Math.floor(i / columns) * row;
    if (y < el.scrollTop) el.scrollTop = y;
    else if (y + row > el.scrollTop + el.clientHeight) el.scrollTop = y + row - el.clientHeight + 24;
    requestAnimationFrame(() => requestAnimationFrame(() => el.querySelector<HTMLElement>(`[data-index="${i}"]`)?.focus({ preventScroll: true })));
  };

  useEffect(() => {
    if (hidden) return;
    const key = (e: KeyboardEvent) => {
      const s = useStore.getState();
      const el = e.target as HTMLElement;
      if (s.palette || peeking(s) || el.matches('input, textarea, select') || document.querySelector('.menu, .popover')) return;
      const card = el.closest<HTMLElement>('.card');
      const at = card ? +card.dataset.index! : -1;
      const run = (fn: () => void) => {
        e.preventDefault();
        fn();
      };
      if (e.key === ' ' && (el === card || !el.closest('button, [role=tab]'))) {
        // Üstteki katman kapanınca fare olayı gelmeyebilir; kartı tarayıcının kendi :hover bilgisi söyler.
        const under = scroller.current?.querySelector<HTMLElement>('.card:hover');
        const g = live.current.groups[under ? +under.dataset.index! : at];
        if (g) run(() => peekFile(g.main, playlist()));
      } else if (e.ctrlKey && e.key.toLowerCase() === 'a') run(() => setPicked(new Set(live.current.groups.map((g) => g.key))));
      else if (e.key === 'Escape' && live.current.picked.size) run(() => setPicked(new Set()));
      else if (e.key.startsWith('Arrow') && !e.ctrlKey && !e.altKey && live.current.groups.length) {
        const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns }[e.key]!;
        run(() => focus(at < 0 ? Math.floor(top / row) * columns : at + step));
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  return (
    <div
      className={`grid-scroll ${picked.size ? 'picking' : ''}`}
      ref={scroller}
      onScroll={(e) => {
        // Satır değişmedikçe yeniden çizmeye gerek yok.
        const next = Math.floor(e.currentTarget.scrollTop / row) * row;
        if (next !== top) setTop(next);
      }}
    >
      {!groups.length && !scanning && <p className="empty">{emptyText(source, searching)}</p>}
      {view.width > 0 && (
        <div style={{ height: Math.max(0, rows * row - GAP) }}>
          <div className="grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, transform: `translateY(${from * row}px)` }}>
            {groups.slice(from * columns, to * columns).map((g, i) => (
              <Card key={g.key} index={from * columns + i} group={g} source={source} picked={picked.has(g.key)} picking={picked.size > 0} pick={pick} playlist={playlist} carried={carried} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// --- Kart ------------------------------------------------------------------------------

interface CardProps {
  index: number;
  group: Group;
  source: Source;
  picked: boolean;
  /** Seçim sürüyor: karta tıklamak açmaz, seçer. */
  picking: boolean;
  pick: (index: number, range: boolean) => void;
  playlist: () => string[];
  carried: (index: number) => FileInfo[];
}

const NO_TAGS: string[] = [];
const MAX_FORMATS = 4;

const Card = memo(function Card({ index, group, source, picked, picking, pick, playlist, carried }: CardProps) {
  const { main: file, files } = group;
  const thumb = useThumb(file);
  const favorite = useStore((s) => isFavorite(s.favorites, files));
  const tags = useStore((s) => s.tags[idOf(file.path)] ?? NO_TAGS);
  const [hover, setHover] = useState(false);
  const recent = source.kind === 'recent';
  const open = (f = file, background = false) => openFiles([f], { background, playlist: playlist() });

  const enter = useRef(0);
  const leave = () => {
    clearTimeout(enter.current);
    enter.current = 0;
    setHover(false);
  };
  useEffect(() => leave, []);

  const menu = (e: React.MouseEvent) => {
    const items: MenuItem[] = [
      { label: tr('Aç'), run: () => open() },
      { label: tr('Hızlı bak (Boşluk)'), run: () => peekFile(file, playlist()) },
      { label: tr('Arka planda aç'), run: () => open(file, true) },
      ...files.filter((f) => f !== file).map((f) => ({ label: tr('Kartta {ad} göster', { ad: f.ext.toUpperCase() }), run: () => setCover(group, f) })),
      { label: favorite ? tr('Favorilerden çıkar') : tr('Favorilere ekle'), run: () => toggleFavorite(file, files) },
      { label: tr('Seç'), run: () => pick(index, false) },
      ...placeItems(file.path),
      ...(source.kind === 'collection' ? [{ label: tr('Koleksiyondan çıkar'), run: () => removeFromCollection(source.id, files) }] : []),
      ...(recent ? [{ label: tr('Listeden kaldır'), run: () => files.forEach((f) => forgetRecent(f.path)) }] : []),
    ];
    openMenu(e, items);
  };

  return (
    <div
      className={`card ${picked ? 'picked' : ''}`}
      role="button"
      tabIndex={0}
      data-index={index}
      title={file.path}
      draggable
      onDragStart={(e) => startDrag(e, carried(index))}
      onPointerMove={() => {
        if (enter.current) return;
        enter.current = window.setTimeout(() => setHover(true), 140); // Üstünden geçerken başlamasın.
      }}
      onPointerLeave={leave}
      onClick={(e) => {
        if (e.shiftKey || (picking && !e.ctrlKey)) pick(index, e.shiftKey);
        else open(file, e.ctrlKey);
      }}
      onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && open(file, e.ctrlKey)}
      onMouseDown={(e) => e.button === 1 && e.preventDefault()}
      onAuxClick={(e) => e.button === 1 && open(file, true)}
      onContextMenu={menu}
    >
      <div className={`thumb ${thumb ? '' : 'loading'}`}>
        {thumb?.url ? <img src={thumb.url} alt="" draggable={false} /> : thumb && <FileBox size={30} strokeWidth={1.1} aria-hidden />}
        {thumb?.error && <small>{thumb.error === 'large' ? tr('Büyük dosya, açınca görünür') : tr('Önizleme yok')}</small>}
        {hover && thumb?.spin && <Turntable src={thumb.spin} />}
      </div>
      <button
        type="button"
        className="pick"
        role="checkbox"
        aria-checked={picked}
        aria-label={tr('{ad} modelini seç', { ad: stem(file) })}
        onClick={(e) => {
          e.stopPropagation();
          pick(index, e.shiftKey);
        }}
      >
        <CheckIcon size={14} strokeWidth={3} aria-hidden />
      </button>
      <button
        type="button"
        className={`star ${favorite ? 'on' : ''}`}
        aria-label={favorite ? tr('Favorilerden çıkar') : tr('Favorilere ekle')}
        onClick={(e) => {
          e.stopPropagation();
          toggleFavorite(file, files);
        }}
      >
        <Star size={15} aria-hidden />
      </button>
      <button
        type="button"
        className="peek-button"
        title={tr('Açmadan bak (Boşluk)')}
        onClick={(e) => {
          e.stopPropagation();
          peekFile(file, playlist());
        }}
      >
        <Eye size={14} aria-hidden /> {tr('Hızlı bak')}
      </button>
      <div className="card-text">
        <strong>{stem(file)}</strong>
        <span className="meta">
          {files.length > 1 ? (
            files.slice(0, files.length > MAX_FORMATS ? MAX_FORMATS - 1 : MAX_FORMATS).map((f) => (
              <button
                key={f.path}
                type="button"
                lang="en"
                className={`ext ${f === file ? 'on' : ''}`}
                title={`${f.name} · ${bytes(f.size)}`}
                aria-label={tr('{ad} dosyasını aç', { ad: f.ext.toUpperCase() })}
                onClick={(e) => {
                  e.stopPropagation();
                  open(f, e.ctrlKey);
                }}
              >
                {f.ext}
              </button>
            ))
          ) : (
            <span className="ext" lang="en">{file.ext}</span>
          )}
          {files.length > MAX_FORMATS && <small title={files.slice(MAX_FORMATS - 1).map((f) => f.ext).join(', ')}>+{files.length - MAX_FORMATS + 1}</small>}
          <span>{thumb?.triangles ? tr('{n} üçgen', { n: short(thumb.triangles) }) : bytes(file.size)}</span>
        </span>
        {tags.length ? (
          <small className="card-tags">{tags.map((t) => <span key={t}><TagDot tag={t} />{t}</span>)}</small>
        ) : (
          <small>{recent ? ago((file as Recent).opened) : parentDir(file.path)}</small>
        )}
      </div>
    </div>
  );
});

/** Hazır kareleri sırayla göstererek modeli kartın üstünde döndürür. */
function Turntable({ src }: { src: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const still = ref.current!.previousElementSibling as HTMLElement;
    let timer = 0;
    let gone = false;
    const img = new Image();
    img.src = src;
    void img.decode().then(() => {
      const el = ref.current;
      if (gone || !el) return;
      el.style.backgroundImage = `url(${src})`;
      let k = 0;
      timer = window.setInterval(() => {
        k = (k + 1) % SPIN.frames;
        el.style.backgroundPosition = `${((k % SPIN.columns) / (SPIN.columns - 1)) * 100}% ${(Math.floor(k / SPIN.columns) / (SPIN.rows - 1)) * 100}%`;
        el.style.opacity = '1';
        still.style.opacity = '0'; // Saydam kareler üst üste binmesin.
      }, 85);
    }, () => {});
    return () => {
      gone = true;
      clearInterval(timer);
      still.style.opacity = '';
    };
  }, [src]);
  return <div className="turntable" ref={ref} style={{ backgroundSize: `${SPIN.columns * 100}% ${SPIN.rows * 100}%` }} />;
}

// --- Seçim çubuğu ------------------------------------------------------------------------

function SelectionBar({ selection, source, clear }: { selection: Group[]; source: Source; clear: () => void }) {
  const collections = useStore((s) => s.collections);
  const files = useMemo(() => selection.flatMap((g) => g.files), [selection]);
  const mains = selection.map((g) => g.main);
  return (
    <div className="selection-bar" role="toolbar" aria-label={tr('Seçilen modeller')}>
      <b>{tr('{n} model seçili', { n: num(selection.length) })}</b>
      <Popover label={tr('Etiketler')} align="start" up trigger={(open, toggle) => <IconButton icon={TagIcon} label={tr('Etiketle')} text={tr('Etiketle')} active={open} onClick={toggle} />}>
        <TagEditor files={files} autoFocus />
      </Popover>
      <Popover label={tr('Koleksiyonlar')} align="start" up trigger={(open, toggle) => <IconButton icon={Layers} label={tr('Koleksiyona ekle')} text={tr('Koleksiyona ekle')} active={open} onClick={toggle} />}>
        {(close) => (
          <div className="list">
            {collections.map((c) => <button key={c.id} type="button" onClick={() => (addToCollection(c.id, files), close())}>{c.name} <kbd>{num(c.files.length)}</kbd></button>)}
            <button
              type="button"
              onClick={() => {
                const name = tr('Koleksiyon {no}', { no: collections.length + 1 });
                createCollection(name, files);
                close();
                toast(tr('“{ad}” oluşturuldu. Adını değiştirmek için solda çift tıkla.', { ad: name }));
              }}
            >
              {tr('Yeni koleksiyon oluştur')}
            </button>
          </div>
        )}
      </Popover>
      {source.kind === 'collection' && (
        <button type="button" className="btn" onClick={() => (removeFromCollection(source.id, files), clear())}>{tr('Koleksiyondan çıkar')}</button>
      )}
      {selection.length === 2 && <button type="button" className="btn" onClick={() => comparePair(mains[0], mains[1])}>{tr('Karşılaştır')}</button>}
      <button type="button" className="btn primary" onClick={() => openFiles(mains, { playlist: mains.map((f) => f.path) })}>{tr('Aç')}</button>
      <IconButton icon={X} label={tr('Seçimi bırak (Esc)')} onClick={clear} />
    </div>
  );
}

function Welcome() {
  const kinds = [...new Set(formats.map((f) => f.group))];
  return (
    <div className="welcome">
      <div className="drop-target">
        <h1>{isTouch ? tr('Modellerini aç') : tr('Modellerini buraya bırak')}</h1>
        <p>{isTouch ? tr('Dosyalar sekmelerde açılır. Klasör eklersen arşivin küçük resimlerle listelenir.') : tr('Dosyalar sekmelerde açılır. Klasör bırakırsan arşivin küçük resimlerle listelenir.')}</p>
        {isWeb && <p>{tr('Modellerin cihazından çıkmaz, hiçbir yere yüklenmez.')}{forgetsFolders && ` ${tr('Bu tarayıcı klasörlerini sonraki açılışta hatırlamaz; bilgisayarda Chrome ya da Edge hatırlar.')}`}</p>}
        <div className="actions">
          <button type="button" className="btn primary" onClick={pickFolders}>
            <FolderPlus size={16} aria-hidden /> {tr('Arşiv klasörü ekle')}
          </button>
          <button type="button" className="btn solid" onClick={async () => openPaths(await window.api.pickModels())}>
            <FileBox size={16} aria-hidden /> {tr('Dosya aç')}
          </button>
        </div>
        {isWeb && <button type="button" className="link sample" onClick={() => void openSample()}>{tr('Yanında model yoksa örnek bir modelle dene')}</button>}
      </div>
      <dl className="format-list">
        {kinds.map((g) => (
          <div key={g}>
            <dt>{g}</dt>
            <dd>{formats.filter((f) => f.group === g).map((f) => <span key={f.ext} title={f.name}>{f.ext}</span>)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
