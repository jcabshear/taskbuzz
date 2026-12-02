import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CalendarClock, CalendarPlus, Check, CircleDollarSign, Clock, FileText, Hourglass, KeyRound, MapPin, Navigation, Paperclip, Phone, ShieldCheck, Users, Wrench } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useParams } from 'react-router';
import { formatComp, formatDuration, formatMoney, readableOn } from '../../../shared/constants';
import { api, ApiError, errorMessage } from '../../lib/api';
import { BeeLoader, BeeMark, Button, cx, Field, Input, Modal, Textarea } from '../../ui';

interface JobView {
  state: 'open' | 'accepted' | 'needs_reconfirmation' | 'filled' | 'canceled' | 'expired' | 'completed' | 'unavailable';
  actions: string[];
  org: { name: string; accent_color: string; logo_url: string | null; contact_phone?: string | null; contact_email?: string | null };
  contractor?: { first_name: string };
  my_response?: { status: string; quote_amount_cents: number | null; quote_note: string | null };
  job?: {
    title: string; description: string; city: string; region: string; when_text: string; schedule_type: string; duration_minutes: number | null; comp_type: string; comp_amount_cents: number | null;
    urgency: string; required_specialties: string; special_instructions: string; mode: string; positions_needed: number; positions_left: number; response_deadline_at: number | null; allow_backups: boolean;
    attachments: { id: string; filename: string; content_type: string; size: number }[];
  };
  changes?: { label: string; from: string; to: string }[];
  assigned_details?: { address_line: string; postal_code: string; access_instructions: string } | null;
  profile_url?: string;
}

/** Organisation-branded frame shared by every state of the page. */
function Frame({ org, children, footer, pad, subtitle }: { org?: JobView['org']; children: ReactNode; footer?: ReactNode; pad?: boolean; subtitle?: string }) {
  const accent = org?.accent_color ?? '#F5B82E';
  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <header className="border-b border-black/5" style={{ background: accent, color: readableOn(accent) }}>
        <div className="mx-auto flex max-w-lg items-center gap-3 px-5 py-3.5">
          {org?.logo_url ? <img src={org.logo_url} alt="" className="size-9 rounded-md bg-white object-contain p-0.5" /> : org ? <span aria-hidden className="flex size-9 items-center justify-center rounded-md bg-white/85 text-sm font-bold text-ink">{org.name[0]?.toUpperCase()}</span> : null}
          <div className="min-w-0">
            <p className="truncate text-[15px] font-semibold leading-tight">{org?.name ?? 'TaskBuzz'}</p>
            <p className="text-xs leading-tight opacity-75">{subtitle ?? 'Job opportunity'}</p>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-lg flex-1 px-4 pb-8 pt-5">{children}</main>
      {footer}
      <footer className={cx('mx-auto flex max-w-lg items-center justify-center gap-1.5 px-4 text-xs text-faint', pad ? 'pb-48' : 'pb-6')}><BeeMark size={14} /> Sent with TaskBuzz · <a href="/sms-terms" className="inline-block py-2 text-muted">SMS terms</a> · <a href="/privacy" className="inline-block py-2 text-muted">Privacy</a></footer>
    </div>
  );
}

function Fact({ icon: Icon, label, children }: { icon: typeof Clock; label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 py-3">
      <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-line-soft text-ink-soft"><Icon className="size-4" aria-hidden /></span>
      <div className="min-w-0"><dt className="text-xs text-muted">{label}</dt><dd className="text-[15px] font-medium text-ink">{children}</dd></div>
    </div>
  );
}

