import { Menu as MenuIcon, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { useAuth } from '../../lib/auth';
import { Button, cx, Logo } from '../../ui';
import { Container, useMeta } from './sections';

const NAV = [
  { to: '/features', label: 'Features' },
  { to: '/how-it-works', label: 'How it works' },
  { to: '/for-real-estate-agents', label: 'For agents' },
  { to: '/for-property-managers', label: 'For property managers' },
  { to: '/pricing', label: 'Pricing' },
  { to: '/faq', label: 'FAQ' },
];

export default function MarketingLayout() {
  useMeta();
  const { me } = useAuth();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname]);
  const signedIn = !!me?.user;

  return (
    <div className="flex min-h-dvh flex-col overflow-x-clip">
      <a href="#content" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[70] focus:rounded-md focus:bg-ink focus:px-3 focus:py-2 focus:text-sm focus:text-white">Skip to content</a>
      <header className="sticky top-0 z-40 border-b border-line bg-surface/90 backdrop-blur">
        <Container className="flex h-16 items-center justify-between gap-6">
          <Link to="/" className="flex h-11 items-center no-underline" aria-label="TaskBuzz home"><Logo size={26} /></Link>
          <nav aria-label="Primary" className="hidden items-center gap-1 lg:flex">
            {NAV.map((n) => (
              <NavLink key={n.to} to={n.to} className={({ isActive }) => cx('rounded-md px-3 py-2 text-sm font-medium no-underline transition-colors', isActive ? 'text-ink' : 'text-muted hover:text-ink')}>{n.label}</NavLink>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            {signedIn ? <Button variant="primary" to="/app" className="hidden sm:inline-flex">Open app</Button> : (
              <>
                <Link to="/login" className="hidden h-11 items-center px-3 text-sm font-medium text-ink-soft no-underline hover:text-ink sm:inline-flex">Sign in</Link>
                <Button variant="primary" to="/signup" className="hidden sm:inline-flex">Get started</Button>
              </>
            )}
            <button type="button" className="inline-flex size-11 items-center justify-center rounded-md text-ink hover:bg-line-soft lg:hidden" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} aria-controls="mobile-nav" onClick={() => setOpen((o) => !o)}>
              {open ? <X className="size-5" aria-hidden /> : <MenuIcon className="size-5" aria-hidden />}
            </button>
          </div>
        </Container>
        {open && (
          <nav id="mobile-nav" aria-label="Mobile" className="animate-rise border-t border-line bg-surface lg:hidden">
            <Container className="py-3">
              <ul>
                {NAV.map((n) => <li key={n.to}><NavLink to={n.to} className={({ isActive }) => cx('flex min-h-12 items-center border-b border-line-soft text-[16px] font-medium no-underline', isActive ? 'text-ink' : 'text-ink-soft')}>{n.label}</NavLink></li>)}
              </ul>
              <div className="grid grid-cols-2 gap-2 py-4">
                {signedIn ? <Button variant="primary" size="lg" to="/app" className="col-span-2">Open app</Button> : (<><Button size="lg" to="/login">Sign in</Button><Button variant="primary" size="lg" to="/signup">Get started</Button></>)}
              </div>
            </Container>
          </nav>
        )}
      </header>

      <main id="content" className="flex-1"><div key={pathname} className="animate-fade"><Outlet /></div></main>

      <footer className="border-t border-line bg-surface">
        <Container className="grid gap-10 py-12 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div>
            <Logo size={24} />
            <p className="mt-3 max-w-xs text-sm leading-relaxed text-muted">Job dispatch for real estate professionals and their private contractor networks.</p>
            <p className="mt-4 text-sm"><a href="mailto:support@taskbuzz.app" className="text-ink-soft">support@taskbuzz.app</a></p>
          </div>
          <FooterCol title="Product" links={[['/features', 'Features'], ['/how-it-works', 'How it works'], ['/pricing', 'Pricing'], ['/faq', 'FAQ']]} />
          <FooterCol title="Who it’s for" links={[['/for-real-estate-agents', 'Real estate agents'], ['/for-property-managers', 'Property managers'], ['/contact', 'Contact'], [signedIn ? '/app' : '/login', signedIn ? 'Open app' : 'Sign in']]} />
          <FooterCol title="Legal" links={[['/privacy', 'Privacy Policy'], ['/terms', 'Terms of Service'], ['/sms-terms', 'SMS Terms']]} />
        </Container>
        <div className="border-t border-line-soft">
          <Container className="flex flex-wrap items-center justify-between gap-2 py-5 text-[13px] text-muted">
            <span>© {new Date().getFullYear()} TaskBuzz. All rights reserved.</span>
            <span>Contractors: reply STOP to any TaskBuzz text to opt out, HELP for help.</span>
          </Container>
        </div>
      </footer>
    </div>
  );
}

function FooterCol({ title, links }: { title: string; links: [string, string][] }) {
  return (
    <nav aria-label={title}>
      <h2 className="text-[13px] font-semibold uppercase tracking-wider text-ink">{title}</h2>
      <ul className="mt-3">
        {links.map(([to, label]) => <li key={to + label}><Link to={to} className="inline-flex min-h-9 items-center text-sm text-ink-soft no-underline hover:text-ink hover:underline">{label}</Link></li>)}
      </ul>
    </nav>
  );
}
