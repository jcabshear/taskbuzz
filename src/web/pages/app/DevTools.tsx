import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, FlaskConical, Mail, Play, Send, Smartphone } from 'lucide-react';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { Navigate, NavLink, Route, Routes } from 'react-router';
import { MESSAGE_KIND_LABELS } from '../../../shared/constants';
import { api, errorMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { formatDateTime, formatPhone, timeAgo } from '../../lib/format';
import { Button, Card, cx, EmptyState, ErrorNote, Input, Notice, PageHeader, Skeleton, SmsBadge, useToast } from '../../ui';

const URL_RE = /(https?:\/\/[^\s]+)/g;
/** Render text with its URLs as links. Local links open in a new tab so the simulator stays put. */
function Linkify({ text, className }: { text: string; className?: string }) {
  return <>{text.split(URL_RE).map((part, i) => {
    if (i % 2 === 0) return <Fragment key={i}>{part}</Fragment>;
    let href = part;
    try { const u = new URL(part); href = u.pathname + u.search; } catch { /* keep as is */ }
    return <a key={i} href={href} target="_blank" rel="noreferrer" className={cx('break-all font-medium underline', className)}>{part}</a>;
  })}</>;
}

function Phone({ phone, name, org, items }: { phone: string; name: string; org: string; items: any[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [text, setText] = useState('');
  const [auto, setAuto] = useState<string | null>(null); // what the contractor's phone would receive back for STOP / START / HELP
  const reply = useMutation({
    mutationFn: (body: string) => api.post('/dev/sms/inbound', { from: phone, body }),
    onSuccess: (d: any, body) => { setText(''); setAuto(d?.reply ?? null); toast(`Simulated reply “${body}”`); qc.invalidateQueries({ queryKey: ['dev-sms'] }); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <section aria-label={`Phone of ${name || 'contractor'}`} className="flex h-[540px] flex-col overflow-hidden rounded-[28px] border-[6px] border-ink bg-surface shadow-md">
      <header className="border-b border-line-soft bg-canvas px-4 py-2.5 text-center"><div className="truncate text-sm font-semibold">{name || 'Unknown contractor'}</div><div className="truncate text-[11px] text-muted">{formatPhone(phone)} · {org}</div></header>
      <div className="scroll-thin flex flex-1 flex-col-reverse gap-2.5 overflow-y-auto px-3 py-3">
        {items.map((m) => {
          const inbound = m.direction === 'inbound';
          const held = m.status === 'queued' && m.send_after > Date.now();
          const notSent = ['skipped', 'canceled', 'failed'].includes(m.status);
          return (
            <div key={m.id} className={cx('flex flex-col', inbound ? 'items-end' : 'items-start')}>
              <div className={cx('max-w-[88%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-[13px] leading-relaxed', inbound ? 'rounded-br-md bg-info text-white' : 'rounded-bl-md bg-line-soft text-ink', (held || notSent) && 'opacity-60')}>
                <Linkify text={m.body} className={inbound ? 'text-white' : 'text-info'} />
              </div>
              {!inbound && m.link && !notSent && <a href={m.link} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 rounded-full bg-honey-400 px-2.5 py-1 text-[11px] font-semibold text-ink no-underline"><ExternalLink className="size-3" aria-hidden />Open as {name.split(' ')[0] || 'contractor'}</a>}
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-muted">
                <span>{inbound ? 'Reply' : MESSAGE_KIND_LABELS[m.kind] ?? m.kind} · {timeAgo(m.created_at)}</span>
                {!inbound && <SmsBadge status={m.status} />}
                {held && <span>held until {formatDateTime(m.send_after)} (quiet hours)</span>}
                {notSent && m.status_detail && <span className="text-danger">{String(m.status_detail).replace(/_/g, ' ')}</span>}
              </div>
            </div>
          );
        })}
      </div>
      <footer className="border-t border-line-soft bg-canvas p-2.5">
        {auto && <p role="status" className="mb-2 rounded-xl rounded-bl-sm bg-line-soft px-3 py-2 text-[12px] leading-snug text-ink"><span className="block text-[10px] font-semibold uppercase tracking-wide text-muted">Automatic reply</span>{auto}</p>}
        <div className="mb-2 flex gap-1.5">{['STOP', 'HELP', 'START'].map((w) => <button key={w} disabled={reply.isPending} onClick={() => reply.mutate(w)} className="flex-1 rounded-full border border-line bg-surface py-1 text-[11px] font-semibold text-ink-soft hover:border-faint disabled:opacity-50">{w}</button>)}</div>
        <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (text.trim()) reply.mutate(text.trim()); }}>
          <Input aria-label={`Reply as ${name}`} placeholder="Reply as contractor" value={text} onChange={(e) => setText(e.target.value)} className="h-9 rounded-full" />
          <Button type="submit" variant="dark" size="sm" icon={Send} aria-label="Send reply" disabled={!text.trim()} loading={reply.isPending} className="size-9 shrink-0 rounded-full px-0" />
        </form>
      </footer>
    </section>
  );
}

function Simulator() {
  const q = useQuery({ queryKey: ['dev-sms'], queryFn: () => api.get('/dev/sms'), refetchInterval: 3000 });
  const phones = useMemo(() => {
    const map = new Map<string, { phone: string; name: string; org: string; items: any[] }>();
    for (const m of q.data?.items ?? []) {
      if (!m.phone) continue;
      const key = `${m.phone}|${m.org_name}`;
      if (!map.has(key)) map.set(key, { phone: m.phone, name: m.contractor_name ?? '', org: m.org_name, items: [] });
      const g = map.get(key)!;
      if (!g.name && m.contractor_name) g.name = m.contractor_name;
      g.items.push(m);
    }
    return [...map.values()];
  }, [q.data]);
  if (q.isLoading) return <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-[540px] rounded-[28px]" />)}</div>;
  if (q.error) return <ErrorNote error={q.error} retry={() => q.refetch()} />;
  if (!phones.length) return <Card><EmptyState icon={Smartphone} title="No simulated texts yet" action={<Button variant="primary" to="/app/jobs/new">Create a job</Button>}>Publish a job to contractors who have given SMS consent and their texts will show up here, each on its own “phone”. Open the link inside a text to see exactly what the contractor sees.</EmptyState></Card>;
  return <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">{phones.map((p) => <Phone key={`${p.phone}${p.org}`} {...p} />)}</div>;
}

function Mailbox() {
  const { me } = useAuth();
  const q = useQuery({ queryKey: ['dev-emails'], queryFn: () => api.get('/dev/emails'), refetchInterval: 5000 });
  const [open, setOpen] = useState<string | null>(null);
  if (q.isLoading) return <Skeleton className="h-64 rounded-lg" />;
  if (q.error) return <ErrorNote error={q.error} retry={() => q.refetch()} />;
  if (!q.data.items.length) return <Card><EmptyState icon={Mail} title="No emails yet">Emails TaskBuzz would send to <strong>{me?.user?.email}</strong> (confirmation links, alerts, password resets) appear here.</EmptyState></Card>;
  const current = open ?? q.data.items[0].id;
  return (
    <Card pad={false}>
      <ul className="divide-y divide-line-soft">{q.data.items.map((e: any) => (
        <li key={e.id}>
          <button onClick={() => setOpen(e.id)} aria-expanded={current === e.id} className="flex w-full items-baseline justify-between gap-3 px-4 py-3 text-left hover:bg-line-soft"><span className="min-w-0 truncate text-sm font-medium">{e.subject}</span><span className="shrink-0 text-xs text-muted">{timeAgo(e.created_at)}</span></button>
          {current === e.id && <div className="whitespace-pre-wrap break-words border-t border-line-soft bg-canvas px-4 py-3 text-sm leading-relaxed text-ink-soft"><Linkify text={e.body} className="text-info" /></div>}
        </li>
      ))}</ul>
    </Card>
  );
}

export default function DevTools() {
  const { me } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const cron = useMutation({
    mutationFn: () => api.post('/dev/cron'),
    onSuccess: (d) => { toast(`Scheduler ran: ${d.tasks ?? 0} tasks, ${d.outbox ?? 0} texts released, ${d.expire ?? 0} jobs expired`); qc.invalidateQueries(); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  if (me && !me.config.dev_tools) return <Navigate to="/app" replace />;
  const tab = ({ isActive }: { isActive: boolean }): string => cx('-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium no-underline', isActive ? 'border-honey-400 text-ink' : 'border-transparent text-muted hover:text-ink');
  const T = ({ to, end, children }: { to: string; end?: boolean; children: ReactNode }) => <NavLink to={to} end={end} className={tab}>{children}</NavLink>;
  return (
    <>
      <PageHeader title="Developer tools" description="Exercise the whole product without sending anything." actions={<Button icon={Play} loading={cron.isPending} onClick={() => cron.mutate()}>Run scheduler now</Button>} />
      <div className="mb-4"><Notice tone="honey" icon={FlaskConical}><strong>Test mode.</strong> Nothing on this page reaches a real phone or inbox. Texts are simulated by the mock SMS adapter and emails are stored here instead of being sent. These tools do not exist in production.</Notice></div>
      <div className="mb-5 flex gap-1 border-b border-line"><T to="/app/dev" end><Smartphone className="size-4" aria-hidden />Phone simulator</T><T to="/app/dev/mailbox"><Mail className="size-4" aria-hidden />Mailbox</T></div>
      <Routes>
        <Route index element={me?.config.sms_provider === 'mock' ? <Simulator /> : <Notice tone="blue">The phone simulator is only available with the mock SMS adapter.</Notice>} />
        <Route path="mailbox" element={<Mailbox />} />
        <Route path="*" element={<Navigate to="/app/dev" replace />} />
      </Routes>
    </>
  );
}