/** Animated confirmation: the tick draws itself inside a honeycomb cell. Static under reduced motion. */
function SuccessMark({ tone = 'success' }: { tone?: 'success' | 'neutral' }) {
  return (
    <div className="relative mx-auto flex size-20 items-center justify-center">
      <span className="absolute inset-0 rounded-full bg-success/15" style={{ animation: 'var(--animate-ping-slow)' }} aria-hidden />
      <svg viewBox="0 0 80 80" className="relative size-20 animate-pop" aria-hidden>
        <path d="M40 4 71 22v36L40 76 9 58V22z" fill={tone === 'success' ? '#15803D' : '#3F3F46'} stroke={tone === 'success' ? '#15803D' : '#3F3F46'} strokeWidth="5" strokeLinejoin="round" />
        <path d="M26 41.5 36 51l19-21" fill="none" stroke="#fff" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="46" strokeDashoffset="46" style={{ animation: 'draw 0.45s 0.25s ease-out forwards' }} />
      </svg>
    </div>
  );
}

function StatusPanel({ icon, title, children, tone = 'neutral' }: { icon?: ReactNode; title: string; children?: ReactNode; tone?: 'neutral' | 'success' | 'warn' }) {
  const t = { neutral: 'border-line bg-surface', success: 'border-success/25 bg-success-soft', warn: 'border-honey-300 bg-honey-50' }[tone];
  return (
    <section className={cx('animate-rise rounded-xl border px-5 py-6 text-center shadow-xs', t)} aria-live="polite">
      {icon && <div className="mb-3">{icon}</div>}
      <h2 className="text-lg font-semibold">{title}</h2>
      {children && <div className="mt-1.5 text-sm text-ink-soft">{children}</div>}
    </section>
  );
}

