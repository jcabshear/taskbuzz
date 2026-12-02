import { ArrowRight, Check, type LucideIcon } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { DEFAULT_META, MARKETING_META } from '../../../shared/seo';
import { useAuth } from '../../lib/auth';
import { Button, cx } from '../../ui';

/** Keeps the tab title in sync on client-side navigation (the Worker injects the same values for crawlers). */
export function useMeta() {
  const { pathname } = useLocation();
  useEffect(() => {
    const path = pathname.replace(/\/+$/, '') || '/';
    document.title = (MARKETING_META[path] ?? DEFAULT_META).title;
  }, [pathname]);
}

export const Container = ({ children, className, narrow }: { children: ReactNode; className?: string; narrow?: boolean }) => (
  <div className={cx('mx-auto w-full px-5 sm:px-8', narrow ? 'max-w-3xl' : 'max-w-6xl', className)}>{children}</div>
);

export const Eyebrow = ({ children }: { children: ReactNode }) => (
  <p className="mb-3 flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.08em] text-honey-700">
    <span className="hex inline-block size-2.5 bg-honey-400" aria-hidden />{children}
  </p>
);

export function Section({ eyebrow, title, lead, children, className, tone = 'plain', id, center }: { eyebrow?: string; title?: ReactNode; lead?: ReactNode; children?: ReactNode; className?: string; tone?: 'plain' | 'surface' | 'honey'; id?: string; center?: boolean }) {
  return (
    <section id={id} className={cx('py-16 sm:py-24', tone === 'surface' && 'border-y border-line bg-surface', tone === 'honey' && 'honeycomb border-y border-honey-200 bg-honey-50', className)}>
      <Container>
        {(title || eyebrow) && (
          <div className={cx('mb-10 max-w-2xl sm:mb-14', center && 'mx-auto text-center')}>
            {eyebrow && <div className={cx(center && 'flex justify-center')}><Eyebrow>{eyebrow}</Eyebrow></div>}
            {title && <h2 className="text-[28px] leading-[1.15] sm:text-4xl">{title}</h2>}
            {lead && <p className="mt-4 text-[17px] leading-relaxed text-ink-soft">{lead}</p>}
          </div>
        )}
        {children}
      </Container>
    </section>
  );
}

