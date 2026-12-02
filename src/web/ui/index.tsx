import { ChevronDown, Loader2, X, type LucideIcon } from 'lucide-react';
import { createContext, forwardRef, useCallback, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

/** Arrow-key navigation between sibling controls (WAI-ARIA tabs / radiogroup / menu patterns). */
function arrowNav(e: ReactKeyboardEvent<HTMLElement>, selector: string, opts: { activate?: boolean; vertical?: boolean } = {}) {
  const keys = opts.vertical ? ['ArrowDown', 'ArrowUp'] : ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'];
  if (![...keys, 'Home', 'End'].includes(e.key)) return;
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>(selector)].filter((el) => !el.hasAttribute('disabled'));
  if (!items.length) return;
  const i = items.indexOf(document.activeElement as HTMLElement);
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : e.key === 'ArrowRight' || e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
  e.preventDefault();
  items[next]!.focus();
  if (opts.activate) items[next]!.click();
}

// ───────── Button ─────────
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'dark';
type Size = 'sm' | 'md' | 'lg';
const V: Record<Variant, string> = {
  primary: 'bg-honey-400 text-ink hover:bg-honey-300 active:bg-honey-500 shadow-xs border border-honey-500/40',
  dark: 'bg-ink text-white hover:bg-ink-soft active:bg-black shadow-xs border border-ink',
  secondary: 'bg-surface text-ink border border-line hover:bg-canvas hover:border-faint/60 active:bg-line-soft shadow-xs',
  ghost: 'text-ink-soft hover:bg-line-soft active:bg-line border border-transparent',
  danger: 'bg-surface text-danger border border-line hover:bg-danger-soft hover:border-danger/30 shadow-xs',
};
const S: Record<Size, string> = { sm: 'h-8 px-2.5 text-[13px] gap-1.5 rounded-md', md: 'h-10 sm:h-9 px-3.5 text-sm gap-2 rounded-md', lg: 'h-12 px-5 text-[15px] gap-2 rounded-lg' };
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> { variant?: Variant; size?: Size; icon?: LucideIcon; loading?: boolean; block?: boolean; to?: string }
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ variant = 'secondary', size = 'md', icon: Icon, loading, block, to, className, children, disabled, type, ...rest }, ref) {
  const cls = cx('inline-flex select-none items-center justify-center whitespace-nowrap font-medium transition-[background-color,border-color,transform,box-shadow] duration-150 active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100', V[variant], S[size], block && 'w-full', className);
  const inner = <>{loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : Icon ? <Icon className="size-4 shrink-0" aria-hidden /> : null}{children}</>;
  if (to) return <Link to={to} className={cls}>{inner}</Link>;
  return <button ref={ref} type={type ?? 'button'} className={cls} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>{inner}</button>;
});
export function IconButton({ icon: Icon, label, className, ...rest }: { icon: LucideIcon; label: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" aria-label={label} title={label} className={cx('inline-flex size-9 items-center justify-center rounded-md text-muted transition-colors hover:bg-line-soft hover:text-ink', className)} {...rest}><Icon className="size-[18px]" aria-hidden /></button>;
}

// ───────── Form controls ─────────
const control = 'w-full rounded-md border border-line bg-surface px-3 text-ink shadow-xs placeholder:text-faint transition-[border-color,box-shadow] focus:border-ink focus:outline-none focus:ring-2 focus:ring-honey-300/70 disabled:bg-canvas disabled:text-muted aria-[invalid=true]:border-danger';
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...p }, ref) { return <input ref={ref} className={cx(control, 'h-11 sm:h-9', className)} {...p} />; });
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, rows = 3, ...p }, ref) { return <textarea ref={ref} rows={rows} className={cx(control, 'py-2 leading-relaxed', className)} {...p} />; });
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, children, ...p }, ref) {
  return <span className="relative block"><select ref={ref} className={cx(control, 'h-11 appearance-none pr-8 sm:h-9', className)} {...p}>{children}</select><ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden /></span>;
});
export function Field({ label, hint, error, optional, children, className }: { label: string; hint?: ReactNode; error?: string | null; optional?: boolean; children: (p: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }) => ReactNode; className?: string }) {
  const id = useId();
  const desc = hint || error ? `${id}-d` : undefined;
  return (
    <div className={cx('space-y-1.5', className)}>
      <label htmlFor={id} className="flex items-baseline justify-between text-[13px] font-medium text-ink-soft"><span>{label}</span>{optional && <span className="text-xs font-normal text-faint">Optional</span>}</label>
      {children({ id, 'aria-describedby': desc, 'aria-invalid': error ? true : undefined })}
      {(error || hint) && <p id={desc} className={cx('text-xs', error ? 'text-danger' : 'text-muted')}>{error || hint}</p>}
    </div>
  );
}
export function Checkbox({ label, description, className, ...p }: { label: ReactNode; description?: ReactNode } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className={cx('flex items-start gap-3', className)}>
      <input type="checkbox" className="mt-0.5 size-[18px] shrink-0 rounded border-line accent-ink" {...p} />
      <span className="min-w-0"><span className="block text-sm text-ink">{label}</span>{description && <span className="block text-[13px] text-muted">{description}</span>}</span>
    </label>
  );
}
export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className={cx('relative inline-flex h-6 w-10 shrink-0 items-center rounded-full transition-colors disabled:opacity-50', checked ? 'bg-ink' : 'bg-line')}>
      <span className={cx('inline-block size-5 rounded-full bg-white shadow-sm transition-transform', checked ? 'translate-x-[18px]' : 'translate-x-0.5')} />
    </button>
  );
}
/** Segmented control for 2–5 mutually exclusive options. */
export function Segmented<T extends string>({ value, onChange, options, label, className }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; label: string; className?: string }) {
  return (
    <div role="radiogroup" aria-label={label} onKeyDown={(e) => arrowNav(e, '[role=radio]', { activate: true })} className={cx('inline-flex max-w-full overflow-x-auto rounded-md border border-line bg-line-soft p-0.5', className)}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} tabIndex={value === o.value ? 0 : -1} onClick={() => onChange(o.value)}
          className={cx('rounded-[5px] px-3 py-1.5 text-[13px] font-medium transition-colors', value === o.value ? 'bg-surface text-ink shadow-xs' : 'text-muted hover:text-ink')}>{o.label}</button>
      ))}
    </div>
  );
}
/** Multi-select as toggleable chips (categories, service types). */
export function ChipSelect({ options, value, onChange, label }: { options: { id: string; name: string }[]; value: string[]; onChange: (v: string[]) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((o) => {
        const on = value.includes(o.id);
        return (
          <button key={o.id} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter((v) => v !== o.id) : [...value, o.id])}
            className={cx('rounded-full border px-3 py-1.5 text-[13px] font-medium transition-colors', on ? 'border-ink bg-ink text-white' : 'border-line bg-surface text-ink-soft hover:border-faint')}>{o.name}</button>
        );
      })}
    </div>
  );
}

