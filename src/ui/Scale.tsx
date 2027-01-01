// Modelin ölçüsünü değiştirme: birimi düzeltmek ya da bilinen bir uzunluğu yazmak.
import { useRef, useState } from 'react';
import { lengthDigits, parseLength, unitFor, UNITS, type Unit } from '../format.ts';
import { setScale, toast } from '../store.ts';
import type { Session } from '../three/viewer.ts';
import { Segmented } from './bits.tsx';

/** Üstüne gerçek uzunluk yazılabilen ölçü; yazılınca modelin tamamı aynı oranda büyür ya da küçülür. */
export function LengthInput({ session, length, as, label, id }: { session: Session; length: number; as: Unit | null; label: string; id?: string }) {
  const shown = lengthDigits(length, session.model, as);
  const [text, setText] = useState<string | null>(null);
  const cancelled = useRef(false);
  const commit = () => {
    setText(null);
    if (cancelled.current || text === null || text.trim() === shown) return;
    const value = parseLength(text, as ?? 'm');
    if (!value) return toast('Uzunluğu “4,6 m” ya da “460 cm” gibi yaz.', 'error');
    setScale({ unit: value.meters / length, showIn: value.unit });
  };
  return (
    <input
      id={id}
      className="length"
      aria-label={label}
      title="Gerçek uzunluğu yaz: model orantılı büyür ya da küçülür"
      disabled={!(length > 0)}
      value={text ?? shown}
      onFocus={(e) => {
        cancelled.current = false;
        setText(shown);
        e.target.select();
      }}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Escape') cancelled.current = true;
        if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
        e.stopPropagation();
      }}
    />
  );
}

const OPTIONS = (Object.keys(UNITS) as Unit[]).map((id) => ({ id, label: UNITS[id].label, title: `Sayılar aynı kalsın, birimi ${UNITS[id].label} olsun` }));

/** Ölçüler bölümü: üç eksen, birim ve dosyadaki ölçüye dönüş. */
export function Dimensions({ session }: { session: Session }) {
  const { model, stats: { size } } = session;
  const as = unitFor(Math.max(size.x, size.y, size.z), model);
  // Sayılar yerinde durur, yalnızca birimleri değişir: 46 cm yazan model 46 m olur.
  const relabel = (to: Unit) => to !== as && setScale({ unit: as ? (model.unit! * UNITS[to].meters) / UNITS[as].meters : UNITS[to].meters, showIn: to });
  return (
    <>
      <div className="dims">
        {(['x', 'y', 'z'] as const).map((a) => (
          <div key={a} className={`axis-${a}`}>
            <span>{a.toUpperCase()}</span>
            <LengthInput id={`size-${a}`} session={session} length={size[a]} as={as} label={`${a.toUpperCase()} uzunluğu`} />
            <small>{as ? UNITS[as].label : 'birim'}</small>
          </div>
        ))}
      </div>
      <div className="field inline">
        <span>Birim</span>
        <Segmented<Unit | ''> label="Birim" value={as ?? ''} options={OPTIONS} onChange={(v) => v && relabel(v)} />
      </div>
      <ScaleNote session={session} as={as} />
    </>
  );
}

function ScaleNote({ session, as }: { session: Session; as: Unit | null }) {
  const { unit, fileUnit, showIn } = session.model;
  const reset = <button type="button" className="link" onClick={() => setScale(null)}>{fileUnit ? 'Özgün ölçü' : 'Geri al'}</button>;
  if (!unit) return <p className="note">Dosyada birim yazmıyor. Birimini seç ya da bildiğin bir uzunluğu üstüne yaz.</p>;
  if (!fileUnit) return <p className="note">Birimi sen belirledin. GLB de bu ölçüde kaydedilir. {reset}</p>;
  const k = unit / fileUnit;
  if (Math.abs(k - 1) > 1e-6) {
    return (
      <p className="note">
        Dosyadakinin {k.toLocaleString('tr-TR', { maximumSignificantDigits: 4 })} katı. GLB de bu ölçüde kaydedilir.
        <br />
        {reset}
        {as && <button type="button" className="link" onClick={() => setScale({ unit: fileUnit, showIn: as })}>Büyütme, {UNITS[as].label} olarak göster</button>}
      </p>
    );
  }
  if (showIn) return <p className="note">Boyu aynı, {UNITS[showIn].label} olarak gösteriliyor. {reset}</p>;
  return <p className="note">Ölçeklemek için gerçek uzunluğu üstüne yaz ya da birimi değiştir.</p>;
}
