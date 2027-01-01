import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { fold, tr } from '../i18n.ts';
import { cleanTag, idOf, tagCounts, tagHue } from '../library.ts';
import { tagFiles, useStore } from '../store.ts';

const hue = (tag: string) => ({ '--hue': tagHue(tag) }) as React.CSSProperties;

export function Tag({ tag, children, ...rest }: { tag: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...rest} className="tag" style={hue(tag)}>
      <i aria-hidden /> {tag}
      {children}
    </button>
  );
}

export const TagDot = ({ tag }: { tag: string }) => <i className="tag-dot" style={hue(tag)} aria-hidden />;

/** Dosyaların etiketleri: bilinenler tek tıkla eklenip çıkarılır, yenisi yazılır. */
export function TagEditor({ files, autoFocus }: { files: FileInfo[]; autoFocus?: boolean }) {
  const tags = useStore((s) => s.tags);
  const [text, setText] = useState('');
  const known = useMemo(() => tagCounts(tags).map(([t]) => t), [tags]);
  const q = cleanTag(text).toLocaleLowerCase('tr');
  const shown = known.filter((t) => fold(t).includes(fold(q)));
  const onAll = (t: string) => files.length > 0 && files.every((f) => tags[idOf(f.path)]?.includes(t));
  const add = () => {
    if (!q) return;
    const same = known.find((t) => t.toLocaleLowerCase('tr') === q) ?? text;
    if (!onAll(cleanTag(same))) tagFiles(files, same);
    setText('');
  };
  return (
    <div className="tag-editor">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input value={text} autoFocus={autoFocus} placeholder={tr('Yeni etiket')} aria-label={tr('Yeni etiket')} maxLength={40} onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="btn btn-icon" aria-label={tr('Etiketi ekle')} title={tr('Etiketi ekle')} disabled={!q}>
          <Plus size={15} aria-hidden />
        </button>
      </form>
      {shown.length > 0 && (
        <div className="tags">
          {shown.map((t) => <Tag key={t} tag={t} aria-pressed={onAll(t)} onClick={() => tagFiles(files, t)} />)}
        </div>
      )}
    </div>
  );
}
