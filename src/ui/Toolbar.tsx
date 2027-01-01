import {
  Bone, Box, Camera, ChevronDown, Copy, Grid3x3, Maximize, Moon, PanelRight, RotateCw, Spline, Sun, SunMedium, SwatchBook, VectorSquare,
} from 'lucide-react';
import { activeSession, setSettings, toast, useStore, viewer } from '../store.ts';
import { CHANNELS, type ShadeMode } from '../three/shading.ts';
import { ENV_PRESETS } from '../three/environment.ts';
import type { Backdrop, ViewPreset } from '../three/viewer.ts';
import { IconButton, Popover, Segmented, Slider } from './bits.tsx';

export const MODES: { id: ShadeMode; label: string; title: string }[] = [
  { id: 'textured', label: 'Texture', title: 'Malzeme ve texture ile (1)' },
  { id: 'solid', label: 'Gri', title: 'Tek renk, yalnızca form (2)' },
  { id: 'wire', label: 'Tel kafes', title: 'Yalnızca kenarlar (3)' },
  { id: 'uv', label: 'UV deseni', title: 'Kontrol deseniyle UV gerilmesi (4)' },
  { id: 'normals', label: 'Normal', title: 'Yüzey normalleri (5)' },
  { id: 'faces', label: 'Yüzey yönü', title: 'Ön yüzler mavi, ters yüzler kırmızı (6)' },
];

const VIEWS: { id: ViewPreset; label: string; key: string }[] = [
  { id: 'home', label: 'Genel', key: '0' },
  { id: 'front', label: 'Ön', key: 'Num 1' },
  { id: 'back', label: 'Arka', key: 'Ctrl Num 1' },
  { id: 'right', label: 'Sağ', key: 'Num 3' },
  { id: 'left', label: 'Sol', key: 'Ctrl Num 3' },
  { id: 'top', label: 'Üst', key: 'Num 7' },
  { id: 'bottom', label: 'Alt', key: 'Ctrl Num 7' },
];

const BACKDROPS: { id: Backdrop; label: string }[] = [
  { id: 'auto', label: 'Tema' },
  { id: 'dark', label: 'Koyu' },
  { id: 'mid', label: 'Orta' },
  { id: 'light', label: 'Açık' },
];

async function takeShot(kind: 'save' | 'clear' | 'copy') {
  const s = useStore.getState();
  const tab = s.tabs.find((t) => t.id === s.active);
  const shot = await viewer?.screenshot(kind === 'clear');
  if (!shot || !tab) return;
  if (kind === 'copy') {
    window.api.copyImage(shot);
    return toast('Görüntü panoya kopyalandı');
  }
  const saved = await window.api.saveImage(shot, `${tab.name.replace(/\.[^.]+$/, '')}.png`);
  if (saved) toast(`Kaydedildi: ${saved.split('\\').pop()}`);
}

