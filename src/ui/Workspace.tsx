import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type * as THREE from 'three';
import { ArrowRight, ChevronLeft, ChevronRight, Pause, Play, Repeat, TriangleAlert, X } from 'lucide-react';
import { activeSession, attachViewer, closePeek, currentMaterial, ensurePlaylist, reload, setSettings, step, useStore, viewer } from '../store.ts';
import { togglePlay } from '../actions.ts';
import { moves, Viewer, type Rect, type ViewPreset } from '../three/viewer.ts';
import { SLOTS, type StdMaterial } from '../three/materials.ts';
import { clock, dimensions, fill, percent, short } from '../format.ts';
import { LOCALE, tr } from '../i18n.ts';
import { isWeb } from '../platform.ts';
import type { UvReport } from '../three/uvView.ts';
import { IconButton } from './bits.tsx';
import { Dock } from './Dock.tsx';
import { Inspector } from './Inspector.tsx';
import { cachedThumb } from './thumbs.ts';
import { Compare, CompareStrip, MeasureLabels, MeasureStrip, SectionStrip } from './Tools.tsx';

const rectIn = (el: Element, parent: DOMRect): Rect => {
  const r = el.getBoundingClientRect();
  return { x: r.x - parent.x, y: r.y - parent.y, width: r.width, height: r.height };
};

export function Workspace({ hidden, peek }: { hidden: boolean; peek: boolean }) {
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const uvOpen = useStore((s) => s.uvOpen) && !peek;
  const panel = useStore((s) => s.settings.panel) && !peek;

  useLayoutEffect(() => {
    if (!viewer) attachViewer(new Viewer(canvas.current!, surface.current!, useStore.getState().settings));
  }, []);

  useLayoutEffect(() => {
    const layout = () => {
      const box = stage.current!.getBoundingClientRect();
      if (box.width < 2 || box.height < 2) return;
      const uv = stage.current!.querySelector('.uv-surface');
      viewer?.setLayout(box.width, box.height, rectIn(surface.current!, box), uv ? rectIn(uv, box) : null);
    };
    const ro = new ResizeObserver(layout);
    ro.observe(stage.current!);
    ro.observe(surface.current!);
    layout();
    return () => ro.disconnect();
  }, [uvOpen, hidden]);

  return (
    <div className={`workspace ${peek ? 'peek' : ''}`} hidden={hidden} role={peek ? 'dialog' : undefined} aria-label={peek ? tr('Hızlı bakış') : undefined}>
      <div className="stage" ref={stage}>
        <canvas ref={canvas} />
        {uvOpen && <UvPane />}
        <div className="scene">
          <div className="surface" ref={surface} />
          <Overlays peek={peek} />
        </div>
      </div>
      {panel && <Inspector />}
    </div>
  );
}

const PHASES = { read: tr('Dosya okunuyor'), parse: tr('Model çözümleniyor'), textures: tr('Texture’lar yükleniyor'), gpu: tr('Görüntü hazırlanıyor') };

