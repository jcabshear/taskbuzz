import { useMutation, useQueryClient } from '@tanstack/react-query';
import { BarChart3, Building2, Check, ChevronsUpDown, FlaskConical, FolderTree, LayoutDashboard, LogOut, Menu as MenuIcon, MessageSquare, Plus, Settings as SettingsIcon, ShieldCheck, Smartphone, Users, Briefcase, MailWarning, type LucideIcon } from 'lucide-react';
import { Suspense, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { readableOn, ROLE_LABELS } from '../../../shared/constants';
import { api, errorMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Avatar, BeeLoader, BeeMark, Button, cx, Logo, Menu, MenuItem, Modal, useToast } from '../../ui';

const NAV: { to: string; label: string; icon: LucideIcon; end?: boolean }[] = [
  { to: '/app', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/app/jobs', label: 'Jobs', icon: Briefcase },
  { to: '/app/contractors', label: 'Contractors', icon: Users },
  { to: '/app/categories', label: 'Categories', icon: FolderTree },
  { to: '/app/messages', label: 'Messages', icon: MessageSquare },
  { to: '/app/analytics', label: 'Analytics', icon: BarChart3 },
  { to: '/app/settings', label: 'Settings', icon: SettingsIcon },
];

function OrgSwitcher() {
  const { me } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const sw = useMutation({
    mutationFn: (org_id: string) => api.post('/auth/switch-org', { org_id }),
    // A full reload guarantees no screen keeps showing the previous organization's data.
    onSuccess: () => { qc.clear(); window.location.assign('/app'); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  if (!me?.org) return null;
  return (
    <Menu align="left" className="block" trigger={(p) => (
      <button {...p} className="flex w-full min-w-0 items-center gap-2.5 rounded-md border border-line bg-surface px-2.5 py-2 text-left shadow-xs transition-colors hover:border-faint">
        {me.org!.logo_key ? <img src={`/files/logo/${me.org!.logo_key}`} alt="" className="size-7 shrink-0 rounded-md border border-line-soft bg-white object-contain" /> : <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-md text-xs font-semibold" style={{ background: me.org!.accent_color, color: readableOn(me.org!.accent_color) }}>{me.org!.name[0]?.toUpperCase()}</span>}
        <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold leading-tight">{me.org!.name}</span><span className="block text-[11px] leading-tight text-muted">{me.role ? ROLE_LABELS[me.role] : ''}</span></span>
        <ChevronsUpDown className="size-3.5 shrink-0 text-faint" aria-hidden />
      </button>
    )}>
      {(close) => (
        <div className="w-60">
          <p className="px-2.5 pb-1 pt-1.5 text-[11px] font-medium uppercase tracking-wide text-faint">Organizations</p>
          {me.orgs?.map((o) => (
            <MenuItem key={o.id} onClick={() => { close(); if (o.id !== me.org!.id) sw.mutate(o.id); }}>
              <span className="min-w-0 flex-1 truncate">{o.name}</span>{o.id === me.org!.id && <Check className="size-4 text-success" aria-label="Current" />}
            </MenuItem>
          ))}
          <div className="my-1 border-t border-line-soft" />
          <MenuItem icon={Building2} to="/app/settings/organizations" onClick={close}>New organization</MenuItem>
        </div>
      )}
    </Menu>
  );
}

function UserMenu({ compact }: { compact?: boolean }) {
  const { me } = useAuth();
  const qc = useQueryClient();
  const out = useMutation({ mutationFn: () => api.post('/auth/logout'), onSuccess: () => { qc.clear(); window.location.assign('/login'); } });
  if (!me?.user) return null;
  return (
    <Menu align={compact ? 'right' : 'left'} up={!compact} className={compact ? undefined : 'block'} trigger={(p) => (
      <button {...p} aria-label="Account menu" className={cx('flex min-w-0 items-center gap-2.5 rounded-md text-left transition-colors hover:bg-line-soft', compact ? 'p-1' : 'w-full px-2 py-1.5')}>
        <Avatar name={me.user!.name} size={30} tone="honey" />
        {!compact && <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-medium leading-tight">{me.user!.name}</span><span className="block truncate text-[11px] leading-tight text-muted">{me.user!.email}</span></span>}
      </button>
    )}>
      {(close) => (
        <div className="w-56">
          <MenuItem icon={SettingsIcon} to="/app/settings/account" onClick={close}>Your account</MenuItem>
          {me.user!.is_platform_admin && <MenuItem icon={ShieldCheck} to="/admin" onClick={close}>Platform admin</MenuItem>}
          {me.config.dev_tools && <MenuItem icon={FlaskConical} to="/app/dev" onClick={close}>Developer tools</MenuItem>}
          <div className="my-1 border-t border-line-soft" />
          <MenuItem icon={LogOut} onClick={() => out.mutate()}>Sign out</MenuItem>
        </div>
      )}
    </Menu>
  );
}

function VerifyBanner() {
  const { me } = useAuth();
  const toast = useToast();
  const resend = useMutation({ mutationFn: () => api.post('/auth/resend-verification'), onSuccess: () => toast('Confirmation email sent'), onError: (e) => toast(errorMessage(e), 'error') });
  if (!me?.user || me.user.email_verified) return null;
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-honey-200 bg-honey-50 px-4 py-2 text-[13px] text-honey-800">
      <MailWarning className="size-4" aria-hidden />
      <span>Confirm <strong className="font-semibold">{me.user.email}</strong> to send jobs to contractors.</span>
      <button className="font-semibold underline" onClick={() => resend.mutate()} disabled={resend.isPending}>Resend email</button>
      {me.config.dev_tools && <Link to="/app/dev/mailbox" className="font-semibold">Open dev mailbox</Link>}
    </div>
  );
}

export default function AppShell() {
  const { me, can } = useAuth();
  const loc = useLocation();
  const [more, setMore] = useState(false);
  useEffect(() => setMore(false), [loc.pathname]);
  // Every screen gets its own document title (job detail refines it with the job's name).
  useEffect(() => {
    const p = loc.pathname;
    const t = p === '/app' ? 'Dashboard' : p === '/app/jobs/new' ? 'Create job' : /\/jobs\/[^/]+\/edit/.test(p) ? 'Edit job' : p.startsWith('/app/jobs') ? 'Jobs' : p.startsWith('/app/contractors') ? 'Contractors'
      : p.startsWith('/app/categories') ? 'Categories' : p.startsWith('/app/messages') ? 'Messages' : p.startsWith('/app/analytics') ? 'Analytics' : p.startsWith('/app/settings') ? 'Settings' : p.startsWith('/app/dev/mailbox') ? 'Dev mailbox' : p.startsWith('/app/dev') ? 'Phone simulator' : 'TaskBuzz';
    document.title = `${t} · ${me?.org?.name ?? 'TaskBuzz'}`;
  }, [loc.pathname, me?.org?.name]);
  // After a navigation, put keyboard/screen-reader focus on the new page's heading (not on first load).
  const firstNav = useRef(true);
  useEffect(() => {
    if (firstNav.current) { firstNav.current = false; return; }
    let tries = 0;
    const id = setInterval(() => {
      const h = document.querySelector<HTMLElement>('#main h1');
      if (h) { h.tabIndex = -1; h.style.outline = 'none'; h.focus({ preventScroll: true }); }
      if (h || ++tries > 20) clearInterval(id);
    }, 60);
    return () => clearInterval(id);
  }, [loc.pathname]);
  // The organisation's accent colour themes selected states; the TaskBuzz honey stays on primary actions.
  const accent = me?.org?.accent_color ?? '#F5B82E';

  if (me && !me.org) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
        <BeeMark size={44} />
        <h1 className="text-xl">You’re not part of an organization yet</h1>
        <p className="max-w-sm text-muted">Ask a teammate to invite you, or create your own organization.</p>
        <Button variant="primary" to="/signup">Create an organization</Button>
      </div>
    );
  }
  const link = ({ isActive }: { isActive: boolean }) => cx('group flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium no-underline transition-colors', isActive ? 'bg-honey-50 text-ink' : 'text-ink-soft hover:bg-line-soft hover:text-ink');

  return (
    <div className="min-h-dvh md:pl-60" style={{ ['--accent' as string]: accent }}>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[70] focus:rounded-md focus:bg-ink focus:px-3 focus:py-2 focus:text-sm focus:text-white">Skip to content</a>

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-line bg-surface md:flex">
        <div className="flex h-14 items-center px-4"><Link to="/app" className="no-underline"><Logo size={24} /></Link></div>
        <div className="px-3"><OrgSwitcher /></div>
        {can('jobs.write') && <div className="px-3 pt-3"><Button variant="primary" icon={Plus} block to="/app/jobs/new">Create job</Button></div>}
        <nav aria-label="Main" className="scroll-thin mt-3 flex-1 space-y-0.5 overflow-y-auto px-3">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={link}>
              {({ isActive }) => <><n.icon className={cx('size-[18px]', isActive ? 'text-honey-700' : 'text-faint group-hover:text-muted')} aria-hidden />{n.label}</>}
            </NavLink>
          ))}
          {me?.config.dev_tools && (
            <NavLink to="/app/dev" className={link}>{({ isActive }) => <><Smartphone className={cx('size-[18px]', isActive ? 'text-honey-700' : 'text-faint')} aria-hidden />Phone simulator</>}</NavLink>
          )}
        </nav>
        {me?.config.sms_provider === 'mock' && <p className="mx-3 mb-2 rounded-md bg-line-soft px-2.5 py-2 text-[11px] leading-snug text-muted"><strong className="font-semibold text-ink-soft">Test mode.</strong> Texts are simulated and never reach real phones.</p>}
        <div className="border-t border-line-soft p-2"><UserMenu /></div>
      </aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-surface/95 px-4 backdrop-blur md:hidden">
        <Link to="/app" className="no-underline"><Logo size={22} /></Link>
        <UserMenu compact />
      </header>

      <VerifyBanner />
      <main id="main" className="mx-auto w-full max-w-6xl px-4 pb-28 pt-5 sm:px-6 md:pb-12 md:pt-7">
        <Suspense fallback={<div className="flex min-h-[50dvh] items-center justify-center"><BeeLoader /></div>}>
          <div key={loc.pathname} className="animate-rise"><Outlet /></div>
        </Suspense>
      </main>

      {/* Mobile tab bar: the four things you do on a phone, with Create in the middle */}
      <nav aria-label="Main" className="safe-b fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 backdrop-blur md:hidden">
        <div className="mx-auto grid max-w-md grid-cols-5 items-end px-1">
          <Tab to="/app" end icon={LayoutDashboard} label="Home" />
          <Tab to="/app/jobs" icon={Briefcase} label="Jobs" />
          <div className="flex justify-center pb-1.5">
            {can('jobs.write') && <Link to="/app/jobs/new" aria-label="Create job" className="-mt-5 flex size-14 items-center justify-center rounded-full border-4 border-surface bg-honey-400 text-ink shadow-md transition-transform active:scale-95"><Plus className="size-6" aria-hidden /></Link>}
          </div>
          <Tab to="/app/contractors" icon={Users} label="Contractors" />
          <button onClick={() => setMore(true)} className="flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium text-muted"><MenuIcon className="size-5" aria-hidden />More</button>
        </div>
      </nav>
      <Modal open={more} onClose={() => setMore(false)} title="More">
        <div className="mb-3"><OrgSwitcher /></div>
        <div className="grid grid-cols-2 gap-2">
          {[...NAV.slice(3), ...(me?.config.dev_tools ? [{ to: '/app/dev', label: 'Phone simulator', icon: Smartphone }] : [])].map((n) => (
            <Link key={n.to} to={n.to} className="flex items-center gap-2.5 rounded-lg border border-line p-3 text-sm font-medium text-ink no-underline active:bg-line-soft"><n.icon className="size-5 text-muted" aria-hidden />{n.label}</Link>
          ))}
        </div>
      </Modal>
    </div>
  );
}

function Tab({ to, icon: Icon, label, end }: { to: string; icon: LucideIcon; label: string; end?: boolean }) {
  return (
    <NavLink to={to} end={end} className={({ isActive }) => cx('flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium no-underline', isActive ? 'text-ink' : 'text-muted')}>
      {({ isActive }) => <><Icon className={cx('size-5', isActive && 'text-honey-700')} aria-hidden />{label}</>}
    </NavLink>
  );
}
