// Klavye, yüzen çubuk ve komut aramasının ortak kullandığı eylemler.
import {
  activate, activeSession, closeTab, openPaths, reload, selectObject, setMeasuring, setSection, setSettings, setUp, step, toast, touch, useStore, viewer,
} from './store.ts';
import { isWeb } from './platform.ts';
import { ENV_PRESETS } from './three/environment.ts';
import { flipUp } from './three/orient.ts';
import { CHANNELS, type ShadeMode } from './three/shading.ts';
import type { ViewPreset } from './three/viewer.ts';

export const MODES: { id: ShadeMode; label: string; title: string }[] = [
  { id: 'textured', label: 'Malzeme', title: 'Malzeme ve texture ile' },
  { id: 'solid', label: 'Gri', title: 'Tek renk, yalnızca form' },
  { id: 'wire', label: 'Tel kafes', title: 'Yalnızca kenarlar' },
  { id: 'uv', label: 'UV deseni', title: 'Kontrol deseniyle UV gerilmesi' },
  { id: 'normals', label: 'Normal', title: 'Yüzey normalleri' },
  { id: 'faces', label: 'Yüzey yönü', title: 'Ön yüzler mavi, ters yüzler kırmızı' },
];

export const VIEWS: { id: ViewPreset; label: string; key: string }[] = [
  { id: 'home', label: 'Genel', key: '0' },
  { id: 'front', label: 'Ön', key: 'Num 1' },
  { id: 'back', label: 'Arka', key: 'Ctrl Num 1' },
  { id: 'right', label: 'Sağ', key: 'Num 3' },
  { id: 'left', label: 'Sol', key: 'Ctrl Num 3' },
  { id: 'top', label: 'Üst', key: 'Num 7' },
  { id: 'bottom', label: 'Alt', key: 'Ctrl Num 7' },
];

const activeTab = () => {
  const s = useStore.getState();
  return s.tabs.find((t) => t.id === s.active);
};

export async function takeShot(kind: 'save' | 'clear' | 'copy') {
  const tab = activeTab();
  const shot = await viewer?.screenshot(kind === 'clear');
  if (!shot || !tab) return;
  if (kind === 'copy') {
    window.api.copyImage(shot);
    return toast('Görüntü panoya kopyalandı');
  }
  const saved = await window.api.saveImage(shot, `${tab.name.replace(/\.[^.]+$/, '')}.png`);
  if (saved) toast(`Kaydedildi: ${saved.split('\\').pop()}`);
}

export function togglePlay() {
  const s = activeSession();
  if (!s?.action) return;
  if (!s.playing && s.action.time >= s.model.clips[s.clip].duration) s.seek(0);
  s.action.paused = false;
  s.playing = !s.playing;
  viewer?.invalidate(); // Çizim döngüsünü uyandırır.
  touch();
}

export function hideSelected() {
  const s = activeSession();
  if (!s?.selected) return;
  s.selected.visible = false;
  s.edited = true;
  selectObject(null);
  viewer?.invalidateScene();
  touch();
}

export const toggleMeasuring = () => activeSession() && setMeasuring(!useStore.getState().measuring);
export const toggleSection = () => {
  const session = activeSession();
  if (!session) return;
  // Kesit önce en uzun yatay eksende, tam ortadan başlar.
  const { x, z } = session.stats.size;
  setSection(useStore.getState().section ? null : { axis: x > z ? 'x' : 'z', at: 0.5, flip: false });
};
/** Bilgi panelinde en uzun kenarın ölçüsünü yazılabilir hale getirir. */
export function editScale() {
  const size = activeSession()?.stats.size;
  if (!size) return;
  setSettings({ panel: true });
  useStore.setState({ panelTab: 'info' });
  const longest = (['x', 'y', 'z'] as const).reduce((a, b) => (size[b] > size[a] ? b : a));
  setTimeout(() => document.getElementById(`size-${longest}`)?.focus());
}
export const openPalette = (palette: 'all' | 'compare' = 'all') => useStore.setState({ palette });
export const focusLibrarySearch = () => {
  activate(null);
  setTimeout(() => document.getElementById('library-search')?.focus());
};

export interface Command {
  label: string;
  key?: string;
  /** Yalnızca açık ve hazır bir model varken anlamlı. */
  model?: boolean;
  on?: boolean;
  run: () => unknown;
}

