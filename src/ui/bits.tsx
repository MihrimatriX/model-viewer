import { useEffect, useRef, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import type { LucideIcon } from 'lucide-react';
import { tr } from '../i18n.ts';
import { fill } from '../format.ts';
import { isWeb } from '../platform.ts';

export function IconButton(props: { icon: LucideIcon; label: string; active?: boolean; disabled?: boolean; onClick?: () => void; text?: string; className?: string }) {
  const { icon: Icon, label, active, disabled, onClick, text, className = '' } = props;
  return (
    <button
      type="button"
      className={`btn ${text ? '' : 'btn-icon'} ${className}`}
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon size={16} strokeWidth={1.75} aria-hidden />
      {text && <span>{text}</span>}
    </button>
  );
}

export function Segmented<T extends string>(props: { value: T; options: { id: T; label: string; title?: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={props.label}>
      {props.options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={props.value === o.id} title={o.title} onClick={() => props.onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Alttaki çubukta yukarı, üstteki satırlarda aşağı açılır. */
export function Popover({ trigger, children, label, align = 'end', up }: { trigger: (open: boolean, toggle: () => void) => ReactNode; children: ReactNode | ((close: () => void) => ReactNode); label: string; align?: 'start' | 'end' | 'center'; up?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
    };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', esc, true);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', esc, true);
    };
  }, [open]);
  return (
    <div className="popover-anchor" ref={ref}>
      {trigger(open, () => setOpen(!open))}
      {open && (
        <div className={`popover ${align} ${up ? 'up' : ''}`} role="dialog" aria-label={label}>
          {typeof children === 'function' ? children(() => setOpen(false)) : children}
        </div>
      )}
    </div>
  );
}

export function Check({ label, hint, checked, disabled, onChange }: { label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="check" aria-disabled={disabled}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label} {hint && <kbd>{hint}</kbd>}
    </label>
  );
}

export function Slider(props: { label: string; value: number; min: number; max: number; step: number; format?: (v: number) => string; onChange: (v: number) => void }) {
  return (
    <label className="slider">
      <span>{props.label}</span>
      <output>{props.format ? props.format(props.value) : props.value}</output>
      <input type="range" style={fill(props.value, props.min, props.max)} min={props.min} max={props.max} step={props.step} value={props.value} onChange={(e) => props.onChange(+e.target.value)} />
    </label>
  );
}

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="row">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

// --- Sağ tık menüsü ---------------------------------------------------------------

export interface MenuItem {
  label: string;
  run: () => void;
  danger?: boolean;
}
/** Dosyanın diskteki yeriyle ilgili satırlar; tarayıcı bu bilgiyi vermez. */
export const placeItems = (path: string): MenuItem[] =>
  isWeb ? [] : [
    { label: tr('Klasörde göster'), run: () => window.api.reveal(path) },
    { label: tr('Dosya yolunu kopyala'), run: () => window.api.copyText(path) },
  ];

const useMenu = create<{ at: { x: number; y: number } | null; items: MenuItem[] }>(() => ({ at: null, items: [] }));

export function openMenu(e: React.MouseEvent, items: MenuItem[]) {
  e.preventDefault();
  e.stopPropagation();
  useMenu.setState({ at: { x: e.clientX, y: e.clientY }, items });
}

export function ContextMenu() {
  const { at, items } = useMenu();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!at) return;
    const close = () => useMenu.setState({ at: null });
    ref.current?.querySelector('button')?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const all = [...ref.current!.querySelectorAll('button')];
      const i = all.indexOf(document.activeElement as HTMLButtonElement);
      all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length].focus();
    };
    const away = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && close();
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('blur', close);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('keydown', key);
    };
  }, [at]);
  if (!at) return null;
  const style = { left: Math.min(at.x, innerWidth - 236), top: Math.min(at.y, innerHeight - items.length * 32 - 20) };
  return (
    <div className="menu" role="menu" ref={ref} style={style}>
      {items.map((i) => (
        <button
          key={i.label}
          type="button"
          role="menuitem"
          className={i.danger ? 'danger' : ''}
          onClick={() => {
            useMenu.setState({ at: null });
            i.run();
          }}
        >
          {i.label}
        </button>
      ))}
    </div>
  );
}
