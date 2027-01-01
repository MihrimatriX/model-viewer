import { useEffect, useRef, useState } from 'react';
import { exportModel, type ExportOptions, type ExportPhase, type ExportResult } from '../three/export.ts';
import { bytes, dimensions, leaf, lengthText, num, short } from '../format.ts';
import { isWeb } from '../platform.ts';
import { activeSession, openSaved, toast, useStore, viewer } from '../store.ts';
import { Segmented } from './bits.tsx';

type Choice = Omit<ExportOptions, 'name' | 'unit'>;
/** Son seçimler uygulama açık kaldıkça hatırlanır. */
let last: Choice = { small: false, textureSize: 0, keep: 1 };

type Step = { at: 'choose' } | { at: 'run'; label: string; progress: number | null } | { at: 'done'; result: ExportResult } | { at: 'saved'; path: string; size: number };

const PHASES: Record<ExportPhase, string> = {
  collect: 'Parçalar toplanıyor',
  geometry: 'Köşeler yazılıyor',
  simplify: 'Üçgenler azaltılıyor',
  pictures: 'Görseller hazırlanıyor',
  pack: 'Dosya paketleniyor',
};
const UNITS = [{ id: '0.001', label: 'mm' }, { id: '0.01', label: 'cm' }, { id: '1', label: 'metre' }];
/** Birim taşımayan dosyada, modeli eşya ile bina arası bir boyda tutan birim önerilir. */
const guessUnit = (longest: number) => (longest < 60 ? 1 : longest < 1000 ? 0.01 : 0.001);
const close = () => useStore.setState({ exporting: false });
const stem = (name: string) => name.replace(/\.[^.]+$/, '');