function Overlays({ peek }: { peek: boolean }) {
  const tab = useStore((s) => s.tabs.find((t) => t.id === s.active));
  const measuring = useStore((s) => s.measuring);
  const section = useStore((s) => s.section);
  const comparing = useStore((s) => s.compare);
  useStore((s) => s.tick);
  const session = activeSession();

  useEffect(() => {
    if (tab && !tab.playlist) void ensurePlaylist(tab.id);
  }, [tab?.id, tab?.playlist]);

  if (!tab) return null;
  const ready = session && tab.status === 'ready';
  const s = ready ? session.stats : undefined;
  const dims = s && dimensions(s.size, session!.model);
  const thumb = !ready && tab.status !== 'error' ? cachedThumb(tab.path)?.url : undefined;
  // Dosyada kayıtlı ama hiçbir şeyi kıpırdatmayan tek animasyon için çubuk gösterilmez.
  const animated = ready && (session.model.clips.length > 1 || session.model.clips.some(moves));

  return (
    <>
      {!ready && tab.status !== 'error' && (
        <div className={`status ${thumb ? 'with-thumb' : ''}`} role="status">
          {thumb && <img src={thumb} alt="" />}
          <div className="spinner" />
          <strong>{tab.name}</strong>
          <span>{tab.phase ? PHASES[tab.phase] : tr('Sırada bekliyor')}…</span>
        </div>
      )}
      {tab.status === 'error' && (
        <div className="status" role="alert">
          <TriangleAlert size={28} strokeWidth={1.5} aria-hidden />
          <strong>{tr('{ad} açılamadı', { ad: tab.name })}</strong>
          <span>{tab.error}</span>
          <div className="actions">
            <button type="button" className="btn solid" onClick={() => reload(tab.id)}>{tr('Yeniden dene')}</button>
            {!isWeb && <button type="button" className="btn solid" onClick={() => window.api.reveal(tab.path)}>{tr('Klasörde göster')}</button>}
          </div>
        </div>
      )}
      {peek && <PeekBar name={tab.name} />}
      {comparing && <Compare />}
      {ready && (measuring || !session.measures.empty) && <MeasureLabels session={session} />}
      {s && dims && !comparing && (
        <div className="hud">
          {s.triangles > 0 && <span><b>{short(s.triangles)}</b> {tr('üçgen', { n: s.triangles })}</span>}
          {s.points > 0 && <span><b>{short(s.points)}</b> {tr('nokta', { n: s.points })}</span>}
          <span><b>{dims.values.join(' × ')}</b> {dims.unit}</span>
        </div>
      )}
      {ready && <Gizmo />}
      <div className="bottom">
        {animated && !peek && <AnimationBar key={session.scene.uuid} />}
        {ready && measuring && <MeasureStrip session={session} />}
        {ready && section && <SectionStrip session={session} />}
        {comparing && <CompareStrip />}
        {!peek && <Dock />}
      </div>
    </>
  );
}

/** Hızlı bakışın başlığı ve düğmeleri. */
function PeekBar({ name }: { name: string }) {
  return (
    <div className="peek-bar">
      <strong>{name}</strong>
      <IconButton icon={ChevronLeft} label={tr('Önceki model (←)')} onClick={() => step(-1)} />
      <IconButton icon={ChevronRight} label={tr('Sonraki model (→)')} onClick={() => step(1)} />
      <button type="button" className="btn primary" title={tr('Sekmede aç (Enter)')} onClick={() => closePeek(true)}>{tr('Aç')} <ArrowRight size={14} aria-hidden /></button>
      <IconButton icon={X} label={tr('Kapat (Boşluk)')} onClick={() => closePeek(false)} />
    </div>
  );
}

const AXES: { v: [number, number, number]; name: string; view: ViewPreset; main: boolean }[] = [
  { v: [1, 0, 0], name: 'X', view: 'right', main: true },
  { v: [0, 1, 0], name: 'Y', view: 'top', main: true },
  { v: [0, 0, 1], name: 'Z', view: 'front', main: true },
  { v: [-1, 0, 0], name: '-X', view: 'left', main: false },
  { v: [0, -1, 0], name: '-Y', view: 'bottom', main: false },
  { v: [0, 0, -1], name: '-Z', view: 'back', main: false },
];

