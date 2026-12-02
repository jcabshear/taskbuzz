import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, MailCheck } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, ApiError, errorMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { BeeLoader, Button, Checkbox, ErrorNote, Field, Input, Logo, Notice, Select } from '../../ui';

const US_ZONES: [string, string][] = [['America/New_York', 'Eastern'], ['America/Chicago', 'Central'], ['America/Denver', 'Mountain'], ['America/Phoenix', 'Arizona (no daylight time)'], ['America/Los_Angeles', 'Pacific'], ['America/Anchorage', 'Alaska'], ['Pacific/Honolulu', 'Hawaii']];

/** Split layout: the form, and a quiet brand panel that explains the product in one glance. */
function AuthLayout({ title, subtitle, children, footer }: { title: string; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]">
      <div className="flex flex-col px-5 py-6 sm:px-10">
        <Link to="/" className="no-underline"><Logo /></Link>
        <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-10">
          <h1 className="text-2xl">{title}</h1>
          {subtitle && <p className="mt-1.5 text-sm text-muted">{subtitle}</p>}
          <div className="mt-7 animate-rise">{children}</div>
          {footer && <p className="mt-6 text-sm text-muted">{footer}</p>}
        </main>
        <p className="text-xs text-faint">© {new Date().getFullYear()} TaskBuzz · <Link to="/privacy" className="text-muted">Privacy</Link> · <Link to="/terms" className="text-muted">Terms</Link></p>
      </div>
      <aside className="honeycomb relative hidden overflow-hidden border-l border-line bg-honey-50 lg:flex lg:flex-col lg:justify-center lg:px-14">
        <p className="text-[13px] font-medium uppercase tracking-wider text-honey-700">How it works</p>
        <ol className="mt-5 space-y-5">
          {[
            ['Create a job', 'Title, time, pay. Under a minute.'],
            ['TaskBuzz texts your contractors', 'Only the people you choose, only with their consent.'],
            ['The first to accept gets it', 'They tap a link. No app, no login. You get the confirmation.'],
          ].map(([t, d], i) => (
            <li key={t} className="flex gap-4">
              <span className="hex flex size-9 shrink-0 items-center justify-center bg-honey-400 text-sm font-semibold text-ink">{i + 1}</span>
              <span><span className="block font-semibold text-ink">{t}</span><span className="block text-sm text-ink-soft">{d}</span></span>
            </li>
          ))}
        </ol>
      </aside>
    </div>
  );
}

/** Cloudflare Turnstile, rendered only when a site key is configured. */
function Turnstile({ siteKey, onToken }: { siteKey: string | null | undefined; onToken: (t: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!siteKey || !ref.current) return;
    const el = ref.current;
    const render = () => (window as any).turnstile?.render(el, { sitekey: siteKey, callback: onToken, 'expired-callback': () => onToken('') });
    if ((window as any).turnstile) render();
    else {
      const s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      s.async = true; s.onload = render;
      document.head.appendChild(s);
    }
  }, [siteKey, onToken]);
  return siteKey ? <div ref={ref} className="min-h-[65px]" /> : null;
}

const safeNext = (n: string | null) => (n && n.startsWith('/') && !n.startsWith('//') ? n : '/app');