/** Ekrandaki modeli tek dosyalık GLB'ye çevirir; önce sonucu gösterir, sonra nereye kaydedileceğini sorar. */
export function ExportDialog() {
  const ref = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState<Step>({ at: 'choose' });
  const [choice, setChoice] = useState(last);
  const [unit, setUnit] = useState(() => {
    const s = activeSession();
    return s ? (s.model.unit ?? guessUnit(Math.max(...s.stats.size.toArray()))) : 1;
  });
  const job = useRef<AbortController | null>(null);
  // Pencere açıldığı andaki modele bağlı kalır; arkada sekme değişse de sonuç onundur.
  const [session] = useState(activeSession);
  const [tab] = useState(() => useStore.getState().tabs.find((t) => t.id === useStore.getState().active));

  useEffect(() => {
    if (!session || !tab) return close();
    ref.current?.showModal();
    return () => job.current?.abort(new Error('iptal'));
  }, []);
  // Her adımda Enter bir sonrakine geçirir.
  useEffect(() => ref.current?.querySelector<HTMLElement>('.primary')?.focus(), [step.at]);
  if (!session || !tab) return null;

  const { stats, model } = session;
  const files = new Map([...model.textures.info.values()].filter((i) => i.path).map((i) => [i.path, i.bytes]));
  const before = tab.size + [...files.values()].reduce((n, b) => n + b, 0);
  const size = dimensions(stats.size, model);
  const pick = (patch: Partial<Choice>) => setChoice((c) => (last = { ...c, ...patch }));

  const run = async () => {
    const control = (job.current = new AbortController());
    setStep({ at: 'run', label: PHASES.collect, progress: null });
    try {
      const result = await exportModel(
        session, viewer!.renderer, { ...choice, unit, name: stem(tab.name) },
        (phase, done, total) => {
          const counting = total > 0 && (phase === 'pictures' || phase === 'geometry');
          if (!control.signal.aborted) setStep({ at: 'run', label: PHASES[phase] + (phase === 'pictures' && total ? ` (${done} / ${total})` : ''), progress: counting && phase === 'pictures' ? done / total : null });
        },
        control.signal,
      );
      setStep({ at: 'done', result });
    } catch (e) {
      if (control.signal.aborted) return;
      console.error(e);
      toast(/allocation|out of memory|Invalid array length/i.test(String(e)) ? 'Model dışa aktarılırken bellek yetmedi. Texture boyutunu ya da üçgen sayısını düşür.' : 'Model dışa aktarılamadı.', 'error');
      setStep({ at: 'choose' });
    }
  };
  const save = async (result: ExportResult) => {
    try {
      const path = await window.api.saveModel(result.bytes, tab.path, `${stem(tab.name)}.glb`);
      if (path) setStep({ at: 'saved', path, size: result.bytes.byteLength });
    } catch {
      toast('Dosya yazılamadı. Disk dolu ya da klasör korumalı olabilir.', 'error');
    }
  };
  const back = () => {
    job.current?.abort(new Error('iptal'));
    setStep({ at: 'choose' });
  };

  return (
    <dialog ref={ref} className="sheet" aria-labelledby="export-title" onClose={close}>
      <h2 id="export-title">{step.at === 'saved' ? 'Kaydedildi' : 'GLB olarak dışa aktar'}</h2>
      {step.at === 'choose' && (
        <>
          <p>{tab.name}: {bytes(before)}{files.size > 0 && ` (${files.size} texture dosyasıyla)`}, {num(stats.triangles)} üçgen. Ekranda görünen parçalar, malzemeler ve animasyonlar tek dosyada toplanır.{model.unit !== model.fileUnit && ` Boyu ${size.values.join(' × ')} ${size.unit} olur.`}</p>
          <div className="cards" role="radiogroup" aria-label="Dosya türü">
            <button type="button" role="radio" aria-checked={!choice.small} onClick={() => pick({ small: false })}>
              <strong>Her yerde açılsın</strong>
              <span>Standart glTF. Blender, Unreal ve web dahil glTF okuyan her programda açılır.</span>
            </button>
            <button type="button" role="radio" aria-checked={choice.small} onClick={() => pick({ small: true })}>
              <strong>En küçük dosya</strong>
              <span>Sıkıştırılmış köşeler ve WebP. Web ve bu uygulama için; bazı programlar açamaz.</span>
            </button>
          </div>
          {stats.textures > 0 && (
            <div className="option">
              <span>Texture boyutu{stats.maxTexture > 0 && <small>en büyüğü {stats.maxTexture} px</small>}</span>
              <Segmented label="Texture boyutu" value={String(choice.textureSize)} options={[{ id: '0', label: 'Özgün' }, { id: '2048', label: '2048' }, { id: '1024', label: '1024' }, { id: '512', label: '512' }]} onChange={(v) => pick({ textureSize: +v })} />
            </div>
          )}
          {stats.triangles > 0 && (
            <div className="option">
              <span>Üçgen sayısı<small>yaklaşık {short(stats.triangles * choice.keep)}</small></span>
              <Segmented label="Üçgen sayısı" value={String(choice.keep)} options={[{ id: '1', label: 'Tümü' }, { id: '0.5', label: '%50' }, { id: '0.25', label: '%25' }, { id: '0.1', label: '%10' }]} onChange={(v) => pick({ keep: +v })} />
            </div>
          )}
          {model.unit === null && (
            <div className="option">
              <span>1 birim<small>dosyada yazmıyor; en uzun kenar {lengthText(Math.max(...stats.size.toArray()), { unit })} olur</small></span>
              <Segmented label="Ölçü birimi" value={String(unit)} options={UNITS} onChange={(v) => setUnit(+v)} />
            </div>
          )}
          <footer>
            <button type="button" className="btn solid" onClick={close}>Vazgeç</button>
            <button type="button" className="btn primary" onClick={() => void run()}>Oluştur</button>
          </footer>
        </>
      )}
      {step.at === 'run' && (
        <>
          <p aria-live="polite">{step.label}…</p>
          <div className={`bar ${step.progress === null ? 'endless' : ''}`} role="progressbar" aria-label="Dışa aktarma"><i style={step.progress === null ? undefined : { width: `${step.progress * 100}%` }} /></div>
          <footer><button type="button" className="btn solid" onClick={back}>İptal</button></footer>
        </>
      )}
      {step.at === 'done' && (
        <>
          <div className="shrink">
            <span>{bytes(before)}</span>
            <span aria-hidden>→</span>
            <strong>{bytes(step.result.bytes.byteLength)}</strong>
            <em>{change(before, step.result.bytes.byteLength)}</em>
          </div>
          <p>{num(step.result.triangles)} üçgen{step.result.pictures > 0 && `, ${step.result.pictures} görsel`}</p>
          {step.result.notes.length > 0 && <ul>{step.result.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
          <footer>
            <button type="button" className="btn solid" onClick={back}>Ayarları değiştir</button>
            <button type="button" className="btn primary" onClick={() => void save(step.result)}>Kaydet…</button>
          </footer>
        </>
      )}
      {step.at === 'saved' && (
        <>
          <p>{isWeb ? leaf(step.path) : step.path} ({bytes(step.size)})</p>
          <footer>
            {!isWeb && <button type="button" className="btn solid" onClick={() => window.api.reveal(step.path)}>Klasörde göster</button>}
            <button type="button" className="btn solid" onClick={() => (close(), void openSaved(step.path))}>Aç</button>
            <button type="button" className="btn primary" onClick={close}>Tamam</button>
          </footer>
        </>
      )}
    </dialog>
  );
}

function change(before: number, after: number): string {
  const k = 1 - after / before;
  if (!before || Math.abs(k) < 0.01) return 'aynı boyda';
  return k > 0 ? `%${Math.round(k * 100)} daha küçük` : `%${Math.round(-k * 100)} daha büyük`;
}