function icsDownload(job: NonNullable<JobView['job']>, org: string, address: string) {
  // Best-effort calendar entry from the human-readable schedule; the page stays the source of truth.
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//TaskBuzz//EN', 'BEGIN:VEVENT', `UID:${crypto.randomUUID()}@taskbuzz.app`, `SUMMARY:${job.title} — ${org}`, `DESCRIPTION:${job.when_text}. Open your TaskBuzz link for details.`, `LOCATION:${address}`, `URL:${location.href}`, 'END:VEVENT', 'END:VCALENDAR'];
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/calendar' }));
  a.download = 'job.ics';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export default function JobPage() {
  const { token } = useParams();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState<null | 'accept' | 'decline' | 'withdraw' | 'quote'>(null);
  const [quote, setQuote] = useState({ amount: '', note: '' });
  const [flash, setFlash] = useState<string | null>(null);
  const [justAccepted, setJustAccepted] = useState(false);

  const q = useQuery({
    queryKey: ['public-job', token],
    queryFn: () => api.get<JobView>(`/public/job/${token}`),
    retry: false,
    // While the job is open, keep availability honest: someone else may take it.
    refetchInterval: (query) => (query.state.data?.state === 'open' ? 8000 : false),
  });
  // When the state changes because of something the contractor did, move focus to the result panel.
  const resultRef = useRef<HTMLDivElement>(null);
  const lastState = useRef<string | undefined>(undefined);
  useEffect(() => {
    const st = q.data ? `${q.data.state}:${q.data.my_response?.status}` : undefined;
    if (lastState.current && st && st !== lastState.current) resultRef.current?.focus({ preventScroll: false });
    lastState.current = st;
  }, [q.data]);
  useEffect(() => { document.title = q.data?.job ? `${q.data.job.title} · ${q.data.org.name}` : 'Job opportunity'; }, [q.data]);

  // The only thing that changes job state is this explicit POST, triggered by a deliberate tap.
  const act = useMutation({
    mutationFn: (v: { action: string; amount_cents?: number; note?: string }) => api.post<{ ok: boolean; outcome: string; message: string }>(`/public/job/${token}/respond`, v),
    onSuccess: (res, v) => { setConfirm(null); setFlash(v.action === 'withdraw' || v.action === 'reconfirm' ? res.message : null); if (v.action === 'accept') setJustAccepted(true); },
    // 409 = the job changed under them (someone else got it, it was canceled…). The refreshed page explains; no generic error.
    onError: (e) => { setConfirm(null); setFlash(e instanceof ApiError && e.status === 409 ? null : errorMessage(e)); },
    onSettled: () => qc.invalidateQueries({ queryKey: ['public-job', token] }),
  });

  if (q.isLoading) return <Frame><div className="flex min-h-[50dvh] items-center justify-center"><BeeLoader label="Loading job" /></div></Frame>;
  if (q.error || !q.data) {
    const notFound = q.error instanceof ApiError && q.error.status === 404;
    return (
      <Frame>
        <StatusPanel icon={<AlertTriangle className="mx-auto size-9 text-muted" aria-hidden />} title={notFound ? 'This link isn’t valid' : 'We couldn’t load this job'}>
          {notFound ? 'Check that you opened the full link from your text message.' : <>{errorMessage(q.error)} <button className="font-medium underline" onClick={() => q.refetch()}>Try again</button></>}
        </StatusPanel>
      </Frame>
    );
  }
  const d = q.data;
  if (d.state === 'unavailable' || !d.job) {
    return <Frame org={d.org}><StatusPanel icon={<Hourglass className="mx-auto size-9 text-muted" aria-hidden />} title="This link has expired">Job links stop working after a while. If {d.org.name} sends you another job, you’ll get a new link by text.</StatusPanel></Frame>;
  }
  const job = d.job;
  const has = (a: string) => d.actions.includes(a);
  const mine = d.state === 'accepted' || d.state === 'needs_reconfirmation' || d.state === 'completed';
  const address = d.assigned_details ? [d.assigned_details.address_line, job.city, job.region, d.assigned_details.postal_code].filter(Boolean).join(', ') : '';
  const accent = d.org.accent_color, onAccent = readableOn(accent);
  const busy = act.isPending;

  const banner = (() => {
    switch (d.state) {
      case 'accepted':
        return (
          <StatusPanel tone="success" icon={<SuccessMark />} title={justAccepted ? `It’s yours${d.contractor?.first_name ? `, ${d.contractor.first_name}` : ''}!` : 'You have this job'}>
            {justAccepted ? `${d.org.name} has been notified and a confirmation text is on its way. ` : ''}{d.assigned_details?.address_line ? 'The address is below.' : `${d.org.name} hasn’t added the street address yet — they’ll send it to you, or you can call them.`}
          </StatusPanel>
        );
      case 'needs_reconfirmation':
        return <StatusPanel tone="warn" icon={<CalendarClock className="mx-auto size-9 text-honey-700" aria-hidden />} title="The details changed">{d.org.name} updated this job. Please check and confirm you can still do it.
          {!!d.changes?.length && <ul className="mt-3 space-y-2 text-left">{d.changes.map((c) => <li key={c.label} className="rounded-md bg-white/70 px-3 py-2"><span className="block text-xs font-medium uppercase tracking-wide text-honey-800">{c.label} changed</span><span className="block text-sm text-muted line-through">{c.from}</span><span className="block text-[15px] font-semibold text-ink">{c.to}</span></li>)}</ul>}</StatusPanel>;
      case 'completed':
        return <StatusPanel icon={<SuccessMark tone="neutral" />} title="Job completed">Thanks for your work on this one.</StatusPanel>;
      case 'filled':
        return (
          <StatusPanel icon={<Users className="mx-auto size-9 text-muted" aria-hidden />} title="This job has been filled">
            {job.mode === 'manual' ? `${d.org.name} chose another contractor for this one. ` : 'Another contractor accepted it first. '}{d.my_response?.status === 'backup' ? <strong className="font-semibold text-ink">You’re on the backup list — we’ll text you if it opens up.</strong> : has('backup') ? 'Want to be first in line if it opens up again?' : 'Thanks for taking a look.'}
          </StatusPanel>
        );
      case 'canceled':
        return <StatusPanel icon={<AlertTriangle className="mx-auto size-9 text-muted" aria-hidden />} title="This job was canceled">{d.org.name} canceled this job. {mine || d.my_response?.status === 'accepted' ? 'You no longer need to attend.' : ''}</StatusPanel>;
      case 'expired':
        return <StatusPanel icon={<Hourglass className="mx-auto size-9 text-muted" aria-hidden />} title="This job is no longer available">The response window has closed.</StatusPanel>;
      default:
        if (d.my_response?.status === 'withdrawn') return <StatusPanel title="You gave up this job">{d.org.name} has been told. It’s open again — if things change you can still take it back while it’s available.</StatusPanel>;
        if (d.my_response?.status === 'declined') return <StatusPanel title="You declined this job">Changed your mind? You can still accept while it’s open.</StatusPanel>;
        if (d.my_response?.status === 'interested') return <StatusPanel tone="success" icon={<Check className="mx-auto size-8 text-success" aria-hidden />} title="You’re marked as interested">{d.org.name} will be in touch if you’re selected.</StatusPanel>;
        if (d.my_response?.status === 'quote_submitted') return <StatusPanel tone="success" icon={<Check className="mx-auto size-8 text-success" aria-hidden />} title={`Quote sent: ${formatMoney(d.my_response.quote_amount_cents)}`}>{d.org.name} will be in touch if you’re selected. You can send an updated quote below.</StatusPanel>;
        return null;
    }
  })();

  // ── Action bar: big, thumb-reachable, one clear primary ──
  const primaryStyle = { background: accent, color: onAccent, borderColor: 'rgba(0,0,0,0.08)' };
  const actions = (
    <div role="region" aria-label="Respond to this job" className="safe-b fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface shadow-[0_-8px_24px_-12px_rgb(24_24_27/0.12)]">
      <div className="mx-auto flex max-w-lg flex-col gap-2 px-4 py-3">
        {has('accept') && <Button size="lg" block style={primaryStyle} className="h-14 text-base font-semibold shadow-sm" onClick={() => setConfirm('accept')} disabled={busy}>Accept job</Button>}
        {has('reconfirm') && <Button size="lg" block style={primaryStyle} className="h-14 text-base font-semibold" loading={busy} onClick={() => act.mutate({ action: 'reconfirm' })}>Confirm — I can still do it</Button>}
        {has('quote') && job.comp_type === 'quote' && <Button size="lg" block style={primaryStyle} className="h-14 text-base font-semibold" onClick={() => setConfirm('quote')} disabled={busy}>{d.my_response?.status === 'quote_submitted' ? 'Update my quote' : 'Send a quote'}</Button>}
        {has('interested') && d.my_response?.status !== 'interested' && <Button size="lg" block style={job.comp_type === 'quote' ? undefined : primaryStyle} className={cx('text-base font-semibold', job.comp_type !== 'quote' && 'h-14')} loading={busy} onClick={() => act.mutate({ action: 'interested' })}>I’m interested</Button>}
        {has('quote') && job.comp_type !== 'quote' && <Button size="lg" block onClick={() => setConfirm('quote')} disabled={busy}>Send a quote instead</Button>}
        {has('backup') && <Button size="lg" block variant="dark" className="h-14 text-base font-semibold" loading={busy} onClick={() => act.mutate({ action: 'backup' })}>Join the backup list</Button>}
        {has('decline') && d.my_response?.status !== 'declined' && <Button size="lg" block variant="ghost" onClick={() => setConfirm('decline')} disabled={busy}>{has('accept') ? 'Decline' : 'Not interested'}</Button>}
      </div>
    </div>
  );
  const barActions = d.actions.filter((a) => a !== 'withdraw' && a !== 'leave_backup');

  return (
    <Frame org={d.org} footer={barActions.length ? actions : null} pad={barActions.length > 0} subtitle={mine ? 'Your job' : undefined}>
      <div className="space-y-4">
        <div ref={resultRef} tabIndex={-1} className="outline-none">{banner}</div>
        {flash && !['accepted'].includes(d.state) && <p role="status" className="animate-rise rounded-lg bg-ink px-4 py-3 text-center text-sm font-medium text-white">{flash}</p>}

        <article className="rounded-xl border border-line bg-surface shadow-xs">
          <div className="border-b border-line-soft px-5 pb-4 pt-5">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              {job.urgency === 'urgent' && <span className="rounded-full bg-danger-soft px-2.5 py-0.5 text-xs font-semibold text-danger">Urgent</span>}
              {d.state === 'open' && job.positions_needed > 1 && <span className="rounded-full bg-honey-100 px-2.5 py-0.5 text-xs font-semibold text-honey-800">{job.positions_needed} people needed · {job.positions_left} still open</span>}
              {d.state === 'open' && job.positions_needed === 1 && job.mode !== 'manual' && <span className="rounded-full bg-honey-100 px-2.5 py-0.5 text-xs font-semibold text-honey-800">{job.mode === 'direct' ? 'Offered to you' : 'Available — first to accept'}</span>}
              {d.state === 'open' && job.mode === 'manual' && <span className="rounded-full bg-info-soft px-2.5 py-0.5 text-xs font-semibold text-info">{d.org.name} will choose</span>}
            </div>
            <h1 className="text-[22px] leading-tight">{job.title}</h1>
          </div>

          <dl className="divide-y divide-line-soft px-5">
            <Fact icon={Clock} label="When">{job.when_text}{job.duration_minutes ? <span className="font-normal text-muted"> · about {formatDuration(job.duration_minutes)}</span> : null}</Fact>
            {mine && d.assigned_details?.address_line ? (
              <Fact icon={MapPin} label="Address">
                {address}
                <a href={`https://maps.apple.com/?q=${encodeURIComponent(address)}`} rel="noreferrer noopener" target="_blank" className="mt-2 flex h-11 w-fit items-center gap-2 rounded-md border border-line px-3.5 text-sm font-medium text-ink no-underline shadow-xs"><Navigation className="size-4" aria-hidden />Open in Maps</a>
              </Fact>
            ) : (
              (job.city || job.region) && <Fact icon={MapPin} label="Where">{[job.city, job.region].filter(Boolean).join(', ')}{!mine && <span className="block text-xs font-normal text-muted">The exact address is shared once you have the job.</span>}</Fact>
            )}
            <Fact icon={CircleDollarSign} label="Pay">{formatComp(job.comp_type, job.comp_amount_cents)}</Fact>
            {job.required_specialties && <Fact icon={Wrench} label="Required">{job.required_specialties}</Fact>}
            {mine && d.assigned_details?.access_instructions && <Fact icon={KeyRound} label="Access">{d.assigned_details.access_instructions}</Fact>}
            {job.response_deadline_at && d.state === 'open' && <Fact icon={Hourglass} label="Respond by">{new Date(job.response_deadline_at).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</Fact>}
          </dl>

          {(job.description || job.special_instructions) && (
            <div className="space-y-4 border-t border-line-soft px-5 py-4">
              {job.description && <div><h2 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">Details</h2><p className="whitespace-pre-line text-[15px] text-ink-soft">{job.description}</p></div>}
              {job.special_instructions && <div><h2 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">Special instructions</h2><p className="whitespace-pre-line text-[15px] text-ink-soft">{job.special_instructions}</p></div>}
            </div>
          )}

          {job.attachments.length > 0 && (
            <div className="border-t border-line-soft px-5 py-4">
              <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Attachments</h2>
              <ul className="space-y-2">
                {job.attachments.map((a) => (
                  <li key={a.id}><a href={`/api/public/job/${token}/attachments/${a.id}`} target="_blank" rel="noreferrer noopener" className="flex min-h-11 items-center gap-2.5 rounded-md border border-line px-3 text-sm font-medium text-ink no-underline">{a.content_type.startsWith('image/') ? <Paperclip className="size-4 text-muted" aria-hidden /> : <FileText className="size-4 text-muted" aria-hidden />}<span className="min-w-0 flex-1 truncate">{a.filename}</span></a></li>
                ))}
              </ul>
            </div>
          )}
        </article>

        {mine && d.state !== 'completed' && (
          <div className="grid grid-cols-2 gap-2">
            <Button size="lg" icon={CalendarPlus} onClick={() => icsDownload(job, d.org.name, address)}>Add to calendar</Button>
            {d.org.contact_phone ? <a href={`tel:${d.org.contact_phone}`} className="inline-flex h-12 items-center justify-center gap-2 rounded-lg border border-line bg-surface px-4 text-[15px] font-medium text-ink no-underline shadow-xs"><Phone className="size-4" aria-hidden />Call the office</a> : <span />}
          </div>
        )}

        {has('leave_backup') && <p className="text-center"><button type="button" className="min-h-11 px-3 text-sm font-medium text-muted underline underline-offset-2 hover:text-ink" onClick={() => act.mutate({ action: 'leave_backup' })} disabled={busy}>Take me off the backup list</button></p>}
        {has('withdraw') && <p className="text-center"><button type="button" className="min-h-11 px-3 text-sm font-medium text-muted underline underline-offset-2 hover:text-danger" onClick={() => setConfirm('withdraw')} disabled={busy}>I can no longer do this job</button></p>}

        <p className="flex items-start gap-2 px-1 text-xs text-muted"><ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />This is your personal link — please don’t forward it. {d.profile_url && <a href={d.profile_url} className="font-medium text-ink-soft">Update your profile or text preferences</a>}</p>
      </div>

      {/* Deliberate confirmation steps */}
      <Modal open={confirm === 'accept'} onClose={() => setConfirm(null)} title="Accept this job?" size="sm"
        footer={<><Button size="lg" onClick={() => setConfirm(null)}>Not yet</Button><Button size="lg" style={primaryStyle} className="font-semibold" loading={busy} onClick={() => act.mutate({ action: 'accept' })} data-autofocus>Yes, accept</Button></>}>
        <p className="text-[15px] text-ink-soft"><strong className="text-ink">{job.title}</strong><br />{job.when_text}<br />{formatComp(job.comp_type, job.comp_amount_cents)}</p>
        <p className="mt-3 text-sm text-muted">By accepting you’re committing to this job with {d.org.name}.</p>
      </Modal>
      <Modal open={confirm === 'decline'} onClose={() => setConfirm(null)} title="Decline this job?" size="sm"
        footer={<><Button size="lg" onClick={() => setConfirm(null)}>Go back</Button><Button size="lg" variant="dark" loading={busy} onClick={() => act.mutate({ action: 'decline' })}>Decline</Button></>}>
        <p className="text-sm text-ink-soft">No problem — letting {d.org.name} know helps them plan. It won’t count against you.</p>
      </Modal>
      <Modal open={confirm === 'withdraw'} onClose={() => setConfirm(null)} title="Give up this job?" size="sm"
        footer={<><Button size="lg" onClick={() => setConfirm(null)}>Keep the job</Button><Button size="lg" variant="danger" loading={busy} onClick={() => act.mutate({ action: 'withdraw' })}>I can’t do it</Button></>}>
        <p className="text-sm text-ink-soft">{d.org.name} will be told right away so they can find someone else. Please only do this if you really can’t make it.</p>
      </Modal>
      <Modal open={confirm === 'quote'} onClose={() => setConfirm(null)} title="Send a quote" size="sm"
        footer={<><Button size="lg" onClick={() => setConfirm(null)}>Cancel</Button><Button size="lg" style={primaryStyle} className="font-semibold" loading={busy} disabled={!(Number(quote.amount) > 0)} onClick={() => act.mutate({ action: 'quote', amount_cents: Math.round(Number(quote.amount) * 100), note: quote.note })}>Send quote</Button></>}>
        <div className="space-y-4">
          <Field label="Your price (USD)">{(p) => <div className="relative"><span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted">$</span><Input {...p} inputMode="decimal" className="pl-7 text-lg" placeholder="0" value={quote.amount} onChange={(e) => setQuote((s) => ({ ...s, amount: e.target.value.replace(/[^\d.]/g, '') }))} data-autofocus /></div>}</Field>
          <Field label="Note" optional>{(p) => <Textarea {...p} maxLength={500} placeholder="What’s included, availability…" value={quote.note} onChange={(e) => setQuote((s) => ({ ...s, note: e.target.value }))} />}</Field>
        </div>
      </Modal>
    </Frame>
  );
}