export function Toolbar() {
  const o = useStore((s) => s.settings);
  const uvOpen = useStore((s) => s.uvOpen);
  useStore((s) => s.tick);
  useStore((s) => s.active);
  const session = activeSession();
  const ready = !!session;
  const channel = CHANNELS.find((c) => c.id === o.channel)!;

  return (
    <div className="toolbar" role="toolbar" aria-label="Görünüm">
      <Segmented label="Görünüm modu" value={o.mode} options={MODES} onChange={(mode) => setSettings({ mode })} />
      <Popover
        label="Texture kanalı"
        align="start"
        trigger={(_open, toggle) => (
          <button type="button" className="btn" aria-pressed={o.mode === 'channel'} onClick={toggle} title="Tek bir texture kanalını ışıksız göster (7)">
            <SwatchBook size={16} strokeWidth={1.75} aria-hidden />
            <span>{o.mode === 'channel' ? channel.label : 'Kanal'}</span>
            <ChevronDown size={13} aria-hidden />
          </button>
        )}
      >
        <div className="list">
          {CHANNELS.map((c) => (
            <button key={c.id} type="button" aria-pressed={o.mode === 'channel' && o.channel === c.id} onClick={() => setSettings({ mode: 'channel', channel: c.id })}>
              {c.label}
            </button>
          ))}
        </div>
      </Popover>

      <span className="sep" />
      <IconButton icon={Spline} label="Kenarları modelin üstünde göster (W)" active={o.wire} onClick={() => setSettings({ wire: !o.wire })} />
      <IconButton icon={Grid3x3} label="Izgara (G)" active={o.grid} onClick={() => setSettings({ grid: !o.grid })} />
      <IconButton icon={Box} label="Sınır kutusu (B)" active={o.bounds} onClick={() => setSettings({ bounds: !o.bounds })} />
      <IconButton
        icon={Bone}
        label={session && !session.stats.bones ? 'Bu modelde iskelet yok' : 'İskelet (K)'}
        active={o.skeleton}
        disabled={ready && !session.stats.bones}
        onClick={() => setSettings({ skeleton: !o.skeleton })}
      />
      <span className="grow" />

      <IconButton icon={Maximize} label="Ekrana sığdır (F)" disabled={!ready} onClick={() => viewer?.fit()} />
      <Popover
        label="Kamera"
        trigger={(open, toggle) => <IconButton icon={RotateCw} label="Kamera açısı" text="Açı" active={open || o.autoRotate || o.ortho} onClick={toggle} />}
      >
        <div className="list">
          {VIEWS.map((v) => (
            <button key={v.id} type="button" onClick={() => viewer?.view(v.id)}>
              {v.label} <kbd>{v.key}</kbd>
            </button>
          ))}
        </div>
        <label className="check">
          <input type="checkbox" checked={o.ortho} onChange={(e) => setSettings({ ortho: e.target.checked })} />
          Perspektifsiz görünüm <kbd>O</kbd>
        </label>
        <label className="check">
          <input type="checkbox" checked={o.autoRotate} onChange={(e) => setSettings({ autoRotate: e.target.checked })} />
          Kendi kendine dönsün <kbd>R</kbd>
        </label>
      </Popover>
      <Popover label="Işık ve arka plan" trigger={(open, toggle) => <IconButton icon={SunMedium} label="Işık ve arka plan" text="Işık" active={open} onClick={toggle} />}>
        <div className="field">
          <span>Ortam</span>
          <Segmented label="Ortam" value={o.env} options={ENV_PRESETS} onChange={(env) => setSettings({ env })} />
        </div>
        <Slider
          label="Işık yönü"
          value={Math.round((o.envRotation * 180) / Math.PI)}
          min={-180}
          max={180}
          step={1}
          format={(v) => `${v}°`}
          onChange={(v) => setSettings({ envRotation: (v * Math.PI) / 180 })}
        />
        <Slider label="Pozlama" value={o.exposure} min={0.2} max={3} step={0.05} format={(v) => v.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} onChange={(exposure) => setSettings({ exposure })} />
        <div className="field">
          <span>Arka plan</span>
          <Segmented label="Arka plan" value={o.backdrop} options={BACKDROPS} onChange={(backdrop) => setSettings({ backdrop })} />
        </div>
        <label className="check">
          <input type="checkbox" checked={o.shadow} onChange={(e) => setSettings({ shadow: e.target.checked })} />
          Zemin gölgesi
        </label>
        <label className="check">
          <input type="checkbox" checked={o.theme === 'light'} onChange={(e) => setSettings({ theme: e.target.checked ? 'light' : 'dark' })} />
          Açık renkli arayüz {o.theme === 'light' ? <Sun size={14} aria-hidden /> : <Moon size={14} aria-hidden />}
        </label>
      </Popover>
      <Popover label="Ekran görüntüsü" trigger={(open, toggle) => <IconButton icon={Camera} label="Ekran görüntüsü" active={open} disabled={!ready} onClick={toggle} />}>
        <div className="list">
          <button type="button" onClick={() => takeShot('save')}>PNG olarak kaydet</button>
          <button type="button" onClick={() => takeShot('clear')}>Saydam arka planla kaydet</button>
          <button type="button" onClick={() => takeShot('copy')}>
            Panoya kopyala <Copy size={13} aria-hidden />
          </button>
        </div>
      </Popover>
      <span className="sep" />
      <IconButton icon={VectorSquare} label="UV açılımı (U)" text="UV" active={uvOpen} onClick={() => useStore.setState({ uvOpen: !uvOpen })} />
      <IconButton icon={PanelRight} label="Bilgi paneli (I)" active={o.panel} onClick={() => setSettings({ panel: !o.panel })} />
    </div>
  );
}
