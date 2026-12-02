import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Ban, MessageSquare, Search, Send } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { MESSAGE_KIND_LABELS, smsSegments } from '../../../shared/constants';
import { api, errorMessage, qs } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { formatDateTime, formatPhone, timeAgo } from '../../lib/format';
import { Avatar, Badge, Button, Card, cx, EmptyState, ErrorNote, Input, Notice, PageHeader, Pagination, Select, SkeletonRows, SmsBadge, Tabs, Textarea, useToast } from '../../ui';

const DETAIL: Record<string, string> = {
  no_consent: 'Not sent: no SMS consent', opted_out: 'Not sent: opted out', contractor_archived: 'Not sent: contractor archived', phone_changed: 'Not sent: phone number changed',
  organization_inactive: 'Not sent: organization inactive', job_canceled: 'Job canceled before sending', job_expired: 'Job expired before sending', job_assigned: 'Job was filled before sending', invitation_revoked: 'Invitation revoked',
};
const detail = (m: any) => (m.status_detail && DETAIL[m.status_detail]) || (m.error_code ? `Carrier error ${m.error_code}` : ['failed', 'skipped', 'canceled', 'undelivered'].includes(m.status) ? m.status_detail : null);
const SYSTEM = new Set(['opt_out', 'opt_in', 'help']);

function Thread({ id, onBack }: { id: string; onBack: () => void }) {
  const { me, can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [body, setBody] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const q = useQuery({ queryKey: ['thread', id], queryFn: () => api.get(`/messages/thread/${id}`), refetchInterval: 8000 });
  const send = useMutation({
    mutationFn: () => api.post(`/messages/thread/${id}`, { body: body.trim() }),
    onSuccess: () => { setBody(''); qc.invalidateQueries({ queryKey: ['thread', id] }); qc.invalidateQueries({ queryKey: ['conversations'] }); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const n = q.data?.messages.length ?? 0;
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [n, id]);
  const c = q.data?.contractor;
  const final = `TaskBuzz: ${me?.org?.name ?? ''}: ${body.trim()}`;
  const seg = smsSegments(final);
  const hasLink = /https?:\/\//i.test(body);
  const why = !c ? '' : c.archived_at ? 'This contractor is archived.' : !c.phone ? 'This contractor has no mobile number.' : c.suppressed || c.sms_consent === 'revoked' ? 'This contractor opted out of text messages. Only they can opt back in (by texting START or from their profile link).' : c.sms_consent !== 'granted' ? 'This contractor has not given SMS consent yet. Share their onboarding link first.' : '';

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-3 border-b border-line-soft px-3 py-2.5 sm:px-4">
        <button onClick={onBack} aria-label="Back to conversations" className="-ml-1 inline-flex size-9 items-center justify-center rounded-md text-muted hover:bg-line-soft md:hidden"><ArrowLeft className="size-5" aria-hidden /></button>
        {c ? <><Avatar name={c.name || '?'} size={34} /><div className="min-w-0 flex-1"><Link to={`/app/contractors/${c.id}`} className="block truncate font-semibold text-ink no-underline hover:underline">{c.name || 'Contractor'}</Link><span className="block truncate text-xs text-muted">{[c.company, formatPhone(c.phone)].filter(Boolean).join(' · ')}</span></div>{!c.can_text && <Badge tone="amber">Can’t text</Badge>}</> : <div className="h-9" />}
      </div>
      <div className="scroll-thin min-h-0 flex-1 space-y-3 overflow-y-auto bg-canvas px-3 py-4 sm:px-5" aria-live="polite">
        {q.isLoading && <SkeletonRows rows={4} />}
        {q.error && <ErrorNote error={q.error} retry={() => q.refetch()} />}
        {q.data && n === 0 && <p className="py-10 text-center text-sm text-muted">No messages with this contractor yet.</p>}
        {q.data?.messages.map((m: any) => {
          if (SYSTEM.has(m.kind)) return <p key={m.id} className="text-center text-xs text-muted"><span className="rounded-full bg-line-soft px-2.5 py-1">{m.kind === 'opt_out' ? 'Opted out of texts' : m.kind === 'opt_in' && m.direction === 'inbound' ? 'Opted back in' : m.kind === 'opt_in' ? 'Opt-in confirmation sent' : 'Asked for HELP'} · “{m.body.length > 40 ? `${m.body.slice(0, 40)}…` : m.body}” · {formatDateTime(m.created_at)}</span></p>;
          const out = m.direction === 'outbound', d = detail(m);
          return (
            <div key={m.id} className={cx('flex', out ? 'justify-end' : 'justify-start')}>
              <div className="max-w-[85%] sm:max-w-[70%]">
                <div className={cx('whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-sm leading-relaxed', out ? 'rounded-br-md bg-ink text-white' : 'rounded-bl-md border border-line bg-surface text-ink')}>{m.body}</div>
                <div className={cx('mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted', out && 'justify-end')}>
                  {out && <span>{MESSAGE_KIND_LABELS[m.kind] ?? m.kind}{m.sent_by ? ` · ${m.sent_by}` : ''}</span>}
                  {m.job_id && <Link to={`/app/jobs/${m.job_id}`} className="text-muted underline">{m.job_title ?? 'Job'}</Link>}
                  <span>{formatDateTime(m.created_at)}</span>
                  {out && <SmsBadge status={m.status} />}
                </div>
                {d && <p className={cx('mt-0.5 text-[11px] text-danger', out && 'text-right')}>{d}</p>}
              </div>
            </div>
          );
        })}
        <div ref={end} />
      </div>
      <div className="safe-b border-t border-line-soft p-3 sm:p-4">
        {c && !c.can_text ? <Notice tone="honey" icon={Ban}>{why}</Notice> : !can('messages.send') ? <Notice tone="honey">You have view-only access and can’t send messages.</Notice> : (
          <form onSubmit={(e) => { e.preventDefault(); if (body.trim() && !hasLink) send.mutate(); }}>
            <div className="flex items-end gap-2">
              <Textarea aria-label="Message" rows={2} maxLength={480} value={body} onChange={(e) => setBody(e.target.value)} placeholder={`Text ${c?.name?.split(' ')[0] ?? 'contractor'}…`}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && body.trim() && !hasLink) send.mutate(); }} className="resize-none" />
              <Button type="submit" variant="primary" icon={Send} loading={send.isPending} disabled={!body.trim() || hasLink || !me?.user?.email_verified}>Send</Button>
            </div>
            <p className={cx('mt-1.5 text-xs', hasLink ? 'text-danger' : 'text-muted')}>
              {body.length >= 480 ? 'You’ve reached the 480-character limit — anything typed or pasted beyond it was not kept.' : hasLink ? 'Links can’t be included in messages.' : !me?.user?.email_verified ? 'Confirm your email address before texting contractors.' : <>Sent as “TaskBuzz: {me?.org?.name}: …” · <span className="tabular">{seg.length} characters · {seg.segments} segment{seg.segments === 1 ? '' : 's'}</span> · Links can’t be sent</>}
            </p>
          </form>
        )}
      </div>
    </div>
  );
}

