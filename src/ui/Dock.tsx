import {
  Camera, ChevronDown, ChevronLeft, ChevronRight, Columns2, Copy, Eye, Maximize, PackageOpen, PanelRight, RotateCw, Ruler, Scissors, SunMedium, VectorSquare,
} from 'lucide-react';
import { MODES, openPalette, takeShot, toggleMeasuring, toggleSection, VIEWS } from '../actions.ts';
import { activeSession, compareWith, setSettings, step, useStore, viewer } from '../store.ts';
import { ENV_PRESETS } from '../three/environment.ts';
import { CHANNELS } from '../three/shading.ts';
import type { Backdrop } from '../three/viewer.ts';
import { Check, IconButton, Popover, Segmented, Slider } from './bits.tsx';

const BACKDROPS: { id: Backdrop; label: string }[] = [
  { id: 'auto', label: 'Tema' },
  { id: 'dark', label: 'Koyu' },
  { id: 'mid', label: 'Orta' },
  { id: 'light', label: 'Açık' },
];

/** Sahnenin altında duran denetimler. */
export function Dock() {
  const o = useStore((s) => s.settings);
  const uvOpen = useStore((s) => s.uvOpen);
  const measuring = useStore((s) => s.measuring);
  const section = useStore((s) => s.section);
  const compare = useStore((s) => s.compare);
  const tab = useStore((s) => s.tabs.find((t) => t.id === s.active));
  useStore((s) => s.tick);
  const session = activeSession();
  const off = !session;
  const mode = o.mode === 'channel' ? CHANNELS.find((c) => c.id === o.channel)! : MODES.find((m) => m.id === o.mode)!;
  const list = tab?.playlist ?? [];
  const index = list.findIndex((p) => p.toLowerCase() === tab?.path.toLowerCase());

  return (
    <div className="dock" role="toolbar" aria-label="Görünüm">
      {list.length > 1 && (
        <>
          <div className="pager">
            <IconButton icon={ChevronLeft} label="Önceki model (Page Up)" onClick={() => step(-1)} />
            <span>{index + 1} / {list.length}</span>
            <IconButton icon={ChevronRight} label="Sonraki model (Page Down)" onClick={() => step(1)} />
          </div>
          <span className="sep" />
        </>
      )}
      <Popover
        label="Görünüm modu"
        align="start"
        up
        trigger={(open, toggle) => (
          <button type="button" className="btn mode" aria-pressed={open || o.mode !== 'textured'} onClick={toggle} title="Görünüm modu (1–7)">
            <span>{mode.label}</span>
            <ChevronDown size={13} aria-hidden />
          </button>
        )}
      >
        <div className="list modes">
          {MODES.map((m, i) => (
            <button key={m.id} type="button" aria-pressed={o.mode === m.id} onClick={() => setSettings({ mode: m.id })}>
              <span><b>{m.label}</b><small>{m.title}</small></span> <kbd>{i + 1}</kbd>
            </button>
          ))}
        </div>
        <h4>Tek texture kanalı</h4>
        <div className="chips tight">
          {CHANNELS.map((c) => (
            <button key={c.id} type="button" aria-pressed={o.mode === 'channel' && o.channel === c.id} onClick={() => setSettings({ mode: 'channel', channel: c.id })}>{c.label}</button>
          ))}
        </div>
      </Popover>
      <Popover label="Sahnede göster" align="start" up trigger={(open, toggle) => <IconButton icon={Eye} label="Sahnede göster" active={open || o.wire || o.grid || o.bounds || o.skeleton} onClick={toggle} />}>
        <Check label="Kenarlar" hint="W" checked={o.wire} onChange={(wire) => setSettings({ wire })} />
        <Check label="Izgara" hint="G" checked={o.grid} onChange={(grid) => setSettings({ grid })} />
        <Check label="Sınır kutusu" hint="B" checked={o.bounds} onChange={(bounds) => setSettings({ bounds })} />
        {(off || session.stats.bones > 0) && <Check label="İskelet" hint="K" checked={o.skeleton} onChange={(skeleton) => setSettings({ skeleton })} />}
        <Check label="Zemin gölgesi" checked={o.shadow} onChange={(shadow) => setSettings({ shadow })} />
        <Check label="Zemin yansıması" checked={o.reflect} onChange={(reflect) => setSettings({ reflect })} />
      </Popover>
      <span className="sep" />

      <IconButton icon={Ruler} label="İki nokta arasını ölç (M)" text="Ölç" active={measuring} disabled={off} onClick={toggleMeasuring} />
      <IconButton icon={Scissors} label="Kesit al (C)" text="Kesit" active={!!section} disabled={off} onClick={toggleSection} />
      <IconButton icon={Columns2} label="Başka bir modelle karşılaştır (Shift+C)" text="Karşılaştır" active={!!compare} disabled={off} onClick={() => (compare ? compareWith(null) : openPalette('compare'))} />
      <span className="sep" />

      <IconButton icon={Maximize} label="Ekrana sığdır (F)" disabled={off} onClick={() => viewer?.fit()} />
      <Popover label="Kamera açısı" up align="center" trigger={(open, toggle) => <IconButton icon={RotateCw} label="Kamera açısı" active={open || o.autoRotate || o.ortho} onClick={toggle} />}>
        <div className="list">
          {VIEWS.map((v) => (
            <button key={v.id} type="button" onClick={() => viewer?.view(v.id)}>
              {v.label} <kbd>{v.key}</kbd>
            </button>
          ))}
        </div>
        <hr />
        <Check label="Perspektifsiz görünüm" hint="O" checked={o.ortho} onChange={(ortho) => setSettings({ ortho })} />
        <Check label="Kendi kendine dönsün" hint="R" checked={o.autoRotate} onChange={(autoRotate) => setSettings({ autoRotate })} />
      </Popover>
      <Popover label="Işık ve arka plan" up align="center" trigger={(open, toggle) => <IconButton icon={SunMedium} label="Işık ve arka plan" active={open} onClick={toggle} />}>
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
      </Popover>
      <Popover label="Kaydet ve dışa aktar" up trigger={(open, toggle) => <IconButton icon={Camera} label="Görüntü al ya da dışa aktar" active={open} disabled={off} onClick={toggle} />}>
        {(close) => (
          <>
            <div className="list">
              <button type="button" onClick={() => (close(), takeShot('save'))}>PNG olarak kaydet</button>
              <button type="button" onClick={() => (close(), takeShot('clear'))}>Saydam arka planla kaydet</button>
              <button type="button" onClick={() => (close(), takeShot('copy'))}>Görüntüyü kopyala <Copy size={13} aria-hidden /></button>
            </div>
            <hr />
            <div className="list">
              <button type="button" onClick={() => (close(), useStore.setState({ exporting: true }))}>
                <PackageOpen size={15} aria-hidden /> GLB olarak dışa aktar… <kbd>Ctrl E</kbd>
              </button>
            </div>
          </>
        )}
      </Popover>
      <span className="sep" />
      <IconButton icon={VectorSquare} label="UV açılımı (U)" active={uvOpen} onClick={() => useStore.setState({ uvOpen: !uvOpen })} />
      <IconButton icon={PanelRight} label="Bilgi paneli (I)" active={o.panel} onClick={() => setSettings({ panel: !o.panel })} />
    </div>
  );
}