/** Köşedeki yön göstergesi; uçlara tıklayınca o yönden bakılır. */
function Gizmo() {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (!viewer) return;
    const turn = ({ quaternion: q }: THREE.Camera) => {
      const svg = ref.current;
      if (!svg) return;
      const { x, y, z, w } = q;
      // Kamera döndürmesinin tersi: dünya eksenlerinin ekrandaki yönü.
      const project = ([a, b, c]: [number, number, number]) => [
        (1 - 2 * (y * y + z * z)) * a + 2 * (x * y + w * z) * b + 2 * (x * z - w * y) * c,
        2 * (x * y - w * z) * a + (1 - 2 * (x * x + z * z)) * b + 2 * (y * z + w * x) * c,
        2 * (x * z + w * y) * a + 2 * (y * z - w * x) * b + (1 - 2 * (x * x + y * y)) * c,
      ];
      const nodes = [...svg.children] as SVGGElement[];
      const depth = new Map<SVGGElement, number>();
      for (const g of nodes) {
        const [px, py, pz] = project(AXES[+g.dataset.axis!].v);
        g.querySelector('line')?.setAttribute('x2', String(px * 27));
        g.querySelector('line')?.setAttribute('y2', String(-py * 27));
        g.querySelector('.tip')!.setAttribute('transform', `translate(${px * 27} ${-py * 27})`);
        g.style.opacity = String(0.55 + 0.45 * ((pz + 1) / 2));
        depth.set(g, pz);
      }
      nodes.sort((a, b) => depth.get(a)! - depth.get(b)!).forEach((n, i) => svg.children[i] !== n && svg.appendChild(n));
    };
    viewer.onDraw.add(turn);
    viewer.invalidate();
    return () => void viewer!.onDraw.delete(turn);
  }, []);
  return (
    <svg className="gizmo" ref={ref} viewBox="-38 -38 76 76" aria-label={tr('Yön göstergesi')}>
      {AXES.map((a, i) => (
        <g key={a.name} data-axis={i} className={`axis-${a.name.slice(-1).toLowerCase()} ${a.main ? 'main' : ''}`} onClick={() => viewer?.view(a.view)}>
          {a.main && <line x1="0" y1="0" x2="0" y2="0" />}
          <g className="tip">
            <circle r={a.main ? 8 : 5} />
            {a.main && <text dy="3.4">{a.name}</text>}
          </g>
        </g>
      ))}
    </svg>
  );
}

function AnimationBar() {
  const time = useStore((s) => s.time);
  const [, force] = useState(0);
  const s = activeSession()!;
  const clip = s.model.clips[s.clip];
  const update = () => force((n) => n + 1);
  const wasPlaying = useRef(false);
  if (!clip) return null;
  return (
    <div className="anim">
      <button
        type="button"
        className="btn btn-icon"
        title={tr('Oynat / duraklat (Boşluk)')}
        aria-label={s.playing ? tr('Duraklat') : tr('Oynat')}
        onClick={() => {
          togglePlay();
          update();
        }}
      >
        {s.playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}
      </button>
      {s.model.clips.length > 1 ? (
        <select
          aria-label={tr('Animasyon')}
          value={s.clip}
          onChange={(e) => {
            s.playClip(+e.target.value);
            useStore.setState({ time: 0 });
            viewer?.invalidateScene();
            update();
          }}
        >
          {s.model.clips.map((c, i) => (
            <option key={c.uuid} value={i}>{c.name || tr('Animasyon {no}', { no: i + 1 })}</option>
          ))}
        </select>
      ) : (
        <span className="clip-name" title={clip.name}>{clip.name || tr('Animasyon')}</span>
      )}
      <input
        type="range"
        aria-label={tr('Zaman')}
        min={0}
        max={clip.duration || 0.001}
        step={0.001}
        value={Math.min(time, clip.duration)}
        style={fill(time, 0, clip.duration)}
        onPointerDown={() => {
          wasPlaying.current = s.playing;
          s.playing = false;
        }}
        onPointerUp={() => {
          s.playing = wasPlaying.current;
          viewer?.invalidate();
          update();
        }}
        onChange={(e) => {
          s.seek(+e.target.value);
          useStore.setState({ time: +e.target.value });
          viewer?.invalidateScene();
        }}
      />
      <span className="time">{clock(time)} / {clock(clip.duration)}</span>
      <select
        aria-label={tr('Hız')}
        value={s.speed}
        onChange={(e) => {
          s.speed = +e.target.value;
          update();
        }}
      >
        {[0.1, 0.25, 0.5, 1, 1.5, 2].map((v) => <option key={v} value={v}>{v.toLocaleString(LOCALE)}×</option>)}
      </select>
      <button
        type="button"
        className="btn btn-icon"
        aria-pressed={s.loop}
        aria-label={tr('Döngü')}
        title={tr('Döngü')}
        onClick={() => {
          s.setLoop(!s.loop);
          update();
        }}
      >
        <Repeat size={15} aria-hidden />
      </button>
    </div>
  );
}