function Inbox() {
  const [sp, setSp] = useSearchParams();
  const selected = sp.get('contractor');
  const [search, setSearch] = useState('');
  const q = useQuery({ queryKey: ['conversations'], queryFn: () => api.get<any[]>('/messages/conversations'), refetchInterval: 15_000 });
  const list = useMemo(() => (q.data ?? []).filter((c) => `${c.name} ${c.company}`.toLowerCase().includes(search.toLowerCase())), [q.data, search]);
  const pick = (id: string | null) => { const n = new URLSearchParams(sp); if (id) n.set('contractor', id); else n.delete('contractor'); setSp(n, { replace: !id }); };
  return (
    <Card pad={false} className="flex h-[calc(100dvh-22rem)] min-h-[380px] overflow-hidden md:h-[calc(100dvh-12.5rem)] md:min-h-[440px]">
      <div className={cx('w-full flex-col border-line-soft md:flex md:w-80 md:shrink-0 md:border-r', selected ? 'hidden' : 'flex')}>
        <div className="relative border-b border-line-soft p-3"><Search className="pointer-events-none absolute left-6 top-1/2 size-4 -translate-y-1/2 text-faint" aria-hidden /><Input aria-label="Search conversations" placeholder="Search by name" className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
          {q.isLoading && <SkeletonRows rows={6} />}
          {q.error && <div className="p-3"><ErrorNote error={q.error} retry={() => q.refetch()} /></div>}
          {q.data && list.length === 0 && <EmptyState icon={MessageSquare} title={search ? 'No matches' : 'No conversations yet'}>{search ? 'Try a different name.' : 'Texts you send and contractor replies will appear here.'}</EmptyState>}
          <ul>{list.map((c) => (
            <li key={c.contractor_id}>
              <button onClick={() => pick(c.contractor_id)} aria-current={selected === c.contractor_id || undefined}
                className={cx('flex w-full items-center gap-3 border-b border-line-soft px-3 py-3 text-left transition-colors', selected === c.contractor_id ? 'bg-honey-50' : 'hover:bg-line-soft')}>
                <Avatar name={c.name || '?'} size={36} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2"><span className={cx('truncate text-sm', c.unanswered ? 'font-semibold' : 'font-medium')}>{c.name || 'Contractor'}</span><span className="shrink-0 text-[11px] text-muted">{timeAgo(c.created_at)}</span></span>
                  <span className="flex items-center gap-2"><span className={cx('min-w-0 flex-1 truncate text-[13px]', c.unanswered ? 'text-ink' : 'text-muted')}>{c.direction === 'outbound' ? 'You: ' : ''}{c.body}</span>
                    {c.unanswered > 0 && <span className="tabular flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-honey-400 px-1.5 text-[11px] font-semibold text-ink" aria-label={`${c.unanswered} unanswered`}>{c.unanswered}</span>}</span>
                </span>
              </button>
            </li>
          ))}</ul>
        </div>
      </div>
      <div className={cx('min-w-0 flex-1 flex-col md:flex', selected ? 'flex' : 'hidden')}>
        {selected ? <Thread key={selected} id={selected} onBack={() => pick(null)} /> : <div className="flex flex-1 items-center justify-center"><EmptyState icon={MessageSquare} title="Select a conversation">Choose a contractor on the left to read and reply.</EmptyState></div>}
      </div>
    </Card>
  );
}

