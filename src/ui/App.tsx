import { useEffect, useState } from 'react';
import {
  activate, activeSession, closeTab, cycleTab, openPaths, reopenClosed, restore, selectObject, setSettings, step, touch, useStore, viewer,
} from '../store.ts';
import { ContextMenu } from './bits.tsx';
import { Library } from './Library.tsx';
import { TitleBar } from './TitleBar.tsx';
import { MODES } from './Toolbar.tsx';
import { togglePlay, Workspace } from './Workspace.tsx';

export function App() {
  const ready = useStore((s) => s.ready);
  const active = useStore((s) => s.active);
  const theme = useStore((s) => s.settings.theme);

  useEffect(() => {
    void restore().then(() => {
      window.api.onOpenFiles((paths) => void openPaths(paths));
      window.api.ready();
    });
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  if (!ready) return null;
  return (
    <>
      <TitleBar />
      <Library hidden={!!active} />
      <Workspace hidden={!active} />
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

function onKey(e: KeyboardEvent) {
  const { active, settings: o, uvOpen, tabs } = useStore.getState();
  const el = e.target as HTMLElement;
  const k = e.key.toLowerCase();
  const run = (fn: () => unknown) => {
    e.preventDefault();
    fn();
  };

  if (e.ctrlKey && !e.code.startsWith('Numpad')) {
    if (k === 'o') run(async () => openPaths(await window.api.pickModels()));
    else if (k === 'w') run(() => active && closeTab(active));
    else if (k === 't' && e.shiftKey) run(reopenClosed);
    else if (k === 'tab') run(() => cycleTab(e.shiftKey ? -1 : 1));
    else if (k === 'home') run(() => activate(null));
    else if (k === 'f') {
      run(() => {
        if (active) activate(null);
        setTimeout(() => document.getElementById('library-search')?.focus());
      });
    } else if (/^[1-9]$/.test(k) && tabs[+k - 1]) run(() => activate(tabs[+k - 1].id));
    return;
  }
  if (!active || e.altKey || el.matches('input:not([type=range]):not([type=checkbox]), textarea, select')) return;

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
    h: hideSelected,
    pageup: () => step(-1),
    pagedown: () => step(1),
    escape: () => selectObject(null),
  };
  if (actions[k]) run(actions[k]);
  else if (k === ' ' && !el.matches('button, [role=tab], [role=button]')) run(togglePlay);
}

function hideSelected() {
  const s = activeSession();
  if (!s?.selected) return;
  s.selected.visible = false;
  s.edited = true;
  selectObject(null);
  viewer?.invalidateScene();
  touch();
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
      const paths = [...(e.dataTransfer?.files ?? [])].map((f) => window.api.pathForFile(f)).filter(Boolean);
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
      <strong>{images ? 'Texture olarak uygula' : 'Aç'}</strong>
      <span>{images ? 'Kanal, dosya adından anlaşılır.' : 'Her model kendi sekmesinde açılır, klasörler kütüphaneye eklenir.'}</span>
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
