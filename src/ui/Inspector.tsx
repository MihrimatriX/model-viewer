import { useEffect, useMemo, useRef, useState } from 'react';
import type * as THREE from 'three';
import { ArrowUpDown, ChevronRight, CircleAlert, Copy, Eye, EyeOff, FolderOpen, ImagePlus, Info, Plus, Search, Star, X } from 'lucide-react';
import { activeSession, formatsOf, selectObject, setTexture, setUp, switchFormat, tagFiles, toggleFavorite, touch, useStore, viewer, type PanelTab, type Tab } from '../store.ts';
import { idOf } from '../library.ts';
import { bytes, num } from '../format.ts';
import { fold, tr } from '../i18n.ts';
import { isWeb } from '../platform.ts';
import { formatOf } from '../three/load.ts';
import { texturePreview } from '../three/textures.ts';
import { alphaMode, clearSlot, isDirectX, isHelper, isMesh, meshesOf, setAlphaMode, SLOTS, type AlphaMode, type MaterialEntry, type StdMaterial } from '../three/materials.ts';
import { trianglesOf, uvNames } from '../three/stats.ts';
import { flipUp, type Up } from '../three/orient.ts';
import type { Session } from '../three/viewer.ts';
import { IconButton, Popover, Row, Segmented } from './bits.tsx';
import { Dimensions } from './Scale.tsx';
import { Tag, TagEditor } from './Tags.tsx';

const TABS: { id: PanelTab; label: string }[] = [
  { id: 'info', label: tr('Bilgi') },
  { id: 'scene', label: tr('Sahne') },
  { id: 'materials', label: tr('Malzeme') },
];

export function Inspector() {
  const tab = useStore((s) => s.panelTab);
  useStore((s) => s.tick);
  useStore((s) => s.active);
  const session = activeSession();
  return (
    <aside className="inspector" aria-label={tr('Model ayrıntıları')}>
      <div className="panel-tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => useStore.setState({ panelTab: t.id })}>
            {t.label}
          </button>
        ))}
      </div>
      {session && tab === 'info' && <InfoPanel session={session} />}
      {session && tab === 'scene' && <ScenePanel session={session} key={session.scene.uuid} />}
      {session && tab === 'materials' && <MaterialsPanel session={session} key={session.scene.uuid} />}
    </aside>
  );
}

