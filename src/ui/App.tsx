import { useEffect, useState } from 'react';
import { tr } from '../i18n.ts';
import { focusLibrarySearch, hideSelected, MODES, openPalette, toggleMeasuring, togglePlay, toggleSection } from '../actions.ts';
import {
  activate, activeSession, closePeek, closeTab, compareWith, cycleTab, openPaths, peeking, reopenClosed, restore, selectObject, setMeasuring, setSection, setSettings, step, useStore, viewer, watchUpdates,
} from '../store.ts';
import { ContextMenu } from './bits.tsx';
import { ExportDialog } from './ExportDialog.tsx';
import { Library } from './Library.tsx';
import { Palette } from './Palette.tsx';
import { TitleBar } from './TitleBar.tsx';
import { Workspace } from './Workspace.tsx';

export function App() {
  const ready = useStore((s) => s.ready);
  const active = useStore((s) => s.active);
  const peek = useStore(peeking);
  const theme = useStore((s) => s.settings.theme);
  const exporting = useStore((s) => s.exporting);

  useEffect(() => {
    void restore().then(() => {
      window.api.onOpenFiles((paths) => void openPaths(paths));
      window.api.ready();
      watchUpdates();
    });
    window.addEventListener('keydown', onKey);
    window.addEventListener('keydown', onPeekKey, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keydown', onPeekKey, true);
    };
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  if (!ready) return null;
  return (
    <>
      <TitleBar />
      <Library hidden={!!active && !peek} />
      {peek && <div className="peek-back" onClick={() => closePeek(false)} />}
      <Workspace hidden={!active} peek={peek} />
      <Palette />
      {exporting && <ExportDialog />}
      <DropZone />
      <Toasts />
      <ContextMenu />
    </>
  );
}

const NUMPAD_VIEWS: Record<string, ['front' | 'right' | 'top', 'back' | 'left' | 'bottom']> = {
  Numpad1: ['front', 'back'],
  Numpad3: ['right', 'left'],
  Numpad7: ['top', 'bottom'],
};

/** Hızlı bakışta odak arkadaki kartta kalır; tuşlar karta varmadan burada karşılanır. */
function onPeekKey(e: KeyboardEvent) {
  const s = useStore.getState();
  if (!peeking(s) || s.palette || s.exporting || e.ctrlKey || e.altKey) return;
  const act = { ArrowRight: () => step(1), ArrowDown: () => step(1), ArrowLeft: () => step(-1), ArrowUp: () => step(-1), Enter: () => closePeek(true), Escape: () => closePeek(false), ' ': () => closePeek(false) }[e.key];
  if (!act) return;
  e.preventDefault();
  e.stopPropagation();
  if (!e.repeat) void act();
}

function onKey(e: KeyboardEvent) {
  const state = useStore.getState();
  const { active, settings: o, uvOpen, tabs, measuring, section, compare } = state;
  const el = e.target as HTMLElement;
  const k = e.key.toLowerCase();
  const run = (fn: () => unknown) => {
    e.preventDefault();
    fn();
  };

  if (state.exporting) return; // Pencere açıkken model değişmesin.
  if (e.ctrlKey && !e.code.startsWith('Numpad')) {
    if (k === 'k') run(() => useStore.setState((s) => ({ palette: s.palette ? null : 'all' })));
    else if (k === 'e') run(() => activeSession() && useStore.setState({ exporting: true }));
    else if (k === 'o') run(async () => openPaths(await window.api.pickModels()));
    else if (k === 'w') run(() => active && closeTab(active));
    else if (k === 't' && e.shiftKey) run(reopenClosed);
    else if (k === 'tab') run(() => cycleTab(e.shiftKey ? -1 : 1));
    else if (k === 'home') run(() => activate(null));
    else if (k === 'f') run(focusLibrarySearch);
    else if (/^[1-9]$/.test(k) && tabs[+k - 1]) run(() => activate(tabs[+k - 1].id));
    return;
  }
  if (!active || e.altKey || state.palette || el.matches('input:not([type=range]):not([type=checkbox]), textarea, select')) return;

  if (e.code.startsWith('Numpad')) {
    const pair = NUMPAD_VIEWS[e.code];
    if (pair) viewer?.view(pair[e.ctrlKey ? 1 : 0]);
    else if (e.code === 'Numpad5') setSettings({ ortho: !o.ortho });
    else if (e.code === 'Numpad0') viewer?.view('home');
    return;
  }
  const mode = MODES[+k - 1];
  if (mode) return setSettings({ mode: mode.id });

  const actions: Record<string, () => unknown> = {
    7: () => setSettings({ mode: 'channel' }),
    0: () => viewer?.view('home'),
    w: () => setSettings({ wire: !o.wire }),
    g: () => setSettings({ grid: !o.grid }),
    b: () => setSettings({ bounds: !o.bounds }),
    k: () => setSettings({ skeleton: !o.skeleton }),
    o: () => setSettings({ ortho: !o.ortho }),
    r: () => setSettings({ autoRotate: !o.autoRotate }),
    i: () => setSettings({ panel: !o.panel }),
    f: () => viewer?.fit(),
    u: () => useStore.setState({ uvOpen: !uvOpen }),
    m: toggleMeasuring,
    c: () => (!e.shiftKey ? toggleSection() : compare ? compareWith(null) : openPalette('compare')),
    backspace: () => {
      if (!measuring) return;
      activeSession()?.measures.undo();
      viewer?.events.measure?.();
      viewer?.invalidate();
    },
    h: hideSelected,
    pageup: () => step(-1),
    pagedown: () => step(1),
    // Esc en son açılan aracı kapatır, araç yoksa seçimi bırakır.
    escape: () => (measuring ? setMeasuring(false) : section ? setSection(null) : compare ? compareWith(null) : selectObject(null)),
  };
  if (actions[k]) run(actions[k]);
  else if (k === ' ' && !el.matches('button, [role=tab], [role=button]')) run(togglePlay);
}

function DropZone() {
  const [over, setOver] = useState<'models' | 'images' | null>(null);
  const active = useStore((s) => s.active);
  useEffect(() => {
    let depth = 0;
    const isFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const enter = (e: DragEvent) => {
      if (!isFiles(e)) return;
      depth++;
      const items = [...e.dataTransfer!.items];
      setOver(items.length && items.every((i) => i.type.startsWith('image/')) ? 'images' : 'models');
    };
    const leave = (e: DragEvent) => {
      if (!isFiles(e) || --depth > 0) return;
      depth = 0;
      setOver(null);
    };
    const allow = (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const drop = (e: DragEvent) => {
      e.preventDefault();
      depth = 0;
      setOver(null);
      const data = e.dataTransfer;
      if (!data?.types.includes('Files')) return;
      if (window.api.pathsFromDrop) return void window.api.pathsFromDrop(data).then(openPaths);
      const paths = [...data.files].map((f) => window.api.pathForFile(f)).filter(Boolean);
      if (paths.length) void openPaths(paths);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', allow);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', allow);
      window.removeEventListener('drop', drop);
    };
  }, []);
  if (!over) return null;
  const images = over === 'images' && active;
  return (
    <div className="dropzone">
      <strong>{images ? tr('Texture olarak uygula') : tr('Aç')}</strong>
      <span>{images ? tr('Kanal, dosya adından anlaşılır.') : tr('Her model kendi sekmesinde açılır, klasörler kütüphaneye eklenir.')}</span>
    </div>
  );
}

function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => <div key={t.id} className={`toast ${t.level}`}>{t.text}</div>)}
    </div>
  );
}