// ───────── Display ─────────
type Tone = 'neutral' | 'honey' | 'green' | 'amber' | 'red' | 'blue';
const TONES: Record<Tone, string> = {
  neutral: 'bg-line-soft text-ink-soft ring-line', honey: 'bg-honey-50 text-honey-800 ring-honey-200', green: 'bg-success-soft text-success ring-success/20',
  amber: 'bg-warning-soft text-warning ring-warning/20', red: 'bg-danger-soft text-danger ring-danger/20', blue: 'bg-info-soft text-info ring-info/20',
};
export function Badge({ tone = 'neutral', children, dot, className }: { tone?: Tone; children: ReactNode; dot?: boolean; className?: string }) {
  return <span className={cx('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', TONES[tone], className)}>{dot && <span className="size-1.5 rounded-full bg-current" aria-hidden />}{children}</span>;
}
const JOB_TONE: Record<string, Tone> = { draft: 'neutral', open: 'honey', partially_filled: 'amber', assigned: 'green', in_progress: 'blue', completed: 'neutral', canceled: 'red', expired: 'red' };
const JOB_LABEL: Record<string, string> = { draft: 'Draft', open: 'Open', partially_filled: 'Partially filled', assigned: 'Assigned', in_progress: 'In progress', completed: 'Completed', canceled: 'Canceled', expired: 'Expired' };
export const JobStatusBadge = ({ status }: { status: string }) => <Badge tone={JOB_TONE[status] ?? 'neutral'} dot>{JOB_LABEL[status] ?? status}</Badge>;
const RESP_TONE: Record<string, Tone> = { pending: 'neutral', accepted: 'green', declined: 'red', interested: 'blue', quote_submitted: 'blue', backup: 'amber', withdrawn: 'red' };
export const RESP_LABEL: Record<string, string> = { pending: 'No response', accepted: 'Accepted', declined: 'Declined', interested: 'Interested', quote_submitted: 'Quote sent', backup: 'Backup', withdrawn: 'Withdrew' };
export const ResponseBadge = ({ status }: { status: string }) => <Badge tone={RESP_TONE[status] ?? 'neutral'}>{RESP_LABEL[status] ?? status}</Badge>;
const SMS_TONE: Record<string, Tone> = { queued: 'neutral', sending: 'neutral', ambiguous: 'amber', sent: 'blue', delivered: 'green', undelivered: 'red', failed: 'red', skipped: 'amber', canceled: 'neutral', received: 'blue' };
const SMS_LABEL: Record<string, string> = { queued: 'Queued', sending: 'Sending', ambiguous: 'Verifying', sent: 'Sent', delivered: 'Delivered', undelivered: 'Undelivered', failed: 'Failed', skipped: 'Not sent', canceled: 'Canceled', received: 'Received' };
export const SmsBadge = ({ status }: { status: string | null | undefined }) => (status ? <Badge tone={SMS_TONE[status] ?? 'neutral'}>{SMS_LABEL[status] ?? status}</Badge> : null);
const CON_TONE: Record<string, Tone> = { active: 'green', pending_invitation: 'neutral', pending_onboarding: 'amber', unavailable: 'amber', opted_out: 'red', inactive: 'neutral', archived: 'neutral' };
const CON_LABEL: Record<string, string> = { active: 'Active', pending_invitation: 'No SMS consent', pending_onboarding: 'Invited', unavailable: 'Unavailable', opted_out: 'Opted out', inactive: 'Inactive', archived: 'Archived' };
export const ContractorStatusBadge = ({ status }: { status: string }) => <Badge tone={CON_TONE[status] ?? 'neutral'} dot>{CON_LABEL[status] ?? status}</Badge>;
export const CONTRACTOR_STATUS_LABELS = CON_LABEL;