function InfoPanel({ session }: { session: Session }) {
  const file = useStore((s) => s.tabs.find((t) => t.id === s.active))!;
  const recent = useStore((s) => s.recents.find((r) => r.path === file.path));
  const favorite = useStore((s) => s.favorites.some((f) => f.path === file.path));
  const selected = useStore((s) => s.selected);
  const s = session.stats;
  const selTris = selected ? meshesOf(selected).reduce((n, m) => n + trianglesOf(m), 0) : 0;

  return (
    <div className="panel-scroll">
      <section className="file-head">
        <h2 title={file.path}>{file.name}</h2>
        <p>{formatOf(file.ext)?.name} · {bytes(file.size)}</p>
        <div className="actions">
          <IconButton icon={Star} label={favorite ? tr('Favorilerden çıkar') : tr('Favorilere ekle')} active={favorite} className="fav" onClick={() => toggleFavorite(recent ?? { ...file, mtime: 0 })} />
          {!isWeb && <IconButton icon={FolderOpen} label={tr('Klasörde göster')} onClick={() => window.api.reveal(file.path)} />}
          {!isWeb && <IconButton icon={Copy} label={tr('Dosya yolunu kopyala')} onClick={() => window.api.copyText(file.path)} />}
        </div>
        <FileLabels tab={file} />
      </section>

      {selected && (
        <section className="selection">
          <h3>
            {tr('Seçili parça')}
            <button type="button" className="link" onClick={() => selectObject(null)}>{tr('Bırak')}</button>
          </h3>
          <dl>
            <Row label={tr('Ad')}>{selected.name || tr('Adsız')}</Row>
            <Row label={tr('Üçgen')}>{num(selTris)}</Row>
            {isMesh(selected) && <Row label={tr('Vertex')}>{num(selected.geometry.attributes.position?.count ?? 0)}</Row>}
            {isMesh(selected) && <Row label={tr('UV kanalı')}>{uvNames(selected.geometry).length || tr('Yok')}</Row>}
          </dl>
        </section>
      )}

      <section>
        <h3>{tr('Geometri')}</h3>
        <dl>
          {s.triangles > 0 && <Row label={tr('Üçgen')}>{num(s.triangles)}</Row>}
          {s.vertices > 0 && <Row label={tr('Vertex')}>{num(s.vertices)}</Row>}
          {s.points > 0 && <Row label={tr('Nokta')}>{num(s.points)}</Row>}
          {s.lines > 0 && <Row label={tr('Çizgi')}>{num(s.lines)}</Row>}
          <Row label={tr('Mesh')}>{num(s.meshes)}</Row>
          <Row label={tr('Nesne')}>{num(s.nodes)}</Row>
          <Row label={tr('Çizim çağrısı')}>{num(s.drawCalls)}</Row>
          <Row label={tr('UV kanalı')}>{s.uvChannels || tr('Yok')}</Row>
          <Row label={tr('Vertex rengi')}>{s.vertexColors ? tr('Var') : tr('Yok')}</Row>
        </dl>
      </section>

      <section>
        <h3>{tr('Ölçüler')}</h3>
        <Dimensions session={session} />
        <UpAxis session={session} />
      </section>

      <section>
        <h3>{tr('Malzeme ve texture')}</h3>
        <dl>
          <Row label={tr('Malzeme')}>{num(s.materials)}</Row>
          <Row label={tr('Texture')}>{num(s.textures)}</Row>
          {s.textures > 0 && <Row label={tr('En büyük texture')}>{num(s.maxTexture)} px</Row>}
          {s.textures > 0 && <Row label={tr('Ekran kartı belleği')}>≈ {bytes(s.textureBytes)}</Row>}
        </dl>
      </section>

      {(s.clips > 0 || s.bones > 0 || s.morphs > 0) && (
        <section>
          <h3>{tr('Animasyon')}</h3>
          <dl>
            {s.clips > 0 && <Row label={tr('Animasyon')}>{num(s.clips)}</Row>}
            {s.bones > 0 && <Row label={tr('Kemik')}>{num(s.bones)}</Row>}
            {s.skinned > 0 && <Row label={tr('Kemiğe bağlı mesh')}>{num(s.skinned)}</Row>}
            {s.morphs > 0 && <Row label={tr('Blend shape')}>{num(s.morphs)}</Row>}
          </dl>
        </section>
      )}

      {session.checks.length > 0 && (
        <section>
          <h3>{tr('Notlar')}</h3>
          <ul className="checks">
            {session.checks.map((c) => (
              <li key={c.title} className={c.level}>
                {c.level === 'warn' ? <CircleAlert size={15} aria-label={tr('Uyarı')} /> : <Info size={15} aria-label={tr('Bilgi')} />}
                {c.detail?.length ? (
                  <details>
                    <summary>{c.title}</summary>
                    <ul>{c.detail.map((x) => <li key={x}>{x}</li>)}</ul>
                  </details>
                ) : (
                  <span>{c.title}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {(session.model.meta.length > 0 || s.lights > 0 || s.cameras > 0) && (
        <section>
          <h3>{tr('Dosya')}</h3>
          <dl>
            {session.model.meta.map(([k, v]) => <Row key={k} label={k}>{v}</Row>)}
            {s.lights > 0 && <Row label={tr('Işık')}>{tr('{n} (kapalı)', { n: s.lights })}</Row>}
            {s.cameras > 0 && <Row label={tr('Kamera')}>{s.cameras}</Row>}
          </dl>
        </section>
      )}
    </div>
  );
}

/** Modelin arşivdeki diğer biçimleri ve etiketleri. */
function FileLabels({ tab }: { tab: Tab }) {
  useStore((s) => s.scans);
  const tags = useStore((s) => s.tags[idOf(tab.path)]);
  const formats = formatsOf(tab);
  // Etiket modele aittir: bütün biçimlerine birlikte yazılır.
  const files = formats.length ? formats : [{ path: tab.path, name: tab.name, ext: tab.ext, size: tab.size, mtime: 0 }];
  return (
    <>
      {formats.length > 1 && (
        <div className="formats" lang="en" role="radiogroup" aria-label={tr('Biçim')}>
          {formats.map((f) => (
            <button key={f.path} type="button" role="radio" aria-checked={idOf(f.path) === idOf(tab.path)} title={`${f.name} · ${bytes(f.size)}`} onClick={() => switchFormat(f.path)}>
              {f.ext}
            </button>
          ))}
        </div>
      )}
      <div className="tags">
        {tags?.map((t) => (
          <Tag key={t} tag={t} title={tr('Etiketi kaldır')} onClick={() => tagFiles(files, t)}>
            <X size={11} aria-hidden />
          </Tag>
        ))}
        <Popover
          label={tr('Etiketler')}
          align="start"
          trigger={(open, toggle) => (
            <button type="button" className="btn mini" aria-pressed={open} onClick={toggle}>
              <Plus size={12} aria-hidden /> {tr('Etiket')}
            </button>
          )}
        >
          <TagEditor files={files} autoFocus />
        </Popover>
      </div>
    </>
  );
}

const UP_AXES = [{ id: 'x' as const, label: 'X' }, { id: 'y' as const, label: 'Y' }, { id: 'z' as const, label: 'Z' }];

/** Modelin hangi ekseninin yukarı baktığı; elle yapılan seçim dosya için hatırlanır. */
function UpAxis({ session }: { session: Session }) {
  const { up, upOrigin } = session.model;
  return (
    <>
      <div className="field inline">
        <span>{tr('Yukarı eksen')}</span>
        <span className="group">
          <Segmented label={tr('Yukarı eksen')} value={up[1] as 'x' | 'y' | 'z'} options={UP_AXES} onChange={(v) => setUp(`+${v}` as Up)} />
          <IconButton icon={ArrowUpDown} label={tr('Baş aşağı çevir')} onClick={() => setUp(flipUp(up))} />
        </span>
      </div>
      {upOrigin !== 'file' && (
        <p className="note">
          {upOrigin === 'auto' ? tr('Dosyada yanlış duruyordu, doğrultuldu. Yanlışsa buradan değiştir.') : tr('Bu dosya için senin seçtiğin yön hatırlanıyor.')}
          {upOrigin === 'manual' && <button type="button" className="link" onClick={() => setUp(null)}>{tr('Otomatiğe dön')}</button>}
        </p>
      )}
    </>
  );
}

// --- Sahne ağacı -------------------------------------------------------------------

const ROW = 26;

function ScenePanel({ session }: { session: Session }) {
  const selected = useStore((s) => s.selected);
  const tick = useStore((s) => s.tick);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Set<string>>(() => initiallyOpen(session.model.content));
  const box = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState(0);
  const [height, setHeight] = useState(600);

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setHeight(e.contentRect.height));
    ro.observe(box.current!);
    return () => ro.disconnect();
  }, []);

  // Modelde seçilen parçanın dalları açılır.
  useEffect(() => {
    if (!selected) return;
    setOpen((prev) => {
      const next = new Set(prev);
      for (let o = selected.parent; o && o !== session.model.root; o = o.parent) next.add(o.uuid);
      return next;
    });
  }, [selected]);

  const rows = useMemo(() => {
    const out: { o: THREE.Object3D; depth: number; kids: boolean }[] = [];
    const q = fold(query.trim());
    const walk = (o: THREE.Object3D, depth: number) => {
      if (isHelper(o)) return;
      const kids = o.children.some((c) => !isHelper(c));
      if (q) {
        if (fold(o.name || '').includes(q)) out.push({ o, depth: 0, kids: false });
        o.children.forEach((c) => walk(c, depth));
        return;
      }
      out.push({ o, depth, kids });
      if (kids && open.has(o.uuid)) o.children.forEach((c) => walk(c, depth + 1));
    };
    walk(session.model.content, 0);
    return out;
  }, [session, open, query, tick]);

  useEffect(() => {
    const i = rows.findIndex((r) => r.o === selected);
    const el = box.current!;
    if (i >= 0 && (i * ROW < el.scrollTop || (i + 1) * ROW > el.scrollTop + el.clientHeight)) el.scrollTop = i * ROW - el.clientHeight / 2;
  }, [selected, rows.length]);

  const from = Math.max(0, Math.floor(scroll / ROW) - 8);
  const visible = rows.slice(from, from + Math.ceil(height / ROW) + 16);

  return (
    <div className="scene-panel">
      <label className="search">
        <Search size={14} aria-hidden />
        <input type="search" placeholder={tr('Nesne ara')} value={query} onChange={(e) => setQuery(e.target.value)} aria-label={tr('Nesne ara')} />
      </label>
      {(selected || session.isolated) && (
        <div className="scene-actions">
          <button
            type="button"
            className="btn solid"
            onClick={() => {
              session.isolate(session.isolated ? null : selected);
              viewer?.invalidateScene();
              touch();
            }}
          >
            {session.isolated ? tr('Tümünü göster') : tr('Yalnızca seçileni göster')}
          </button>
        </div>
      )}
      <div className="tree" role="tree" ref={box} onScroll={(e) => setScroll(e.currentTarget.scrollTop)}>
        <div style={{ height: rows.length * ROW, position: 'relative' }}>
          {visible.map(({ o, depth, kids }, i) => (
            <div
              key={o.uuid}
              role="treeitem"
              aria-selected={o === selected}
              aria-expanded={kids ? open.has(o.uuid) : undefined}
              className={`tree-row ${o.visible ? '' : 'off'}`}
              style={{ top: (from + i) * ROW, paddingLeft: 8 + Math.min(depth, 12) * 11 }}
              title={o.name || undefined}
              onClick={() => selectObject(o === selected ? null : o)}
              onDoubleClick={() => {
                selectObject(o);
                viewer?.fit();
              }}
            >
              {kids ? (
                <button
                  type="button"
                  className={`twist ${open.has(o.uuid) ? 'open' : ''}`}
                  aria-label={tr('Aç / kapat')}
                  onClick={(e) => {
                    e.stopPropagation();
                    const next = new Set(open);
                    if (!next.delete(o.uuid)) next.add(o.uuid);
                    setOpen(next);
                  }}
                >
                  <ChevronRight size={13} aria-hidden />
                </button>
              ) : (
                <i className="twist" />
              )}
              <span className={`kind ${kindOf(o)}`} />
              <span className="tree-name">{o.name || tr('Adsız')}</span>
              {isMesh(o) && <small>{num(trianglesOf(o))}</small>}
              <button
                type="button"
                className="eye"
                aria-label={o.visible ? tr('Gizle') : tr('Göster')}
                onClick={(e) => {
                  e.stopPropagation();
                  o.visible = !o.visible;
                  session.edited = true;
                  viewer?.invalidateScene();
                  touch();
                }}
              >
                {o.visible ? <Eye size={14} aria-hidden /> : <EyeOff size={14} aria-hidden />}
              </button>
            </div>
          ))}
        </div>
      </div>
      <div className="legend">
        <span><i className="kind mesh" /> {tr('Mesh')}</span>
        <span><i className="kind bone" /> {tr('Kemik')}</span>
        <span><i className="kind group" /> {tr('Grup')}</span>
      </div>
    </div>
  );
}

function kindOf(o: THREE.Object3D): string {
  const x = o as THREE.Object3D & { isBone?: boolean; isPoints?: boolean; isLine?: boolean };
  if (isMesh(o) || x.isPoints || x.isLine) return 'mesh';
  return x.isBone ? 'bone' : 'group';
}

/** İlk açılışta ağacı makul bir satır sayısına kadar açar. */
function initiallyOpen(root: THREE.Object3D) {
  const open = new Set<string>([root.uuid]);
  let level = root.children;
  let rows = 1 + level.length;
  while (level.length) {
    const next = level.flatMap((o) => o.children);
    if (rows + next.length > 60) break;
    rows += next.length;
    level.forEach((o) => open.add(o.uuid));
    level = next;
  }
  return open;
}

// --- Malzemeler --------------------------------------------------------------------

const ORIGIN = { embedded: tr('dosyaya gömülü'), file: tr('dosya yolundan'), found: tr('klasörde bulundu'), auto: tr('adından eşleşti'), manual: tr('elle atandı') };
const previews = new WeakMap<THREE.Texture, string | null>();

function preview(t: THREE.Texture) {
  if (!viewer) return null;
  if (!previews.get(t)) previews.set(t, texturePreview(viewer.renderer, t, 96));
  return previews.get(t) ?? null;
}

function MaterialsPanel({ session }: { session: Session }) {
  const current = useStore((s) => s.uvMaterial);
  const { materials } = session.model;
  const [open, setOpen] = useState<string | null>(current ?? materials[0]?.id ?? null);
  useEffect(() => {
    if (!current) return;
    setOpen(current);
    document.getElementById(`mat-${current}`)?.scrollIntoView({ block: 'nearest' });
  }, [current]);
  if (!materials.length) return <p className="empty">{tr('Bu dosyada malzeme yok.')}</p>;
  return (
    <div className="panel-scroll materials">
      {materials.map((m) => (
        <Material
          key={m.id}
          entry={m}
          session={session}
          open={open === m.id}
          toggle={() => {
            setOpen(open === m.id ? null : m.id);
            useStore.setState({ uvMaterial: m.id });
          }}
        />
      ))}
      <p className="hint">{tr('Görsel dosyalarını modelin üstüne bırakırsan adlarına göre doğru kanala yerleşir.')}</p>
    </div>
  );
}

function Material({ entry, session, open, toggle }: { entry: MaterialEntry; session: Session; open: boolean; toggle: () => void }) {
  const m = entry.material as StdMaterial;
  const editable = m.isMeshStandardMaterial;
  const thumb = m.map ? preview(m.map) : null;
  const color = m.color ? `#${m.color.getHexString()}` : '#888888';
  const changed = () => {
    session.edited = true;
    session.refreshReport();
    viewer?.refresh();
    touch();
  };
  const pick = async (slot: (typeof SLOTS)[number]['slot']) => {
    const s = useStore.getState();
    const f = await window.api.pickImage(s.tabs.find((x) => x.id === s.active)?.path);
    if (f) await setTexture(entry, slot, f);
  };
  return (
    <section className={`material ${open ? 'open' : ''}`} id={`mat-${entry.id}`}>
      <button type="button" className="material-head" aria-expanded={open} onClick={toggle}>
        <span className="swatch" style={thumb ? { backgroundImage: `url(${thumb})` } : { background: color }} />
        <span className="material-name">{entry.name}</span>
        <small>{tr('{n} mesh', { n: entry.meshes.length })}</small>
        <ChevronRight size={14} aria-hidden />
      </button>
      {open && (
        <div className="material-body">
          {SLOTS.filter(({ slot }) => m[slot]).map(({ slot, label }) => {
            const t = m[slot]!;
            const info = session.model.textures.info.get(t);
            const img = t.image as { width?: number; height?: number } | null;
            const src = preview(t);
            return (
              <div key={slot} className="slot">
                <button
                  type="button"
                  className="slot-main"
                  title={info?.path ?? tr('UV açılımında göster')}
                  onClick={() => useStore.setState({ uvOpen: true, uvMaterial: entry.id, uvTexture: slot })}
                >
                  <span className="slot-thumb" style={src ? { backgroundImage: `url(${src})` } : undefined} />
                  <span className="slot-text">
                    <b>{label}</b>
                    <span>{info?.name || t.name || tr('Gömülü texture')}</span>
                    <small>{[img?.width && `${img.width}×${img.height}`, info?.format, ORIGIN[info?.origin ?? 'embedded']].filter(Boolean).join(' · ')}</small>
                  </span>
                </button>
                {slot === 'normalMap' && (
                  <button
                    type="button"
                    className="btn mini"
                    title={tr('Yeşil kanalı çevir (OpenGL / DirectX)')}
                    onClick={() => {
                      m.normalScale.y *= -1;
                      changed();
                    }}
                  >
                    {isDirectX(m) ? 'DX' : 'GL'}
                  </button>
                )}
                <IconButton
                  icon={X}
                  label={tr('{ad} texture’ını kaldır', { ad: label })}
                  onClick={() => {
                    clearSlot(m, slot);
                    changed();
                  }}
                />
              </div>
            );
          })}
          {editable && (
            <div className="add-slots">
              {SLOTS.filter(({ slot }) => !m[slot]).map(({ slot, label }) => (
                <button key={slot} type="button" title={tr('{ad} texture’ı seç', { ad: label })} onClick={() => pick(slot)}>
                  <ImagePlus size={13} aria-hidden /> {label}
                </button>
              ))}
            </div>
          )}
          <div className="field inline">
            <span>{tr('Saydamlık')}</span>
            <Segmented<AlphaMode>
              label={tr('Saydamlık')}
              value={alphaMode(m)}
              options={[
                { id: 'opaque', label: tr('Kapalı') },
                { id: 'cutout', label: tr('Kesme'), title: tr('Yaprak, saç, tel örgü gibi keskin kenarlar') },
                { id: 'blend', label: tr('Karışım'), title: tr('Cam gibi yarı saydam yüzeyler') },
              ]}
              onChange={(v) => {
                setAlphaMode(m, v);
                changed();
              }}
            />
          </div>
        </div>
      )}
    </section>
  );
}
