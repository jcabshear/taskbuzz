import { Info as InfoIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { cx } from '../../../ui';

/** Small "what does this number mean" affordance. Click/tap or focus + Enter; Escape closes. */
export function Info({ text, align = 'left' }: { text?: string | null; align?: 'left' | 'right' }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', off); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', esc); };
  }, [open]);
  if (!text) return null;
  return (
    <span ref={ref} className="relative inline-flex align-middle">
      <button type="button" aria-label="How this is calculated" aria-expanded={open} aria-describedby={open ? id : undefined} onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen((o) => !o); }}
        className="inline-flex size-5 items-center justify-center rounded-full text-faint hover:text-ink"><InfoIcon className="size-3.5" aria-hidden /></button>
      {open && <span id={id} role="tooltip" className={cx('absolute top-6 z-40 w-60 animate-rise rounded-md border border-line bg-surface p-2.5 text-xs font-normal leading-relaxed text-ink-soft shadow-md', align === 'right' ? 'right-0' : 'left-0')}>{text}</span>}
    </span>
  );
}

/** Metric tile with an optional definition. */
export function Metric({ label, value, hint, info, align }: { label: string; value: React.ReactNode; hint?: React.ReactNode; info?: string | null; align?: 'left' | 'right' }) {
  return (
    <div className="rounded-lg border border-line bg-surface p-4 shadow-xs">
      <div className="flex items-center gap-1 text-[13px] text-muted"><span>{label}</span><Info text={info} align={align} /></div>
      <div className="tabular mt-1 text-2xl font-semibold tracking-tight">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-muted">{hint}</div>}
    </div>
  );
}