function UvPane() {
  const surface = useRef<HTMLDivElement>(null);
  const active = useStore((s) => s.active);
  const status = useStore((s) => s.tabs.find((t) => t.id === s.active)?.status);
  useStore((s) => s.uvMaterial);
  const slot = useStore((s) => s.uvTexture);
  const channel = useStore((s) => s.settings.uvChannel);
  const theme = useStore((s) => s.settings.theme);
  const tick = useStore((s) => s.tick);
  const [showTexture, setShowTexture] = useState(true);
  const [report, setReport] = useState<UvReport | null>(null);

  const session = activeSession();
  const entry = currentMaterial();
  const mat = entry?.material as StdMaterial | undefined;
  const available = SLOTS.filter((x) => mat?.[x.slot]);
  const shown = available.find((x) => x.slot === slot) ?? available[0];
  const texture = (shown && mat?.[shown.slot]) ?? null;

  useEffect(() => {
    setReport(session && viewer ? { ...viewer.showUv(entry, channel, texture, showTexture) } : null);
  }, [active, status, entry?.id, channel, texture, showTexture, theme, tick]);

  useEffect(() => {
    const el = surface.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      viewer?.uv.zoomAt(Math.exp(-e.deltaY * 0.0014), ((e.clientX - r.x) / r.width) * 2 - 1, 1 - ((e.clientY - r.y) / r.height) * 2);
      viewer?.invalidate();
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  const materials = session?.model.materials ?? [];
  return (
    <section className="uv" aria-label={tr('UV açılımı')}>
      <div className="uv-bar">
        <select aria-label={tr('Malzeme')} value={entry?.id ?? ''} disabled={!materials.length} onChange={(e) => useStore.setState({ uvMaterial: e.target.value })}>
          {materials.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
        {(report?.channels ?? 0) > 1 && (
          <select aria-label={tr('UV kanalı')} value={Math.min(channel, report!.channels - 1)} onChange={(e) => setSettings({ uvChannel: +e.target.value })}>
            {Array.from({ length: report!.channels }, (_, i) => <option key={i} value={i}>UV {i + 1}</option>)}
          </select>
        )}
        {available.length > 0 && (
          <select
            aria-label={tr('Arka plan texture')}
            value={showTexture ? shown.slot : ''}
            onChange={(e) => {
              setShowTexture(!!e.target.value);
              if (e.target.value) useStore.setState({ uvTexture: e.target.value as typeof slot });
            }}
          >
            {available.map((x) => <option key={x.slot} value={x.slot}>{x.label}</option>)}
            <option value="">{tr('Texture yok')}</option>
          </select>
        )}
      </div>
      <div
        className="uv-surface"
        ref={surface}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (!e.buttons) return;
          viewer?.uv.pan(e.movementX, e.movementY, e.currentTarget.clientHeight);
          viewer?.invalidate();
        }}
        onDoubleClick={() => {
          viewer?.uv.reset();
          viewer?.invalidate();
        }}
      />
      <div className="uv-report">
        {!report || !session ? null : report.channels === 0 ? (
          <span>{tr('Bu malzemede UV yok')}</span>
        ) : (
          <>
            <span title={tr('0–1 karesinin UV adalarıyla dolu kısmı')}>{tr('Doluluk')} <b>{percent(report.coverage)}</b></span>
            <span title={tr('Birden çok yüzeyin aynı texture alanını kullandığı kısım')}>{tr('Çakışma')} <b>{percent(report.overlap)}</b></span>
            {report.outside && <span title={tr('Texture bu bölgelerde tekrarlanır; soluk çizilen kısım tekrarıdır')}>{tr('0–1 dışına taşıyor')}</span>}
            {report.tile && <span title={tr('Açılımın tamamı 0–1 karesinin dışında. Texture tekrarlandığı için model doğru görünür; burada 0–1 karesine taşınarak gösteriliyor.')}>{tr('Kare {x}, {y}', { x: report.tile[0], y: report.tile[1] })}</span>}
          </>
        )}
      </div>
    </section>
  );
}