export function PageHero({ eyebrow, title, lead, children }: { eyebrow?: string; title: ReactNode; lead?: ReactNode; children?: ReactNode }) {
  return (
    <header className="honeycomb border-b border-line bg-surface">
      <Container className="py-14 sm:py-20">
        <div className="max-w-3xl">
          {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
          <h1 className="text-[34px] leading-[1.1] sm:text-5xl">{title}</h1>
          {lead && <p className="mt-5 max-w-2xl text-lg leading-relaxed text-ink-soft">{lead}</p>}
          {children && <div className="mt-8">{children}</div>}
        </div>
      </Container>
    </header>
  );
}

/** Primary / secondary calls to action; adapts when the visitor is already signed in. */
export function Ctas({ secondary = { to: '/how-it-works', label: 'See how it works' }, className }: { secondary?: { to: string; label: string } | null; className?: string }) {
  const { me } = useAuth();
  return (
    <div className={cx('flex flex-wrap items-center gap-3', className)}>
      {me?.user ? <Button variant="primary" size="lg" to="/app">Open app<ArrowRight className="size-4" aria-hidden /></Button>
        : <Button variant="primary" size="lg" to="/signup">Get started<ArrowRight className="size-4" aria-hidden /></Button>}
      {secondary && <Button size="lg" to={secondary.to}>{secondary.label}</Button>}
    </div>
  );
}

export function FinalCta({ title = 'Send your next job in under a minute.', lead = 'Set up your contractor network, share one onboarding link, and stop chasing replies.' }: { title?: string; lead?: string }) {
  return (
    <section className="py-16 sm:py-24">
      <Container>
        <div className="relative overflow-hidden rounded-2xl bg-ink px-6 py-12 text-center sm:px-12 sm:py-16">
          <div className="honeycomb pointer-events-none absolute inset-0 opacity-40 invert" aria-hidden />
          <div className="relative mx-auto max-w-xl">
            <h2 className="text-[28px] leading-tight text-white sm:text-4xl">{title}</h2>
            <p className="mt-4 text-[17px] text-white/70">{lead}</p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <Button variant="primary" size="lg" to="/signup">Get started<ArrowRight className="size-4" aria-hidden /></Button>
              <Link to="/contact" className="inline-flex h-12 items-center rounded-lg border border-white/25 px-5 text-[15px] font-medium text-white no-underline transition-colors hover:bg-white/10">Talk to us</Link>
            </div>
          </div>
        </div>
      </Container>
    </section>
  );
}

export function FeatureGrid({ items, cols = 3 }: { items: { icon: LucideIcon; title: string; body: ReactNode }[]; cols?: 2 | 3 }) {
  return (
    <ul className={cx('grid gap-x-10 gap-y-10 sm:grid-cols-2', cols === 3 && 'lg:grid-cols-3')}>
      {items.map((f) => (
        <li key={f.title}>
          <span className="hex mb-4 flex size-11 items-center justify-center bg-honey-100 text-honey-800"><f.icon className="size-5" aria-hidden /></span>
          <h3 className="text-[17px]">{f.title}</h3>
          <p className="mt-1.5 leading-relaxed text-ink-soft">{f.body}</p>
        </li>
      ))}
    </ul>
  );
}

export function CheckList({ items, className }: { items: ReactNode[]; className?: string }) {
  return (
    <ul className={cx('space-y-3', className)}>
      {items.map((it, i) => (
        <li key={i} className="flex gap-3 text-ink-soft"><span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-honey-400 text-ink"><Check className="size-3.5" strokeWidth={3} aria-hidden /></span><span>{it}</span></li>
      ))}
    </ul>
  );
}

/** Two-column feature row: copy on one side, a product visual on the other. */
export function Split({ eyebrow, title, body, bullets, visual, flip }: { eyebrow?: string; title: string; body: ReactNode; bullets?: ReactNode[]; visual: ReactNode; flip?: boolean }) {
  return (
    <div className="grid items-center gap-10 lg:grid-cols-2 lg:gap-16">
      <div className={cx(flip && 'lg:order-2')}>
        {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
        <h3 className="text-2xl leading-tight sm:text-[28px]">{title}</h3>
        <p className="mt-3 text-[17px] leading-relaxed text-ink-soft">{body}</p>
        {bullets && <CheckList items={bullets} className="mt-6" />}
      </div>
      <div className={cx('min-w-0', flip && 'lg:order-1')}>{visual}</div>
    </div>
  );
}

/** Phone frame for contractor-side visuals. Purely illustrative. */
export function Phone({ children, label, className }: { children: ReactNode; label: string; className?: string }) {
  return (
    <figure className={cx('mx-auto w-full max-w-[272px]', className)} role="img" aria-label={label}>
      <div className="rounded-[34px] border border-line bg-ink p-2 shadow-lg">
        <div className="relative overflow-hidden rounded-[27px] bg-canvas" aria-hidden>
          <div className="mx-auto mt-2 h-4 w-20 rounded-full bg-ink" />
          <div className="min-h-[440px] px-3 pb-4 pt-3 text-left">{children}</div>
        </div>
      </div>
    </figure>
  );
}

export function Steps({ steps }: { steps: { title: string; body: ReactNode }[] }) {
  return (
    <ol className="grid gap-8 md:grid-cols-3">
      {steps.map((s, i) => (
        <li key={s.title} className="relative rounded-xl border border-line bg-surface p-6 shadow-xs">
          <span className="hex mb-5 flex size-10 items-center justify-center bg-honey-400 text-[15px] font-semibold text-ink">{i + 1}</span>
          <h3 className="text-lg">{s.title}</h3>
          <p className="mt-2 leading-relaxed text-ink-soft">{s.body}</p>
        </li>
      ))}
    </ol>
  );
}

export function FaqList({ items }: { items: { q: string; a: ReactNode }[] }) {
  return (
    <div className="divide-y divide-line rounded-xl border border-line bg-surface">
      {items.map((f) => (
        <details key={f.q} className="group px-5 sm:px-6">
          <summary className="flex min-h-14 list-none items-center justify-between gap-4 py-4 text-[16px] font-medium text-ink [&::-webkit-details-marker]:hidden">
            {f.q}
            <span className="relative size-4 shrink-0 text-muted" aria-hidden><span className="absolute left-0 top-1/2 h-0.5 w-4 -translate-y-1/2 bg-current" /><span className="absolute left-1/2 top-0 h-4 w-0.5 -translate-x-1/2 bg-current transition-transform group-open:scale-y-0" /></span>
          </summary>
          <div className="pb-5 pr-8 leading-relaxed text-ink-soft [&_p+p]:mt-3">{f.a}</div>
        </details>
      ))}
    </div>
  );
}
