import { useMemo, useState } from 'react';
import { ChevronRight, Clock, Folder, FolderPlus, Layers, Plus, Settings, Star } from 'lucide-react';
import {
  addFolder, addToCollection, createCollection, patchCollection, removeCollection, removeFolder, renameTag, rescan, setLanguage, setSettings, tagFiles, toast, useStore, type Source,
} from '../store.ts';
import { tagCounts } from '../library.ts';
import { leaf, num } from '../format.ts';
import { lang, LANGS, tr } from '../i18n.ts';
import { isWeb } from '../platform.ts';
import { Check, openMenu, Popover, Segmented } from './bits.tsx';
import { TagDot } from './Tags.tsx';

const EMPTY: FileInfo[] = [];
const THEMES = [{ id: 'dark' as const, label: tr('Koyu') }, { id: 'light' as const, label: tr('Açık') }];
const collator = new Intl.Collator(lang, { numeric: true });
export const join = (root: string, dir: string) => `${root.replace(/\\+$/, '')}\\${dir}`;
export const pickFolders = async () => {
  for (const f of await window.api.pickFolders()) await addFolder(f);
};

/** Kartlar kenar çubuğuna sürüklenirken taşınan dosyalar. */
export const DRAG_TYPE = 'application/x-model-viewer';
let dragged: FileInfo[] = [];
export function startDrag(e: React.DragEvent, files: FileInfo[]) {
  dragged = files;
  e.dataTransfer.setData(DRAG_TYPE, '1');
  e.dataTransfer.effectAllowed = 'copy';
}

/** Kartların bırakılabildiği satır. */
function useDrop(onDrop: (files: FileInfo[]) => void) {
  const [over, setOver] = useState(false);
  const mine = (e: React.DragEvent) => e.dataTransfer.types.includes(DRAG_TYPE);
  return {
    'data-over': over || undefined,
    onDragOver: (e: React.DragEvent) => {
      if (!mine(e)) return;
      e.preventDefault();
      setOver(true);
    },
    onDragLeave: () => setOver(false),
    onDrop: (e: React.DragEvent) => {
      setOver(false);
      if (!mine(e)) return;
      e.preventDefault();
      onDrop(dragged);
    },
  };
}

function NameInput({ value, label, done }: { value: string; label: string; done: (name: string | null) => void }) {
  const [text, setText] = useState(value);
  return (
    <input
      className="name-input"
      aria-label={label}
      autoFocus
      maxLength={60}
      value={text}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => done(text.trim() || null)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') done(null);
        e.stopPropagation();
      }}
    />
  );
}

export function Sidebar({ source }: { source: Source }) {
  const folders = useStore((s) => s.folders);
  const recents = useStore((s) => s.recents.length);
  const favorites = useStore((s) => s.favorites.length);
  const collections = useStore((s) => s.collections);
  const tags = useStore((s) => s.tags);
  const update = useStore((s) => s.update);
  const [naming, setNaming] = useState<string | null>(null); // Adı yazılan koleksiyon ya da "#etiket".
  const known = useMemo(() => tagCounts(tags), [tags]);
  const go = (s: Source) => useStore.setState({ source: s });
  const create = (files: FileInfo[] = []) => {
    const id = createCollection(tr('Yeni koleksiyon'), files);
    setNaming(id);
  };
  const dropNew = useDrop(create);
  return (
    <nav className="sidebar" aria-label={tr('Kütüphane')}>
      <div className="sidebar-scroll">
        <button type="button" aria-current={source.kind === 'recent'} onClick={() => go({ kind: 'recent' })}>
          <Clock size={15} aria-hidden /> <span>{tr('Son açılanlar')}</span> <small>{num(recents)}</small>
        </button>
        <button type="button" aria-current={source.kind === 'favorites'} onClick={() => go({ kind: 'favorites' })}>
          <Star size={15} aria-hidden /> <span>{tr('Favoriler')}</span> <small>{num(favorites)}</small>
        </button>

        <h2>
          {tr('Arşiv klasörleri')}
          <button type="button" className="btn btn-icon" aria-label={tr('Arşiv klasörü ekle')} title={tr('Arşiv klasörü ekle')} onClick={pickFolders}><FolderPlus size={15} aria-hidden /></button>
        </h2>
        {folders.map((f) => <FolderTree key={f} root={f} source={source} go={go} />)}
        {!folders.length && <p className="side-note">{tr('Model klasörünü ekle, içindekiler burada listelensin.')}</p>}

        <h2 {...dropNew}>
          {tr('Koleksiyonlar')}
          <button type="button" className="btn btn-icon" aria-label={tr('Yeni koleksiyon')} title={tr('Yeni koleksiyon')} onClick={() => create()}><Plus size={15} aria-hidden /></button>
        </h2>
        {collections.map((c) =>
          naming === c.id ? (
            <NameInput
              key={c.id}
              value={c.name}
              label={tr('Koleksiyon adı')}
              done={(name) => {
                if (name) patchCollection(c.id, { name });
                setNaming(null);
              }}
            />
          ) : (
            <CollectionRow key={c.id} id={c.id} name={c.name} count={c.files.length} current={source.kind === 'collection' && source.id === c.id} go={go} rename={() => setNaming(c.id)} />
          ),
        )}
        {!collections.length && <p className="side-note">{tr('Modelleri klasörlerini değiştirmeden bir araya getir.')}</p>}

        {known.length > 0 && <h2>{tr('Etiketler')}</h2>}
        {known.map(([t, n]) =>
          naming === `#${t}` ? (
            <NameInput
              key={t}
              value={t}
              label={tr('Etiket adı')}
              done={(name) => {
                if (name && name !== t) renameTag(t, name);
                setNaming(null);
              }}
            />
          ) : (
            <TagRow key={t} tag={t} count={n} current={source.kind === 'tag' && source.tag === t} go={go} rename={() => setNaming(`#${t}`)} />
          ),
        )}
      </div>
      <Preferences />
      <p className="version">
        {tr('Sürüm {ad}', { ad: __VERSION__ })}
        {isWeb && <a href="https://github.com/MihrimatriX/model-viewer" target="_blank" rel="noreferrer">{tr('Kaynak kodu')}</a>}
        {update && <button type="button" className="btn mini" title={tr('İndirme sayfasını tarayıcıda aç')} onClick={() => window.api.openUpdate?.()}>{tr('{ad} çıktı, indir', { ad: update })}</button>}
      </p>
    </nav>
  );
}

