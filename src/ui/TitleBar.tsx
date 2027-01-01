import { useEffect, useRef } from 'react';
import { LayoutGrid, Plus, Search, X } from 'lucide-react';
import { openPalette } from '../actions.ts';
import { activate, closeOthers, closeTab, compareWith, openPaths, peeking, reload, useStore } from '../store.ts';
import { openMenu, placeItems } from './bits.tsx';

export function TitleBar() {
  const tabs = useStore((s) => s.tabs);
  const active = useStore((s) => s.active);
  const library = useStore((s) => !s.active || peeking(s));
  const strip = useRef<HTMLDivElement>(null);

  useEffect(() => {
    strip.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active, tabs.length]);

  return (
    <header className="titlebar">
      <button type="button" className="home" aria-label="Kütüphane" aria-pressed={library} onClick={() => activate(null)} title="Kütüphane (Ctrl+Home)">
        <LayoutGrid size={16} strokeWidth={1.75} aria-hidden />
        <span>Kütüphane</span>
      </button>
      <div
        className="tabs"
        role="tablist"
        aria-label="Açık modeller"
        ref={strip}
        onWheel={(e) => strip.current && (strip.current.scrollLeft += e.deltaY || e.deltaX)}
      >
        {tabs.filter((t) => !t.peek).map((t) => (
          <div
            key={t.id}
            role="tab"
            tabIndex={0}
            aria-selected={t.id === active}
            className={`tab ${t.status}`}
            title={t.path}
            onClick={() => activate(t.id)}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && activate(t.id)}
            onMouseDown={(e) => e.button === 1 && e.preventDefault()}
            onAuxClick={(e) => e.button === 1 && closeTab(t.id)}
            onContextMenu={(e) =>
              openMenu(e, [
                ...(active && t.id !== active ? [{ label: 'Açık modelle karşılaştır', run: () => compareWith(t.id) }] : []),
                { label: 'Yeniden yükle', run: () => (activate(t.id), reload(t.id)) },
                ...placeItems(t.path),
                { label: 'Diğer sekmeleri kapat', run: () => closeOthers(t.id) },
                { label: 'Kapat', run: () => closeTab(t.id) },
              ])
            }
          >
            <span className="ext">{t.ext}</span>
            <span className="tab-name">{t.name.replace(/\.[^.]+$/, '')}</span>
            <button
              type="button"
              className="tab-close"
              aria-label={`${t.name} sekmesini kapat`}
              onClick={(e) => {
                e.stopPropagation();
                closeTab(t.id);
              }}
            >
              <X size={13} aria-hidden />
            </button>
            {(t.status === 'loading' || t.status === 'queued') && <i className="tab-progress" />}
          </div>
        ))}
      </div>
      <button type="button" className="btn btn-icon add" title="Model aç (Ctrl+O)" aria-label="Model aç" onClick={async () => openPaths(await window.api.pickModels())}>
        <Plus size={16} aria-hidden />
      </button>
      <span className="grow" />
      <button type="button" className="find" aria-label="Ara" onClick={() => openPalette()} title="Komut, sekme ya da model ara">
        <Search size={13} aria-hidden /> <span>Ara</span> <kbd>Ctrl K</kbd>
      </button>
    </header>
  );
}