export function Card({ children, className, pad = true }: { children: ReactNode; className?: string; pad?: boolean }) {
  return <section className={cx('rounded-lg border border-line bg-surface shadow-xs', pad && 'p-4 sm:p-5', className)}>{children}</section>;
}
export function CardHeader({ title, action, description }: { title: ReactNode; action?: ReactNode; description?: ReactNode }) {
  return <div className="mb-3 flex items-start justify-between gap-3"><div className="min-w-0"><h2 className="text-sm font-semibold">{title}</h2>{description && <p className="mt-0.5 text-[13px] text-muted">{description}</p>}</div>{action}</div>;
}
export function PageHeader({ title, description, actions, back }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; back?: { to: string; label: string } }) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        {back && <Link to={back.to} className="mb-1 inline-block text-[13px] text-muted no-underline hover:text-ink">← {back.label}</Link>}
        <h1 className="truncate text-xl font-semibold sm:text-[22px]">{title}</h1>
        {description && <p className="mt-0.5 text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}
export function EmptyState({ icon: Icon, title, children, action }: { icon?: LucideIcon; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      {Icon && <span className="hex mb-4 flex size-14 items-center justify-center bg-honey-100 text-honey-700"><Icon className="size-6" aria-hidden /></span>}
      <h3 className="text-[15px] font-semibold">{title}</h3>
      {children && <p className="mt-1 max-w-sm text-sm text-muted">{children}</p>}
      {action && <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}
export const Skeleton = ({ className }: { className?: string }) => <div className={cx('skeleton', className)} aria-hidden />;
export function SkeletonRows({ rows = 5 }: { rows?: number }) {
  return <div className="divide-y divide-line-soft" role="status" aria-label="Loading">{Array.from({ length: rows }, (_, i) => <div key={i} className="flex items-center gap-3 px-4 py-3.5"><Skeleton className="size-9 rounded-full" /><div className="flex-1 space-y-2"><Skeleton className="h-3.5 w-2/5" /><Skeleton className="h-3 w-1/4" /></div><Skeleton className="h-5 w-16 rounded-full" /></div>)}</div>;
}
export function ErrorNote({ error, retry }: { error: unknown; retry?: () => void }) {
  return <div role="alert" className="flex items-center justify-between gap-3 rounded-md border border-danger/20 bg-danger-soft px-3 py-2.5 text-sm text-danger"><span>{error instanceof Error ? error.message : String(error)}</span>{retry && <button onClick={retry} className="font-medium underline">Try again</button>}</div>;
}
export function Notice({ tone = 'honey', children, icon: Icon, action }: { tone?: 'honey' | 'blue' | 'red' | 'green'; children: ReactNode; icon?: LucideIcon; action?: ReactNode }) {
  const t = { honey: 'border-honey-200 bg-honey-50 text-honey-800', blue: 'border-info/20 bg-info-soft text-info', red: 'border-danger/20 bg-danger-soft text-danger', green: 'border-success/20 bg-success-soft text-success' }[tone];
  return <div className={cx('flex items-start gap-2.5 rounded-md border px-3 py-2.5 text-[13px]', t)}>{Icon && <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />}<div className="min-w-0 flex-1">{children}</div>{action}</div>;
}
export function Avatar({ name, size = 36, tone = 'neutral' }: { name: string; size?: number; tone?: 'neutral' | 'honey' }) {
  const ini = name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('') || '?';
  return <span aria-hidden className={cx('inline-flex shrink-0 items-center justify-center rounded-full font-semibold', tone === 'honey' ? 'bg-honey-100 text-honey-800' : 'bg-line-soft text-ink-soft')} style={{ width: size, height: size, fontSize: size * 0.38 }}>{ini}</span>;
}
export function Stat({ label, value, hint, to }: { label: string; value: ReactNode; hint?: ReactNode; to?: string }) {
  const body = <><div className="text-[13px] text-muted">{label}</div><div className="tabular mt-1 text-2xl font-semibold tracking-tight">{value}</div>{hint && <div className="mt-0.5 text-xs text-muted">{hint}</div>}</>;
  const cls = 'block rounded-lg border border-line bg-surface p-4 shadow-xs no-underline text-ink';
  return to ? <Link to={to} className={cx(cls, 'transition-[border-color,box-shadow] hover:border-faint hover:shadow-sm')}>{body}</Link> : <div className={cls}>{body}</div>;
}
export function Tabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: { value: T; label: ReactNode; count?: number }[] }) {
  return (
    <div role="tablist" onKeyDown={(e) => arrowNav(e, '[role=tab]', { activate: true })} className="scroll-thin -mx-1 flex gap-1 overflow-x-auto border-b border-line px-1">
      {tabs.map((t, i) => (
        <button key={t.value} role="tab" aria-selected={value === t.value} tabIndex={value === t.value || (i === 0 && !tabs.some((x) => x.value === value)) ? 0 : -1} onClick={() => onChange(t.value)}
          className={cx('-mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition-colors', value === t.value ? 'border-honey-400 text-ink' : 'border-transparent text-muted hover:text-ink')}>
          {t.label}{t.count != null && <span className="tabular rounded-full bg-line-soft px-1.5 text-xs text-muted">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

// ───────── Overlays ─────────
export function Modal({ open, onClose, title, description, children, footer, size = 'md' }: { open: boolean; onClose: () => void; title: string; description?: ReactNode; children: ReactNode; footer?: ReactNode; size?: 'sm' | 'md' | 'lg' | 'xl' }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab' && ref.current) {
        const f = ref.current.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])');
        if (!f.length) return;
        const first = f[0]!, last = f[f.length - 1]!;
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    requestAnimationFrame(() => (ref.current?.querySelector<HTMLElement>('[data-autofocus],input,select,textarea,button') ?? ref.current)?.focus());
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = ''; prev?.focus?.(); };
  }, [open, onClose]);
  if (!open) return null;
  const w = { sm: 'sm:max-w-sm', md: 'sm:max-w-lg', lg: 'sm:max-w-2xl', xl: 'sm:max-w-4xl' }[size];
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div className="absolute inset-0 animate-fade bg-ink/40 backdrop-blur-[2px]" onClick={onClose} aria-hidden />
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}
        className={cx('relative flex max-h-[92dvh] w-full animate-sheet flex-col rounded-t-xl bg-surface shadow-lg outline-none sm:rounded-xl', w)}>
        <div className="flex items-start justify-between gap-4 border-b border-line-soft px-5 py-4">
          <div><h2 id={titleId} className="text-base font-semibold">{title}</h2>{description && <p className="mt-0.5 text-[13px] text-muted">{description}</p>}</div>
          <IconButton icon={X} label="Close" onClick={onClose} className="-mr-2 -mt-1" />
        </div>
        <div className="scroll-thin flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="safe-b flex flex-wrap justify-end gap-2 border-t border-line-soft px-5 py-3">{footer}</div>}
      </div>
    </div>, document.body);
}
export function Confirm({ open, onClose, onConfirm, title, children, confirmLabel = 'Confirm', danger, loading }: { open: boolean; onClose: () => void; onConfirm: () => void; title: string; children?: ReactNode; confirmLabel?: string; danger?: boolean; loading?: boolean }) {
  return <Modal open={open} onClose={onClose} title={title} size="sm" footer={<><Button onClick={onClose}>Cancel</Button><Button variant={danger ? 'danger' : 'dark'} onClick={onConfirm} loading={loading} data-autofocus>{confirmLabel}</Button></>}><div className="text-sm text-ink-soft">{children}</div></Modal>;
}
export function Menu({ trigger, children, align = 'right', className, up }: { trigger: (p: { onClick: () => void; 'aria-expanded': boolean; 'aria-haspopup': 'menu' }) => ReactNode; children: (close: () => void) => ReactNode; align?: 'left' | 'right'; className?: string; up?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    // Escape closes and hands focus back to the button that opened the menu.
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); ref.current?.querySelector<HTMLElement>('[aria-haspopup]')?.focus(); } };
    document.addEventListener('mousedown', off); document.addEventListener('keydown', esc);
    requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus());
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div ref={ref} className={cx('relative', className ?? 'inline-block')}>
      {trigger({ onClick: () => setOpen((o) => !o), 'aria-expanded': open, 'aria-haspopup': 'menu' })}
      {open && <div role="menu" onKeyDown={(e) => { arrowNav(e, '[role=menuitem]', { vertical: true }); if (e.key === 'Tab') setOpen(false); }} className={cx('absolute z-40 min-w-48 animate-rise rounded-lg border border-line bg-surface p-1 shadow-md', up ? 'bottom-full mb-1.5' : 'mt-1.5', align === 'right' ? 'right-0' : 'left-0')}>{children(() => setOpen(false))}</div>}
    </div>
  );
}
export function MenuItem({ icon: Icon, children, onClick, danger, to, disabled }: { icon?: LucideIcon; children: ReactNode; onClick?: () => void; danger?: boolean; to?: string; disabled?: boolean }) {
  const cls = cx('flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm no-underline transition-colors disabled:opacity-40', danger ? 'text-danger hover:bg-danger-soft' : 'text-ink hover:bg-line-soft');
  const inner = <>{Icon && <Icon className="size-4 shrink-0 text-muted" aria-hidden />}{children}</>;
  return to ? <Link role="menuitem" to={to} onClick={onClick} className={cls}>{inner}</Link> : <button role="menuitem" type="button" disabled={disabled} onClick={onClick} className={cls}>{inner}</button>;
}