function Preferences() {
  const { theme, updates } = useStore((s) => s.settings);
  return (
    <Popover
      label={tr('Ayarlar')}
      align="start"
      up
      trigger={(open, toggle) => (
        <button type="button" className="prefs" aria-expanded={open} onClick={toggle}>
          <Settings size={15} aria-hidden /> <span>{tr('Ayarlar')}</span>
        </button>
      )}
    >
      <div className="field">
        <span>{tr('Tema')}</span>
        <Segmented label={tr('Tema')} value={theme} options={THEMES} onChange={(v) => setSettings({ theme: v })} />
      </div>
      <div className="field">
        <span>{tr('Dil')}</span>
        <Segmented label={tr('Dil')} value={lang} options={LANGS} onChange={(v) => v !== lang && setLanguage(v)} />
      </div>
      {!isWeb && <Check label={tr('Yeni sürüm çıkınca haber ver')} checked={updates} onChange={(v) => setSettings({ updates: v })} />}
    </Popover>
  );
}

function CollectionRow({ id, name, count, current, go, rename }: { id: string; name: string; count: number; current: boolean; go: (s: Source) => void; rename: () => void }) {
  const drop = useDrop((files) => addToCollection(id, files));
  return (
    <button
      type="button"
      aria-current={current}
      {...drop}
      onClick={() => go({ kind: 'collection', id })}
      onDoubleClick={rename}
      onContextMenu={(e) =>
        openMenu(e, [
          { label: tr('Yeniden adlandır'), run: rename },
          { label: tr('Koleksiyonu sil (dosyalar kalır)'), run: () => removeCollection(id), danger: true },
        ])
      }
    >
      <Layers size={15} aria-hidden /> <span>{name}</span> <small>{num(count)}</small>
    </button>
  );
}

function TagRow({ tag, count, current, go, rename }: { tag: string; count: number; current: boolean; go: (s: Source) => void; rename: () => void }) {
  const drop = useDrop((files) => {
    const own = useStore.getState().tags;
    // Sürükleyip bırakmak yalnızca ekler; hepsinde zaten varsa dokunulmaz.
    if (files.every((f) => own[f.path.toLowerCase()]?.includes(tag))) return toast(tr('Zaten “{ad}” etiketli', { ad: tag }));
    tagFiles(files, tag);
    toast(tr('“{ad}” etiketi eklendi', { ad: tag }));
  });
  return (
    <button
      type="button"
      aria-current={current}
      {...drop}
      onClick={() => go({ kind: 'tag', tag })}
      onDoubleClick={rename}
      onContextMenu={(e) =>
        openMenu(e, [
          { label: tr('Yeniden adlandır'), run: rename },
          { label: tr('Etiketi her modelden kaldır'), run: () => renameTag(tag), danger: true },
        ])
      }
    >
      <TagDot tag={tag} /> <span>{tag}</span> <small>{num(count)}</small>
    </button>
  );
}

// --- Klasör ağacı ------------------------------------------------------------------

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
          aria-label={tr('{ad} alt klasörleri', { ad: n.name })}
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
              ...(isWeb ? [] : [{ label: tr('Windows’ta göster'), run: () => window.api.reveal(n.dir ? join(root, n.dir) : root) }]),
              { label: tr('Yeniden tara'), run: () => rescan(root) },
              ...(n.dir ? [] : [{ label: tr('Kütüphaneden çıkar'), run: () => removeFolder(root), danger: true }]),
            ])
          }
        >
          {!n.dir && <Folder size={15} aria-hidden />}
          <span>{n.name}</span>
          <small>{scan?.locked ? 'izin' : scan?.scanning && !n.count ? '…' : num(n.count)}</small>
        </button>
      </div>
      {open.has(n.dir) && n.children.map((c) => row(c, depth + 1))}
    </div>
  );
  return <>{row(tree, 0)}</>;
}
