// Ölçüm, kesit ve karşılaştırmanın sahne üstündeki yazıları ve şeritleri.
import { useLayoutEffect, useRef } from 'react';
import * as THREE from 'three';
import { ArrowLeftRight, FlipHorizontal2, Undo2, X } from 'lucide-react';
import { activate, activeSession, compareWith, sessionOf, setMeasuring, setSection, setTrueScale, useStore, viewer, type Tab } from '../store.ts';
import { dimensions, fill, lengthText, num, short, unitFor, UNITS } from '../format.ts';
import type { Session } from '../three/viewer.ts';
import { IconButton, Segmented } from './bits.tsx';
import { LengthInput } from './Scale.tsx';

// --- Ölçüm ---------------------------------------------------------------------------

export function MeasureLabels({ session }: { session: Session }) {
  useStore((s) => s.measured);
  useStore((s) => s.measuring);
  const box = useRef<HTMLDivElement>(null);
  const { list, start, hover } = session.measures;
  const all = start && hover ? [...list, { a: start, b: hover }] : list;
  useLayoutEffect(() => {
    const middle = new THREE.Vector3();
    const place = () => {
      all.forEach(({ a, b }, i) => {
        const el = box.current?.children[i] as HTMLElement | undefined;
        const p = viewer?.project(middle.addVectors(a, b).multiplyScalar(0.5));
        if (!el) return;
        el.hidden = !p;
        if (p) el.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -50%)`;
      });
    };
    place();
    viewer?.onDraw.add(place);
    return () => void viewer?.onDraw.delete(place);
  });
  return (
    <div className="measure-labels" ref={box}>
      {all.map(({ a, b }, i) => (
        <span key={i}>{lengthText(a.distanceTo(b), session.model)}</span>
      ))}
    </div>
  );
}

export function MeasureStrip({ session }: { session: Session }) {
  useStore((s) => s.measured);
  const { measures: m } = session;
  const { model } = session;
  const moving = !!m.start;
  const last = m.start && m.hover ? { a: m.start, b: m.hover } : m.list.at(-1);
  const length = last?.a.distanceTo(last.b) ?? 0;
  const as = unitFor(length, model);
  const changed = () => {
    useStore.setState((s) => ({ measured: s.measured + 1 }));
    viewer?.invalidate();
  };
  return (
    <div className="strip" role="group" aria-label="Ölçüm">
      {last ? (
        <span className="deltas">
          {moving ? (
            <b>{lengthText(length, model)}</b>
          ) : (
            <label className="real">Gerçek uzunluk <LengthInput session={session} length={length} as={as} label="Ölçülen yerin gerçek uzunluğu" /> {as ? UNITS[as].label : 'birim'}</label>
          )}
          {(['x', 'y', 'z'] as const).map((k) => (
            <span key={k}><i className={`axis-${k}`}>{k.toUpperCase()}</i> {lengthText(Math.abs(last.a[k] - last.b[k]), model)}</span>
          ))}
        </span>
      ) : (
        <span>Modelde iki nokta seç. İmleç yakındaki köşelere oturur.</span>
      )}
      <IconButton icon={Undo2} label="Son noktayı geri al (Backspace)" disabled={m.empty} onClick={() => (m.undo(), changed())} />
      <button type="button" className="btn" disabled={m.empty} onClick={() => (m.clear(), changed())}>Temizle</button>
      <IconButton icon={X} label="Ölçümü bitir (Esc)" onClick={() => setMeasuring(false)} />
    </div>
  );
}

// --- Kesit ---------------------------------------------------------------------------

const AXES = [
  { id: 'x' as const, label: 'X', title: 'Yandan kes' },
  { id: 'y' as const, label: 'Y', title: 'Yukarıdan kes' },
  { id: 'z' as const, label: 'Z', title: 'Önden kes' },
];

export function SectionStrip({ session }: { session: Session }) {
  const section = useStore((s) => s.section)!;
  const length = session.stats.size[section.axis];
  return (
    <div className="strip" role="group" aria-label="Kesit">
      <Segmented label="Kesit ekseni" value={section.axis} options={AXES} onChange={(axis) => setSection({ ...section, axis })} />
      <input
        type="range"
        aria-label="Kesit konumu"
        min={0}
        max={1}
        step={0.001}
        value={section.at}
        style={fill(section.at, 0, 1)}
        onChange={(e) => setSection({ ...section, at: +e.target.value })}
      />
      <output>{lengthText(length * section.at, session.model)}</output>
      <IconButton icon={FlipHorizontal2} label="Diğer tarafı göster" active={section.flip} onClick={() => setSection({ ...section, flip: !section.flip })} />
      <IconButton icon={X} label="Kesiti kapat (Esc)" onClick={() => setSection(null)} />
    </div>
  );
}

// --- Karşılaştırma ---------------------------------------------------------------------

function PaneLabel({ tab, session, side }: { tab: Tab; session: Session; side: 'left' | 'right' }) {
  const s = session.stats;
  const d = dimensions(s.size, session.model);
  return (
    <div className={`pane-label ${side}`}>
      <strong title={tab.path}><span className="ext">{tab.ext}</span> {tab.name.replace(/\.[^.]+$/, '')}</strong>
      <span>
        <b>{short(s.triangles)}</b> üçgen · <b>{num(s.materials)}</b> malzeme · <b>{num(s.textures)}</b> texture
        <br />
        <b>{d.values.join(' × ')}</b> {d.unit}
      </span>
    </div>
  );
}

export function Compare() {
  const tabs = useStore((s) => s.tabs);
  const active = useStore((s) => s.active);
  const compare = useStore((s) => s.compare);
  const a = tabs.find((t) => t.id === active);
  const b = tabs.find((t) => t.id === compare);
  const left = activeSession();
  const right = sessionOf(compare);
  if (!a || !b || !left || !right) return null;
  return (
    <>
      <PaneLabel tab={a} session={left} side="left" />
      <PaneLabel tab={b} session={right} side="right" />
      <i className="pane-split" aria-hidden />
    </>
  );
}

export function CompareStrip() {
  const active = useStore((s) => s.active);
  const other = useStore((s) => s.tabs.find((t) => t.id === s.compare));
  const real = useStore((s) => s.trueScale);
  useStore((s) => s.tick);
  const a = activeSession();
  const b = sessionOf(other?.id ?? null);
  const scalable = !!a?.model.unit && !!b?.model.unit;
  return (
    <div className="strip" role="group" aria-label="Karşılaştırma">
      {b ? (
        <>
          <Segmented
            label="Boy"
            value={real && scalable ? 'real' : 'fit'}
            options={[
              { id: 'fit', label: 'Aynı boyda', title: 'İki model de alanı doldurur' },
              { id: 'real', label: 'Kendi ölçüsünde', title: 'Modeller dosyalarında yazan ölçülerle durur' },
            ]}
            onChange={(v) => setTrueScale(v === 'real')}
          />
          {!scalable && <span>Birimi olmayan model var. Bilgi panelinden birimini seç.</span>}
          <IconButton
            icon={ArrowLeftRight}
            label="Yerlerini değiştir"
            onClick={() => {
              if (!other) return;
              activate(other.id);
              compareWith(active);
            }}
          />
        </>
      ) : (
        <span className="busy">{other?.status === 'error' ? `${other.name} açılamadı` : `${other?.name} yükleniyor…`}</span>
      )}
      <IconButton icon={X} label="Karşılaştırmayı kapat (Esc)" onClick={() => compareWith(null)} />
    </div>
  );
}