export function Login() {
  const { me, refresh } = useAuth();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const [email, setEmail] = useState(''), [password, setPassword] = useState('');
  const invite = sp.get('invite') ?? undefined;
  const m = useMutation({
    mutationFn: () => api.post('/auth/login', { email, password, invite_token: invite }),
    onSuccess: async () => { await refresh(); nav(safeNext(sp.get('next')), { replace: true }); },
  });
  if (me?.user && !m.isPending) return <Navigate to={safeNext(sp.get('next'))} replace />;
  return (
    <AuthLayout title="Welcome back" subtitle="Sign in to send and manage jobs." footer={<>New to TaskBuzz? <Link to={`/signup${invite ? `?invite=${invite}` : ''}`} className="font-medium text-ink">Create an account</Link></>}>
      <form className="space-y-4" onSubmit={(e: FormEvent) => { e.preventDefault(); m.mutate(); }} noValidate>
        {sp.get('reset') && <Notice tone="green" icon={CheckCircle2}>Password updated. Sign in with your new password.</Notice>}
        {m.error && <ErrorNote error={m.error} />}
        <Field label="Email">{(p) => <Input {...p} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />}</Field>
        <Field label="Password">{(p) => <Input {...p} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
        <Button type="submit" variant="primary" size="lg" block loading={m.isPending}>Sign in</Button>
        <p className="text-center text-sm"><Link to="/forgot-password" className="text-muted">Forgot your password?</Link></p>
      </form>
    </AuthLayout>
  );
}

export function Signup() {
  const { me, refresh } = useAuth();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const invite = sp.get('invite') ?? undefined;
  const [f, setF] = useState({ name: '', email: '', password: '', org_name: '', accept_terms: false });
  const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [tz, setTz] = useState(US_ZONES.some(([z]) => z === browserTz) ? browserTz : browserTz && browserTz !== 'UTC' ? browserTz : 'America/Denver');
  const [token, setToken] = useState('');
  const inv = useQuery({ queryKey: ['invite', invite], queryFn: () => api.get(`/auth/invites/${invite}`), enabled: !!invite, retry: false });
  useEffect(() => { if (inv.data?.email) setF((s) => ({ ...s, email: inv.data.email })); }, [inv.data]);
  const m = useMutation({
    mutationFn: () => api.post('/auth/signup', { ...f, org_name: invite ? undefined : f.org_name, invite_token: invite, turnstile_token: token || undefined, timezone: tz }),
    onSuccess: async () => { await refresh(); nav('/app', { replace: true }); },
  });
  if (me?.user && !m.isPending && !m.isSuccess) return <Navigate to="/app" replace />;
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  // Validation errors come back with the field they belong to; show each beside its field and focus the first.
  const fieldErrors: Record<string, string> = {};
  if (m.error instanceof ApiError && Array.isArray(m.error.details)) for (const d of m.error.details as { path: string; message: string }[]) fieldErrors[d.path] ??= ({ name: 'Your name', org_name: 'Business name', email: 'Email', password: 'Password' }[d.path] ?? 'This') + ' ' + d.message + '.';
  if (m.error instanceof ApiError && m.error.code === 'email_taken') fieldErrors.email = m.error.message;
  const hasFieldErrors = Object.keys(fieldErrors).length > 0;
  useEffect(() => { if (hasFieldErrors) document.querySelector<HTMLElement>('form [aria-invalid="true"]')?.focus(); }, [m.error]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <AuthLayout title={invite && inv.data ? `Join ${inv.data.org_name}` : 'Create your account'} subtitle={invite ? 'Set a password to accept your invitation.' : 'Set up your contractor network in a few minutes.'}
      footer={<>Already have an account? <Link to={`/login${invite ? `?invite=${invite}` : ''}`} className="font-medium text-ink">Sign in</Link></>}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); m.mutate(); }} noValidate>
        {invite && inv.error && <Notice tone="red">This invitation is no longer valid. You can still create your own organization.</Notice>}
        {m.error && !hasFieldErrors && <ErrorNote error={m.error} />}
        <Field label="Your name" error={fieldErrors.name}>{(p) => <Input {...p} autoComplete="name" required value={f.name} onChange={set('name')} autoFocus />}</Field>
        {(!invite || inv.error) && <Field label="Business name" hint="Shown to contractors on job notifications." error={fieldErrors.org_name}>{(p) => <Input {...p} autoComplete="organization" required value={f.org_name} onChange={set('org_name')} placeholder="Summit Realty" />}</Field>}
        {(!invite || inv.error) && <Field label="Time zone" hint="Used for job times, reminders and quiet hours.">{(p) => <Select {...p} value={tz} onChange={(e) => setTz(e.target.value)}>{!US_ZONES.some(([z]) => z === tz) && <option value={tz}>{tz}</option>}{US_ZONES.map(([z, l]) => <option key={z} value={z}>{l}</option>)}</Select>}</Field>}
        <Field label="Work email" error={fieldErrors.email}>{(p) => <Input {...p} type="email" autoComplete="email" required value={f.email} onChange={set('email')} readOnly={!!inv.data} />}</Field>
        <Field label="Password" hint="At least 10 characters." error={fieldErrors.password}>{(p) => <Input {...p} type="password" autoComplete="new-password" required minLength={10} value={f.password} onChange={set('password')} />}</Field>
        <Checkbox checked={f.accept_terms} onChange={(e) => setF((s) => ({ ...s, accept_terms: e.target.checked }))}
          label={<>I agree to the <Link to="/terms" target="_blank" className="font-medium">Terms of Service</Link> and <Link to="/privacy" target="_blank" className="font-medium">Privacy Policy</Link></>} />
        <Turnstile siteKey={me?.config.turnstile_site_key} onToken={setToken} />
        <Button type="submit" variant="primary" size="lg" block loading={m.isPending} disabled={!f.accept_terms}>Create account</Button>
      </form>
    </AuthLayout>
  );
}

