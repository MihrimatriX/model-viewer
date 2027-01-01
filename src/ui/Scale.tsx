// Modelin ölçüsünü değiştirme: birimi düzeltmek ya da bilinen bir uzunluğu yazmak.
import { useRef, useState } from 'react';
import { lengthDigits, parseLength, unitFor, unitLabel, UNITS, type Unit } from '../format.ts';
import { LOCALE, tr } from '../i18n.ts';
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
    if (!value) return toast(tr('Uzunluğu “4,6 m” ya da “460 cm” gibi yaz.'), 'error');
    setScale({ unit: value.meters / length, showIn: value.unit });
  };
  return (
    <input
      id={id}
      className="length"
      aria-label={label}
      title={tr('Gerçek uzunluğu yaz: model orantılı büyür ya da küçülür')}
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

const OPTIONS = (Object.keys(UNITS) as Unit[]).map((id) => ({ id, label: UNITS[id].label, title: tr('Sayılar aynı kalsın, birimi {birim} olsun', { birim: UNITS[id].label }) }));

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
            <LengthInput id={`size-${a}`} session={session} length={size[a]} as={as} label={tr('{ad} uzunluğu', { ad: a.toUpperCase() })} />
            <small>{unitLabel(as)}</small>
          </div>
        ))}
      </div>
      <div className="field inline">
        <span>{tr('Birim')}</span>
        <Segmented<Unit | ''> label={tr('Birim')} value={as ?? ''} options={OPTIONS} onChange={(v) => v && relabel(v)} />
      </div>
      <ScaleNote session={session} as={as} />
    </>
  );
}

function ScaleNote({ session, as }: { session: Session; as: Unit | null }) {
  const { unit, fileUnit, showIn } = session.model;
  const reset = <button type="button" className="link" onClick={() => setScale(null)}>{fileUnit ? tr('Özgün ölçü') : tr('Geri al')}</button>;
  if (!unit) return <p className="note">{tr('Dosyada birim yazmıyor. Birimini seç ya da bildiğin bir uzunluğu üstüne yaz.')}</p>;
  if (!fileUnit) return <p className="note">{tr('Birimi sen belirledin. GLB de bu ölçüde kaydedilir.')} {reset}</p>;
  const k = unit / fileUnit;
  if (Math.abs(k - 1) > 1e-6) {
    return (
      <p className="note">
        {tr('Dosyadakinin {k} katı. GLB de bu ölçüde kaydedilir.', { k: k.toLocaleString(LOCALE, { maximumSignificantDigits: 4 }) })}
        <br />
        {reset}
        {as && <button type="button" className="link" onClick={() => setScale({ unit: fileUnit, showIn: as })}>{tr('Büyütme, {birim} olarak göster', { birim: UNITS[as].label })}</button>}
      </p>
    );
  }
  if (showIn) return <p className="note">{tr('Boyu aynı, {birim} olarak gösteriliyor.', { birim: UNITS[showIn].label })} {reset}</p>;
  return <p className="note">{tr('Ölçeklemek için gerçek uzunluğu üstüne yaz ya da birimi değiştir.')}</p>;
}