export function commands(): Command[] {
  const { settings: o, uvOpen, measuring, section } = useStore.getState();
  const tab = activeTab();
  const session = activeSession();
  const toggle = (label: string, key: 'wire' | 'grid' | 'bounds' | 'skeleton' | 'shadow' | 'reflect' | 'ortho' | 'autoRotate' | 'panel', k?: string): Command => ({
    label, key: k, model: true, on: o[key], run: () => setSettings({ [key]: !o[key] }),
  });
  return [
    { label: 'Ekrana sığdır', key: 'F', model: true, run: () => viewer?.fit() },
    { label: 'Ölç: iki nokta arası uzaklık', key: 'M', model: true, on: measuring, run: toggleMeasuring },
    { label: 'Kesit al', key: 'C', model: true, on: !!section, run: toggleSection },
    { label: 'Ölçeği ya da birimi değiştir…', model: true, run: editScale },
    { label: 'Başka bir modelle karşılaştır…', key: 'Shift C', model: true, run: () => openPalette('compare') },
    { label: 'GLB olarak dışa aktar…', key: 'Ctrl E', model: true, run: () => useStore.setState({ exporting: true }) },
    ...MODES.map((m, i) => ({ label: `Görünüm: ${m.label}`, key: String(i + 1), model: true, on: o.mode === m.id, run: () => setSettings({ mode: m.id }) })),
    ...CHANNELS.map((c) => ({ label: `Kanal: ${c.label}`, model: true, on: o.mode === 'channel' && o.channel === c.id, run: () => setSettings({ mode: 'channel', channel: c.id }) })),
    toggle('Kenarları modelin üstünde göster', 'wire', 'W'),
    toggle('Izgara', 'grid', 'G'),
    toggle('Sınır kutusu', 'bounds', 'B'),
    ...(session?.stats.bones ? [toggle('İskelet', 'skeleton', 'K')] : []),
    toggle('Zemin gölgesi', 'shadow'),
    toggle('Zemin yansıması', 'reflect'),
    toggle('Perspektifsiz görünüm', 'ortho', 'O'),
    toggle('Kendi kendine dönsün', 'autoRotate', 'R'),
    toggle('Bilgi paneli', 'panel', 'I'),
    { label: 'UV açılımı', key: 'U', model: true, on: uvOpen, run: () => useStore.setState({ uvOpen: !uvOpen }) },
    ...VIEWS.map((v) => ({ label: `Açı: ${v.label}`, key: v.key, model: true, run: () => viewer?.view(v.id) })),
    ...ENV_PRESETS.map((e) => ({ label: `Işık: ${e.label}`, model: true, on: o.env === e.id, run: () => setSettings({ env: e.id }) })),
    { label: 'Modeli baş aşağı çevir', model: true, run: () => session && setUp(flipUp(session.model.up)) },
    { label: 'Ekran görüntüsünü PNG kaydet', model: true, run: () => takeShot('save') },
    { label: 'Ekran görüntüsünü saydam kaydet', model: true, run: () => takeShot('clear') },
    { label: 'Ekran görüntüsünü panoya kopyala', model: true, run: () => takeShot('copy') },
    { label: 'Sonraki model', key: 'Page Down', model: true, run: () => step(1) },
    { label: 'Önceki model', key: 'Page Up', model: true, run: () => step(-1) },
    { label: 'Modeli yeniden yükle', model: true, run: () => tab && reload(tab.id) },
    ...(isWeb ? [] : [{ label: 'Klasörde göster', model: true, run: () => tab && window.api.reveal(tab.path) }]),
    { label: 'Sekmeyi kapat', key: isWeb ? undefined : 'Ctrl W', // Tarayıcı bu tuşu kendine ayırır.
      model: true, run: () => tab && closeTab(tab.id) },
    { label: 'Kütüphane', key: 'Ctrl Home', run: () => activate(null) },
    { label: 'Dosya aç…', key: 'Ctrl O', run: async () => openPaths(await window.api.pickModels()) },
    { label: 'Arşiv klasörü ekle…', run: async () => openPaths(await window.api.pickFolders()) },
    { label: 'Aynı modelin biçimlerini tek kartta topla', on: o.grouped, run: () => setSettings({ grouped: !o.grouped }) },
    { label: o.theme === 'dark' ? 'Açık temaya geç' : 'Koyu temaya geç', run: () => setSettings({ theme: o.theme === 'dark' ? 'light' : 'dark' }) },
  ];
}