export function Forgot() {
  const { me } = useAuth();
  const [email, setEmail] = useState(''), [token, setToken] = useState('');
  const m = useMutation({ mutationFn: () => api.post('/auth/forgot-password', { email, turnstile_token: token || undefined }) });
  return (
    <AuthLayout title="Reset your password" subtitle="We’ll email you a link to choose a new one." footer={<Link to="/login" className="font-medium text-ink">Back to sign in</Link>}>
      {m.isSuccess ? (
        <Notice tone="green" icon={MailCheck}>If an account exists for <strong>{email}</strong>, a reset link is on its way. It expires in one hour.{me?.config.dev_tools && <> In this test environment, sign in and open the dev mailbox to read it.</>}</Notice>
      ) : (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); m.mutate(); }} noValidate>
          {m.error && <ErrorNote error={m.error} />}
          <Field label="Email">{(p) => <Input {...p} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />}</Field>
          <Turnstile siteKey={me?.config.turnstile_site_key} onToken={setToken} />
          <Button type="submit" variant="primary" size="lg" block loading={m.isPending}>Send reset link</Button>
        </form>
      )}
    </AuthLayout>
  );
}

export function Reset() {
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const [password, setPassword] = useState('');
  const m = useMutation({ mutationFn: () => api.post('/auth/reset-password', { token: sp.get('token'), password }), onSuccess: () => nav('/login?reset=1', { replace: true }) });
  return (
    <AuthLayout title="Choose a new password" footer={<Link to="/login" className="font-medium text-ink">Back to sign in</Link>}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); m.mutate(); }} noValidate>
        {m.error && <ErrorNote error={m.error} />}
        <Field label="New password" hint="At least 10 characters. You’ll be signed out on other devices.">{(p) => <Input {...p} type="password" autoComplete="new-password" minLength={10} required value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />}</Field>
        <Button type="submit" variant="primary" size="lg" block loading={m.isPending}>Update password</Button>
      </form>
    </AuthLayout>
  );
}

export function VerifyEmail() {
  const [sp] = useSearchParams();
  const qc = useQueryClient();
  const token = sp.get('token');
  const done = useRef(false);
  const m = useMutation({ mutationFn: () => api.post('/auth/verify-email', { token }), onSuccess: () => qc.invalidateQueries({ queryKey: ['me'] }) });
  useEffect(() => { if (token && !done.current) { done.current = true; m.mutate(); } }, [token]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <AuthLayout title="Confirming your email">
      {m.isPending || m.isIdle ? <BeeLoader label="Confirming" /> : m.isSuccess ? (
        <div className="space-y-4"><Notice tone="green" icon={CheckCircle2}>Your email is {(m.data as any)?.already ? 'already ' : ''}confirmed. You can now send jobs to your contractors.</Notice><Button variant="primary" size="lg" block to="/app">Open TaskBuzz</Button></div>
      ) : (
        <div className="space-y-4"><Notice tone="red">{errorMessage(m.error)}</Notice><Button block to="/app">Open TaskBuzz</Button></div>
      )}
    </AuthLayout>
  );
}

export function Invite() {
  const { token } = useParams();
  const { me, loading, refresh } = useAuth();
  const nav = useNavigate();
  const inv = useQuery({ queryKey: ['invite', token], queryFn: () => api.get(`/auth/invites/${token}`), retry: false });
  const accept = useMutation({ mutationFn: () => api.post(`/auth/invites/${token}/accept`), onSuccess: async () => { await refresh(); nav('/app', { replace: true }); } });
  if (loading || inv.isLoading) return <AuthLayout title="Team invitation"><BeeLoader /></AuthLayout>;
  if (inv.error) return <AuthLayout title="Invitation not found" footer={<Link to="/login" className="font-medium text-ink">Sign in</Link>}><Notice tone="red">{errorMessage(inv.error)}</Notice></AuthLayout>;
  if (!me?.user) return <Navigate to={`/signup?invite=${token}`} replace />;
  return (
    <AuthLayout title={`Join ${inv.data.org_name}`} subtitle={`You’ve been invited as ${inv.data.role === 'admin' ? 'an admin' : inv.data.role === 'viewer' ? 'a view-only member' : 'a team member'}.`}>
      <div className="space-y-4">
        {accept.error && <ErrorNote error={accept.error} />}
        <p className="text-sm text-ink-soft">Signed in as <strong>{me.user.email}</strong>.</p>
        <Button variant="primary" size="lg" block loading={accept.isPending} onClick={() => accept.mutate()}>Accept invitation</Button>
      </div>
    </AuthLayout>
  );
}
