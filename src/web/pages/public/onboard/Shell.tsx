import { Loader2, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { readableOn } from '../../../../shared/constants';
import { BeeMark, cx } from '../../../ui';

export interface Brand { name: string; accent_color: string; logo_url: string | null; contact_phone?: string | null; contact_email?: string | null }

/** Chrome for contractor-facing pages: the organisation is the host, TaskBuzz is the quiet utility underneath. */
export function PublicShell({ org, children, footer }: { org?: Brand | null; children: ReactNode; footer?: ReactNode }) {
  const accent = org?.accent_color ?? '#F5B82E';
  return (
    <div className="flex min-h-dvh flex-col bg-canvas" style={{ ['--accent' as string]: accent, ['--on-accent' as string]: readableOn(accent) }}>
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex h-14 w-full max-w-lg items-center gap-2.5 px-4">
          {org ? <>
            {org.logo_url ? <img src={org.logo_url} alt="" className="h-8 max-w-28 rounded object-contain" /> : <span className="flex size-8 shrink-0 items-center justify-center rounded-md text-sm font-semibold" style={{ background: accent, color: readableOn(accent) }} aria-hidden>{org.name[0]?.toUpperCase()}</span>}
            <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{org.name}</span>
          </> : <span className="flex items-center gap-2 text-[15px] font-semibold"><BeeMark size={26} />TaskBuzz</span>}
        </div>
      </header>
      <main className="mx-auto w-full max-w-lg flex-1 px-4 pb-10 pt-6">{children}</main>
      {footer}
      <footer className="mx-auto flex w-full max-w-lg flex-wrap items-center justify-between gap-2 px-4 pb-6 text-xs text-muted">
        <a href="/" className="inline-flex items-center gap-1.5 text-muted no-underline"><BeeMark size={16} />Powered by TaskBuzz</a>
        <span className="flex gap-3"><a href="/privacy" target="_blank" rel="noreferrer" className="text-muted">Privacy</a><a href="/terms" target="_blank" rel="noreferrer" className="text-muted">Terms</a><a href="/sms-terms" target="_blank" rel="noreferrer" className="text-muted">SMS terms</a></span>
      </footer>
    </div>
  );
}

/** Primary action in the organisation's accent colour, with guaranteed readable text. 48px tall for thumbs. */
export function AccentButton({ loading, icon: Icon, children, className, disabled, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { loading?: boolean; icon?: LucideIcon }) {
  return (
    <button type="button" {...p} disabled={disabled || loading} aria-busy={loading || undefined}
      className={cx('inline-flex h-12 w-full items-center justify-center gap-2 rounded-lg px-5 text-[15px] font-semibold shadow-xs transition-[filter,transform] hover:brightness-95 active:scale-[0.98] disabled:opacity-50', className)}
      style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}>
      {loading ? <Loader2 className="size-5 animate-spin" aria-hidden /> : Icon ? <Icon className="size-5" aria-hidden /> : null}{children}
    </button>
  );
}

export function PlainButton({ children, className, ...p }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...p} className={cx('inline-flex h-12 items-center justify-center gap-2 rounded-lg border border-line bg-surface px-4 text-[15px] font-medium text-ink shadow-xs transition-colors hover:bg-canvas active:bg-line-soft disabled:opacity-50', className)}>{children}</button>;
}

export function LinkProblem({ title = 'This link isn’t active', children }: { title?: string; children?: ReactNode }) {
  return (
    <PublicShell>
      <div className="flex flex-col items-center py-16 text-center">
        <span className="hex mb-5 flex size-16 items-center justify-center bg-honey-100"><BeeMark size={34} /></span>
        <h1 className="text-xl">{title}</h1>
        <p className="mt-2 max-w-xs text-muted">{children ?? 'It may have expired or been turned off. Ask the business that sent it for a new link.'}</p>
      </div>
    </PublicShell>
  );
}

export function PublicSkeleton() {
  return <PublicShell><div className="space-y-4" role="status" aria-label="Loading"><div className="skeleton h-7 w-2/3" /><div className="skeleton h-4 w-full" /><div className="skeleton h-12 w-full" /><div className="skeleton h-12 w-full" /><div className="skeleton h-12 w-full" /></div></PublicShell>;
}

/** Large tap-friendly option cards used instead of small radios. */
export function Choice<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { value: T; label: string; hint?: string }[]; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="grid gap-2" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
          className={cx('min-h-12 rounded-lg border px-2 py-2.5 text-sm font-medium transition-colors', value === o.value ? 'border-ink bg-ink text-white' : 'border-line bg-surface text-ink-soft hover:border-faint')}>
          {o.label}{o.hint && <span className={cx('block text-xs font-normal', value === o.value ? 'text-white/70' : 'text-muted')}>{o.hint}</span>}
        </button>
      ))}
    </div>
  );
}

export function Turnstile({ siteKey, onToken }: { siteKey: string | null | undefined; onToken: (t: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!siteKey || !ref.current) return;
    const el = ref.current;
    const render = () => (window as any).turnstile?.render(el, { sitekey: siteKey, callback: onToken, 'expired-callback': () => onToken('') });
    if ((window as any).turnstile) render();
    else { const s = document.createElement('script'); s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; s.async = true; s.onload = render; document.head.appendChild(s); }
  }, [siteKey, onToken]);
  return siteKey ? <div ref={ref} className="min-h-[65px]" /> : null;
}

export function typePhone(v: string): string {
  let d = v.replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('1')) d = d.slice(1);
  d = d.slice(0, 10);
  if (d.length < 4) return d;
  if (d.length < 7) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}
export const validPhone = (v: string) => /^[2-9]\d{2}[2-9]\d{6}$/.test(v.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''));
export const validEmail = (v: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.trim());
export const DOC_ACCEPT = 'image/png,image/jpeg,image/webp,image/heic,application/pdf';
export function checkDoc(f: File): string | null {
  if (!DOC_ACCEPT.split(',').includes(f.type)) return 'Upload a photo (JPEG, PNG) or a PDF.';
  if (f.size > 10 * 1024 * 1024) return 'Files must be smaller than 10 MB.';
  return null;
}