function ActivityLog() {
  const [f, setF] = useState({ direction: '', kind: '', status: '' });
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['messages', f, page], queryFn: () => api.get(`/messages${qs({ ...f, page, page_size: 30 })}`), placeholderData: (p) => p });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { setF((s) => ({ ...s, [k]: e.target.value })); setPage(1); };
  return (
    <Card pad={false}>
      <div className="grid grid-cols-1 gap-2 border-b border-line-soft p-3 sm:grid-cols-3">
        <Select aria-label="Direction" value={f.direction} onChange={set('direction')}><option value="">Sent and received</option><option value="outbound">Sent</option><option value="inbound">Received</option></Select>
        <Select aria-label="Type" value={f.kind} onChange={set('kind')}><option value="">All types</option>{Object.entries(MESSAGE_KIND_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        <Select aria-label="Status" value={f.status} onChange={set('status')}><option value="">Any status</option><option value="problem">Delivery problems</option><option value="delivered">Delivered</option><option value="queued">Queued</option></Select>
      </div>
      {q.isLoading && <SkeletonRows />}
      {q.error && <div className="p-3"><ErrorNote error={q.error} retry={() => q.refetch()} /></div>}
      {q.data && q.data.items.length === 0 && <EmptyState icon={MessageSquare} title="No messages match">Adjust the filters to see more.</EmptyState>}
      {q.data && q.data.items.length > 0 && (
        <ul className="divide-y divide-line-soft">
          {q.data.items.map((m: any) => (
            <li key={m.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-4 py-3">
              <div className="min-w-0 flex-1 basis-64">
                <div className="flex flex-wrap items-center gap-x-2 text-[13px]">
                  <Badge tone={m.direction === 'inbound' ? 'blue' : 'neutral'}>{m.direction === 'inbound' ? 'Received' : 'Sent'}</Badge>
                  <span className="font-medium">{MESSAGE_KIND_LABELS[m.kind] ?? m.kind}</span>
                  {m.contractor_id ? <Link to={`/app/messages?contractor=${m.contractor_id}`} className="text-ink-soft">{m.contractor_name || 'Contractor'}</Link> : <span className="text-muted">Unknown</span>}
                  {m.job_id && <Link to={`/app/jobs/${m.job_id}`} className="truncate text-muted">· {m.job_title}</Link>}
                </div>
                <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-sm text-ink-soft">{m.body}</p>
                {detail(m) && <p className="mt-0.5 text-xs text-danger">{detail(m)}</p>}
              </div>
              <div className="flex shrink-0 items-center gap-2 text-xs text-muted"><span>{formatDateTime(m.created_at)}</span><SmsBadge status={m.status} /></div>
            </li>
          ))}
        </ul>
      )}
      {q.data && <Pagination page={page} pageSize={30} total={q.data.total} onPage={setPage} />}
    </Card>
  );
}

export default function Messages() {
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('view') === 'all' ? 'all' : 'inbox';
  return (
    <>
      <PageHeader title="Messages" description="Operational texts with your contractors. Job notifications are sent from each job." />
      <div className="mb-4"><Tabs value={tab} onChange={(v) => setSp(v === 'all' ? { view: 'all' } : {})} tabs={[{ value: 'inbox', label: 'Conversations' }, { value: 'all', label: 'All activity' }]} /></div>
      {tab === 'inbox' ? <Inbox /> : <ActivityLog />}
    </>
  );
}
