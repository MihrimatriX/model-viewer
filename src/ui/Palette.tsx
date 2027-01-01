import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, FileBox, Search } from 'lucide-react';
import { commands } from '../actions.ts';
import { groupFiles, idOf, searcher } from '../library.ts';
import { activate, activeSession, allFiles, compareWith, openFiles, useStore } from '../store.ts';
import { num, parentDir } from '../format.ts';
import { fold, tr } from '../i18n.ts';
import { cachedThumb } from './thumbs.ts';

interface Item {
  id: string;
  label: string;
  note?: string;
  key?: string;
  on?: boolean;
  thumb?: string | null;
  run: (background: boolean) => void;
}

const MAX_MODELS = 40;

/** Ctrl+K: komutlar, açık sekmeler ve arşivdeki modeller tek aramada. Karşılaştırmada yalnızca modeller. */
export function Palette() {
  const kind = useStore((s) => s.palette);
  return kind ? <Panel key={kind} compare={kind === 'compare'} /> : null;
}

function Panel({ compare }: { compare: boolean }) {
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const before = useRef(document.activeElement as HTMLElement | null);
  const tabs = useStore((s) => s.tabs);
  const active = useStore((s) => s.active);
  const scans = useStore((s) => s.scans);
  const close = () => {
    useStore.setState({ palette: null });
    before.current?.focus?.({ preventScroll: true });
  };

  const models = useMemo(() => groupFiles(allFiles(), useStore.getState().covers), [scans]);
  const sections = useMemo(() => {
    const words = fold(query).split(/\s+/).filter(Boolean);
    const hit = (text: string) => words.every((w) => fold(text).includes(w));
    const out: { title: string; items: Item[] }[] = [];
    const open = tabs.filter((t) => !t.peek && (!compare || t.id !== active) && hit(t.name));
    const opened = {
      title: tr('Açık sekmeler'),
      items: open.map((t) => ({ id: t.id, label: t.name, note: parentDir(t.path), thumb: cachedThumb(t.path)?.url ?? null, run: () => (compare ? compareWith(t.id) : activate(t.id)) })),
    };
    const match = searcher(query, useStore.getState().tags);
    const openPaths = new Set(tabs.map((t) => idOf(t.path)));
    const found = (match || compare ? models : []).filter((g) => (!match || g.files.some(match)) && !g.files.every((f) => openPaths.has(idOf(f.path))));
    const library = {
      title: found.length > MAX_MODELS ? tr('Modeller (ilk {ilk}, toplam {toplam})', { ilk: MAX_MODELS, toplam: num(found.length) }) : tr('Modeller'),
      items: found.slice(0, MAX_MODELS).map(({ main: f }) => ({
        id: f.path, label: f.name, note: parentDir(f.path), thumb: cachedThumb(f.path)?.url ?? null, run: (background: boolean) => (compare ? compareWith(f) : openFiles([f], { background })),
      })),
    };
    if (compare) out.push(opened, library);
    else {
      const ready = !!activeSession();
      const usable = commands().filter((c) => (!c.model || ready) && hit(c.label));
      const cmds = { title: tr('Komutlar'), items: usable.map((c) => ({ id: c.label, label: c.label, key: c.key, on: c.on, run: () => void c.run() })) };
      out.push(...(words.length ? [cmds, opened, library] : [opened, cmds]));
    }
    return out.filter((s) => s.items.length);
  }, [query, tabs, active, models, compare]);
  const flat = sections.flatMap((s) => s.items);
  const current = Math.min(at, flat.length - 1);

  useEffect(() => setAt(0), [query]);
  useEffect(() => {
    void list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  const run = (item: Item | undefined, background: boolean) => {
    if (!item) return;
    close();
    item.run(background);
  };
  let n = -1;
  return (
    <div className="palette-back" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="palette" role="dialog" aria-label={compare ? tr('Karşılaştırılacak model') : tr('Komut ara')}>
        <label>
          <Search size={17} aria-hidden />
          <input
            autoFocus
            role="combobox"
            aria-expanded
            aria-controls="palette-list"
            aria-activedescendant={current >= 0 ? `palette-${current}` : undefined}
            placeholder={compare ? tr('Karşılaştırılacak modeli ara') : tr('Komut, sekme ya da model ara')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                setAt((current + (e.key === 'ArrowDown' ? 1 : -1) + flat.length) % (flat.length || 1));
              } else if (e.key === 'Enter') run(flat[current], e.ctrlKey);
              else if (e.key === 'Escape') {
                e.stopPropagation();
                close();
              }
            }}
          />
          <kbd>Esc</kbd>
        </label>
        <div className="palette-list" role="listbox" id="palette-list" ref={list}>
          {!flat.length && <p className="empty">{query ? tr('Eşleşen bir şey yok.') : tr('Arşivde karşılaştırılacak başka model yok.')}</p>}
          {sections.map((s) => (
            <div key={s.title} role="group" aria-label={s.title}>
              <h3>{s.title}</h3>
              {s.items.map((item) => {
                const i = ++n;
                return (
                  <div key={item.id} id={`palette-${i}`} role="option" aria-selected={i === current} onPointerMove={() => i !== current && setAt(i)} onClick={(e) => run(item, e.ctrlKey)}>
                    {item.thumb !== undefined && <span className="mini">{item.thumb ? <img src={item.thumb} alt="" /> : <FileBox size={16} strokeWidth={1.3} aria-hidden />}</span>}
                    <span className="palette-label">{item.label}</span>
                    {item.note && <small>{item.note}</small>}
                    {item.on && <Check size={14} aria-label={tr('Etkin')} />}
                    {item.key && <kbd>{item.key}</kbd>}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
