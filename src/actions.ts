// Klavye, yüzen çubuk ve komut aramasının ortak kullandığı eylemler.
import {
  activate, activeSession, closeTab, openPaths, reload, selectObject, setLanguage, setMeasuring, setSection, setSettings, setUp, step, toast, touch, useStore, viewer,
} from './store.ts';
import { lang, LANGS, tr } from './i18n.ts';
import { isWeb } from './platform.ts';
import { ENV_PRESETS } from './three/environment.ts';
import { flipUp } from './three/orient.ts';
import { CHANNELS, type ShadeMode } from './three/shading.ts';
import type { ViewPreset } from './three/viewer.ts';

export const MODES: { id: ShadeMode; label: string; title: string }[] = [
  { id: 'textured', label: tr('Malzeme'), title: tr('Malzeme ve texture ile') },
  { id: 'solid', label: tr('Gri'), title: tr('Tek renk, yalnızca form') },
  { id: 'wire', label: tr('Tel kafes'), title: tr('Yalnızca kenarlar') },
  { id: 'uv', label: tr('UV deseni'), title: tr('Kontrol deseniyle UV gerilmesi') },
  { id: 'normals', label: 'Normal', title: tr('Yüzey normalleri') },
  { id: 'faces', label: tr('Yüzey yönü'), title: tr('Ön yüzler mavi, ters yüzler kırmızı') },
];

export const VIEWS: { id: ViewPreset; label: string; key: string }[] = [
  { id: 'home', label: tr('Genel'), key: '0' },
  { id: 'front', label: tr('Ön'), key: 'Num 1' },
  { id: 'back', label: tr('Arka'), key: 'Ctrl Num 1' },
  { id: 'right', label: tr('Sağ'), key: 'Num 3' },
  { id: 'left', label: tr('Sol'), key: 'Ctrl Num 3' },
  { id: 'top', label: tr('Üst'), key: 'Num 7' },
  { id: 'bottom', label: tr('Alt'), key: 'Ctrl Num 7' },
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
    return toast(tr('Görüntü panoya kopyalandı'));
  }
  const saved = await window.api.saveImage(shot, `${tab.name.replace(/\.[^.]+$/, '')}.png`);
  if (saved) toast(tr('Kaydedildi: {ad}', { ad: saved.split('\\').pop()! }));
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
    { label: tr('Ekrana sığdır'), key: 'F', model: true, run: () => viewer?.fit() },
    { label: tr('Ölç: iki nokta arası uzaklık'), key: 'M', model: true, on: measuring, run: toggleMeasuring },
    { label: tr('Kesit al'), key: 'C', model: true, on: !!section, run: toggleSection },
    { label: tr('Ölçeği ya da birimi değiştir…'), model: true, run: editScale },
    { label: tr('Başka bir modelle karşılaştır…'), key: 'Shift C', model: true, run: () => openPalette('compare') },
    { label: tr('GLB olarak dışa aktar…'), key: 'Ctrl E', model: true, run: () => useStore.setState({ exporting: true }) },
    ...MODES.map((m, i) => ({ label: tr('Görünüm: {ad}', { ad: m.label }), key: String(i + 1), model: true, on: o.mode === m.id, run: () => setSettings({ mode: m.id }) })),
    ...CHANNELS.map((c) => ({ label: tr('Kanal: {ad}', { ad: c.label }), model: true, on: o.mode === 'channel' && o.channel === c.id, run: () => setSettings({ mode: 'channel', channel: c.id }) })),
    toggle(tr('Kenarları modelin üstünde göster'), 'wire', 'W'),
    toggle(tr('Izgara'), 'grid', 'G'),
    toggle(tr('Sınır kutusu'), 'bounds', 'B'),
    ...(session?.stats.bones ? [toggle(tr('İskelet'), 'skeleton', 'K')] : []),
    toggle(tr('Zemin gölgesi'), 'shadow'),
    toggle(tr('Zemin yansıması'), 'reflect'),
    toggle(tr('Perspektifsiz görünüm'), 'ortho', 'O'),
    toggle(tr('Kendi kendine dönsün'), 'autoRotate', 'R'),
    toggle(tr('Bilgi paneli'), 'panel', 'I'),
    { label: tr('UV açılımı'), key: 'U', model: true, on: uvOpen, run: () => useStore.setState({ uvOpen: !uvOpen }) },
    ...VIEWS.map((v) => ({ label: tr('Açı: {ad}', { ad: v.label }), key: v.key, model: true, run: () => viewer?.view(v.id) })),
    ...ENV_PRESETS.map((e) => ({ label: tr('Işık: {ad}', { ad: e.label }), model: true, on: o.env === e.id, run: () => setSettings({ env: e.id }) })),
    { label: tr('Modeli baş aşağı çevir'), model: true, run: () => session && setUp(flipUp(session.model.up)) },
    { label: tr('Ekran görüntüsünü PNG kaydet'), model: true, run: () => takeShot('save') },
    { label: tr('Ekran görüntüsünü saydam kaydet'), model: true, run: () => takeShot('clear') },
    { label: tr('Ekran görüntüsünü panoya kopyala'), model: true, run: () => takeShot('copy') },
    { label: tr('Sonraki model'), key: 'Page Down', model: true, run: () => step(1) },
    { label: tr('Önceki model'), key: 'Page Up', model: true, run: () => step(-1) },
    { label: tr('Modeli yeniden yükle'), model: true, run: () => tab && reload(tab.id) },
    ...(isWeb ? [] : [{ label: tr('Klasörde göster'), model: true, run: () => tab && window.api.reveal(tab.path) }]),
    { label: tr('Sekmeyi kapat'), key: isWeb ? undefined : 'Ctrl W', // Tarayıcı bu tuşu kendine ayırır.
      model: true, run: () => tab && closeTab(tab.id) },
    { label: tr('Kütüphane'), key: 'Ctrl Home', run: () => activate(null) },
    { label: tr('Dosya aç…'), key: 'Ctrl O', run: async () => openPaths(await window.api.pickModels()) },
    { label: tr('Arşiv klasörü ekle…'), run: async () => openPaths(await window.api.pickFolders()) },
    { label: tr('Aynı modelin biçimlerini tek kartta topla'), on: o.grouped, run: () => setSettings({ grouped: !o.grouped }) },
    { label: o.theme === 'dark' ? tr('Açık temaya geç') : tr('Koyu temaya geç'), run: () => setSettings({ theme: o.theme === 'dark' ? 'light' : 'dark' }) },
    ...LANGS.filter((l) => l.id !== lang).map((l) => ({ label: `Dil / Language: ${l.label}`, run: () => setLanguage(l.id) })),
  ];
}