// ───────── Toasts ─────────
interface ToastItem { id: number; message: string; tone: 'ok' | 'error' }
const ToastCtx = createContext<(message: string, tone?: 'ok' | 'error') => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback((message: string, tone: 'ok' | 'error' = 'ok') => {
    const id = Date.now() + Math.random();
    setItems((s) => [...s.slice(-2), { id, message, tone }]);
    setTimeout(() => setItems((s) => s.filter((t) => t.id !== id)), tone === 'error' ? 6500 : 3800);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-4 md:bottom-6">
        {items.map((t) => (
          <div key={t.id} role={t.tone === 'error' ? 'alert' : 'status'} className={cx('pointer-events-auto flex max-w-md animate-rise items-center gap-2.5 rounded-lg px-4 py-2.5 text-sm font-medium shadow-lg', t.tone === 'error' ? 'bg-danger text-white' : 'bg-ink text-white')}>
            {t.tone === 'ok' && <span className="size-2 rounded-full bg-honey-400" aria-hidden />}{t.message}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <nav aria-label="Pagination" className="flex items-center justify-between gap-3 border-t border-line-soft px-4 py-3 text-[13px] text-muted">
      <span className="tabular">{(page - 1) * pageSize + 1}–{Math.min(total, page * pageSize)} of {total}</span>
      <span className="flex gap-2"><Button size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button><Button size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button></span>
    </nav>
  );
}
/** Copy-to-clipboard with a transient confirmation. */
export function useCopy() {
  const toast = useToast();
  return useCallback(async (text: string, what = 'Link') => {
    try { await navigator.clipboard.writeText(text); toast(`${what} copied`); } catch { toast('Could not copy. Select and copy it manually.', 'error'); }
  }, [toast]);
}
export function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}
export { BeeLoader, BeeMark, Logo } from './Logo';
