import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveRestore, Ban, CheckCircle2, Copy, Download, FileText, Mail, MessageSquare, Pencil, Send, ShieldCheck, ShieldOff, ShieldQuestion, StickyNote, Star } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { api, ApiError, errorMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { formatDateTime, formatPhone, formatSpan, timeAgo, whenShort } from '../../lib/format';
import { Avatar, Badge, Button, Card, CardHeader, ChipSelect, Confirm, ContractorStatusBadge, EmptyState, ErrorNote, Field, JobStatusBadge, Modal, Notice, PageHeader, ResponseBadge, Skeleton, Stat, Textarea, useCopy, useToast, Input, cx } from '../../ui';
import { ContractorFormModal, useCategories } from './contractors/ContractorForm';

const SOURCE: Record<string, string> = {
  onboarding_form: 'Checked the consent box on the onboarding form', profile_page: 'Changed it on their profile page', sms_stop: 'Replied STOP by text', sms_start: 'Replied START by text',
  staff_attested: 'Recorded by your team (attested)', staff_revoked: 'Revoked by your team', phone_changed: 'Phone number changed',
};
const INSURANCE: Record<string, string> = { unknown: 'Not known', insured: 'Insured', not_insured: 'Not insured', expired: 'Expired' };
const CONTACT: Record<string, string> = { sms: 'Text message', email: 'Email', phone: 'Phone call' };

function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex gap-3 py-2 text-sm"><dt className="w-32 shrink-0 text-muted">{label}</dt><dd className="min-w-0 flex-1 break-words text-ink">{children || <span className="text-faint">—</span>}</dd></div>;
}

export default function ContractorDetail() {
  const { id } = useParams();
  const { can } = useAuth();
  const write = can('contractors.write');
  const qc = useQueryClient();
  const toast = useToast();
  const copy = useCopy();
  const cats = useCategories();
  const q = useQuery({ queryKey: ['contractor', id], queryFn: () => api.get(`/contractors/${id}`) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['contractor', id] }); qc.invalidateQueries({ queryKey: ['contractors'] }); qc.invalidateQueries({ queryKey: ['categories'] }); };
  const fail = (e: unknown) => toast(errorMessage(e), 'error');

  const [modal, setModal] = useState<null | 'edit' | 'archive' | 'attest' | 'revoke' | 'invite' | 'cats' | 'notes'>(null);
  const [attestation, setAttestation] = useState('');
  const [consentDate, setConsentDate] = useState('');
  const [notes, setNotes] = useState('');
  const [catSel, setCatSel] = useState<string[]>([]);
  const [invite, setInvite] = useState<{ url: string; emailed: boolean } | null>(null);

  const archive = useMutation({ mutationFn: (archived: boolean) => api.post(`/contractors/${id}/archive`, { archived }), onSuccess: (_d, a) => { refresh(); toast(a ? 'Contractor archived' : 'Contractor restored'); setModal(null); }, onError: fail });
  const consent = useMutation({ mutationFn: (b: { status: string; attestation?: string; consent_date?: string }) => api.post(`/contractors/${id}/consent`, b), onSuccess: (_d, b) => { refresh(); toast(b.status === 'granted' ? 'Consent recorded' : 'Consent revoked'); setModal(null); setAttestation(''); } });
  const prefer = useMutation({ mutationFn: (on: boolean) => api.patch(`/contractors/${id}`, { is_preferred: on }), onSuccess: (_d, on) => { refresh(); qc.invalidateQueries({ queryKey: ['contractors'] }); toast(on ? 'Marked as preferred' : 'Preferred removed'); }, onError: fail });
  const preferCat = useMutation({ mutationFn: (ids: string[]) => api.patch(`/contractors/${id}`, { preferred_category_ids: ids }), onSuccess: () => { refresh(); qc.invalidateQueries({ queryKey: ['contractors'] }); }, onError: fail });
  const sendInvite = useMutation({ mutationFn: (send_email: boolean | 'shared') => api.post<{ url: string; emailed: boolean }>(`/contractors/${id}/invite`, typeof send_email === 'boolean' ? { send_email } : { shared: true }), onSuccess: (r) => { setInvite(r); refresh(); if (r.emailed) toast('Invitation emailed'); }, onError: fail });
  const patch = useMutation({ mutationFn: (b: Record<string, unknown>) => api.patch(`/contractors/${id}`, b), onSuccess: () => { refresh(); toast('Saved'); setModal(null); }, onError: fail });

  if (q.isLoading) return <div className="space-y-4"><Skeleton className="h-9 w-64" /><div className="grid gap-4 lg:grid-cols-3"><Skeleton className="h-64 lg:col-span-2" /><Skeleton className="h-64" /></div></div>;
  if (q.error) return q.error instanceof ApiError && q.error.status === 404
    ? <EmptyState title="Contractor not found" action={<Button to="/app/contractors">Back to contractors</Button>}>They may have been removed, or the link is wrong.</EmptyState>
    : <ErrorNote error={q.error} retry={() => q.refetch()} />;
  const c = q.data;
  const name = `${c.first_name} ${c.last_name}`.trim() || c.company || 'Unnamed';
  const archived = !!c.archived_at;
  const optedOut = c.status === 'opted_out';
  const granted = c.sms_consent === 'granted' && !optedOut;
  const s = c.stats ?? {};

  return (
    <>
      <PageHeader back={{ to: '/app/contractors', label: 'Contractors' }}
        title={<span className="flex items-center gap-3"><Avatar name={name} size={40} tone="honey" /><span className="min-w-0"><span className="block truncate">{name}</span></span></span>}
        description={<span className="mt-1 flex flex-wrap items-center gap-2">{c.company && c.company !== name && <span>{c.company}</span>}<ContractorStatusBadge status={c.status} />{c.availability === 'unavailable' && c.status !== 'unavailable' && <Badge tone="amber">Unavailable</Badge>}</span>}
        actions={<>
          {write && <Button icon={Star} aria-pressed={!!c.is_preferred} onClick={() => prefer.mutate(!c.is_preferred)} loading={prefer.isPending} className={c.is_preferred ? '[&_svg]:fill-honey-400 [&_svg]:text-honey-500' : ''}>{c.is_preferred ? 'Preferred' : 'Mark preferred'}</Button>}
          <Button icon={MessageSquare} to={`/app/messages?contractor=${c.id}`}>Message</Button>
          {write && <Button icon={Pencil} onClick={() => setModal('edit')}>Edit</Button>}
          {write && (archived ? <Button icon={ArchiveRestore} loading={archive.isPending} onClick={() => archive.mutate(false)}>Restore</Button> : <Button variant="danger" icon={Archive} onClick={() => setModal('archive')}>Archive</Button>)}
        </>} />

      {archived && <div className="mb-4"><Notice tone="honey" icon={Archive}>This contractor is archived and will not receive jobs.</Notice></div>}

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Opportunities" value={s.invited ?? 0} />
        <Stat label="Responded" value={s.responded ?? 0} />
        <Stat label="Accepted" value={s.accepted ?? 0} />
        <Stat label="Declined" value={s.declined ?? 0} />
        <Stat label="Completed" value={s.completed ?? 0} />
        <Stat label="Avg. response" value={formatSpan(s.avg_response_ms)} />
      </div>
      <p className="-mt-2 mb-4 text-xs text-muted">Declining is a normal, useful response — it tells you quickly who isn’t available. These numbers describe activity, not quality.</p>

      {!granted && !c.archived_at && write && (
        <div className="mb-4"><Notice tone="honey" action={<Button size="sm" variant="dark" onClick={() => { setInvite(null); setModal('invite'); sendInvite.mutate(false); }}>Get onboarding link</Button>}>
          <strong className="font-semibold">{name} can’t be texted yet.</strong> {optedOut ? 'They opted out; only they can opt back in.' : 'They need to agree to texts first. Share their onboarding link — it takes them about a minute.'}
        </Notice></div>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader title="Details" />
            <dl className="divide-y divide-line-soft">
              <Row label="Mobile">{c.phone && <a href={`tel:${c.phone}`} className="tabular text-ink">{formatPhone(c.phone)}</a>}</Row>
              <Row label="Email">{c.email && <a href={`mailto:${c.email}`} className="text-ink">{c.email}</a>}</Row>
              <Row label="Prefers">{CONTACT[c.preferred_contact]}</Row>
              <Row label="Specialties">{c.specialties}</Row>
              <Row label="Service areas">{c.service_areas}</Row>
              <Row label="Availability">{c.availability === 'available' ? 'Available' : 'Unavailable'}{c.availability_note ? ` — ${c.availability_note}` : ''}</Row>
              <Row label="Added">{formatDateTime(c.created_at)}</Row>
              <Row label="Last active">{timeAgo(c.last_active_at)}</Row>
            </dl>
          </Card>

          <Card>
            <CardHeader title="Categories" action={write && <Button size="sm" onClick={() => { setCatSel(c.categories.map((k: any) => k.id)); setModal('cats'); }}>Edit</Button>} />
            {c.categories.length ? <><div className="flex flex-wrap gap-1.5">{c.categories.map((k: any) => (
              <span key={k.id} className={cx('inline-flex items-center rounded-full border pl-2.5 text-[13px] font-medium', k.preferred ? 'border-honey-300 bg-honey-50 text-honey-800' : 'border-line bg-line-soft text-ink-soft')}>
                <Link to={`/app/contractors?category=${k.id}`} className="py-1 text-inherit no-underline hover:underline">{k.name}</Link>
                <button type="button" role="switch" aria-checked={!!k.preferred} aria-label={`Preferred for ${k.name}`} title={k.preferred ? `Preferred for ${k.name} — click to remove` : `Mark as preferred for ${k.name}`} disabled={!write || preferCat.isPending}
                  onClick={() => preferCat.mutate(c.categories.filter((x: any) => (x.id === k.id ? !x.preferred : x.preferred)).map((x: any) => x.id))}
                  className="ml-0.5 inline-flex size-8 items-center justify-center rounded-full hover:bg-black/5 disabled:pointer-events-none"><Star className={cx('size-3.5', k.preferred ? 'fill-honey-400 text-honey-500' : 'text-faint')} aria-hidden /></button>
              </span>))}</div>
              {write && <p className="mt-2 text-xs text-muted">{c.is_preferred ? 'Preferred overall, so they count as preferred for every category.' : 'Tap a star to make them preferred for just that kind of work.'}</p>}</> : <p className="text-sm text-muted">No categories yet. Categories decide which jobs this contractor is offered.</p>}
          </Card>

          <Card pad={false}>
            <div className="px-4 pt-4 sm:px-5 sm:pt-5"><CardHeader title="Job history" description="Every opportunity sent to this contractor." /></div>
            {c.jobs.length === 0 ? <p className="px-5 pb-5 text-sm text-muted">No jobs have been sent to this contractor yet.</p> : (
              <ul className="divide-y divide-line-soft border-t border-line-soft">
                {c.jobs.map((j: any) => (
                  <li key={j.id}><Link to={`/app/jobs/${j.id}`} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-3 text-ink no-underline hover:bg-canvas sm:px-5">
                    <span className="min-w-0"><span className="block truncate text-sm font-medium">{j.title}</span><span className="block text-[13px] text-muted">{whenShort(j)} · sent {timeAgo(j.invited_at)}</span></span>
                    <span className="flex items-center gap-1.5"><ResponseBadge status={j.response_status} /><JobStatusBadge status={j.status} /></span>
                  </Link></li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader title="Activity" />
            {c.activity.length === 0 ? <p className="text-sm text-muted">Nothing yet.</p> : (
              <ol className="relative space-y-4 border-l border-line pl-5">
                {c.activity.map((a: any, i: number) => (
                  <li key={i} className="relative"><span className="absolute -left-[25px] top-1.5 size-2 rounded-full bg-honey-400 ring-4 ring-surface" aria-hidden />
                    <p className="text-sm">{a.summary}{a.job_id && <> · <Link to={`/app/jobs/${a.job_id}`} className="text-muted">view job</Link></>}</p>
                    <p className="text-xs text-muted">{formatDateTime(a.created_at)}</p>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader title="Text messages" />
            <div className="flex items-start gap-3">
              {granted ? <ShieldCheck className="mt-0.5 size-5 shrink-0 text-success" aria-hidden /> : optedOut ? <Ban className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden /> : <ShieldQuestion className="mt-0.5 size-5 shrink-0 text-muted" aria-hidden />}
              <div className="min-w-0 text-sm">
                <p className="font-medium">{granted ? 'Has agreed to receive job texts' : optedOut ? 'Opted out of text messages' : c.onboarding_status === 'invited' ? 'Invited — waiting for consent' : 'Has not given SMS consent'}</p>
                <p className="mt-0.5 text-[13px] text-muted">{granted ? 'They can stop at any time by replying STOP.' : optedOut ? 'This number can’t be texted. If they replied STOP, only they can opt back in — by texting START or using their onboarding link.' : 'They won’t receive job notifications until they agree. Send them their onboarding link.'}</p>
              </div>
            </div>
            {write && !archived && (
              <div className="mt-4 flex flex-col gap-2">
                {!granted && <Button variant="primary" icon={Send} loading={sendInvite.isPending && modal !== 'invite'} onClick={() => { setInvite(null); setModal('invite'); sendInvite.mutate(false); }}>Get onboarding link</Button>}
                {!granted && !optedOut && can('org.manage') && <Button icon={ShieldCheck} onClick={() => setModal('attest')}>Record consent</Button>}
                {granted && <Button variant="danger" icon={ShieldOff} onClick={() => setModal('revoke')}>Revoke consent</Button>}
              </div>
            )}
            {c.consents.length > 0 && (
              <details className="mt-4 border-t border-line-soft pt-3">
                <summary className="text-[13px] font-medium text-ink-soft">Consent history ({c.consents.length})</summary>
                <ol className="mt-3 space-y-3">
                  {c.consents.map((k: any, i: number) => (
                    <li key={i} className="text-[13px]">
                      <p className="flex items-center gap-2"><Badge tone={k.status === 'granted' ? 'green' : 'red'}>{k.status === 'granted' ? 'Granted' : 'Revoked'}</Badge><span className="text-muted">{formatDateTime(k.created_at)}</span></p>
                      <p className="mt-1 text-ink-soft">{SOURCE[k.source] ?? k.source}{k.language_version ? ` · version ${k.language_version}` : ''}</p>
                      {k.consent_text && <p className="mt-1 rounded bg-canvas p-2 text-xs leading-relaxed text-muted">“{k.consent_text}”</p>}
                    </li>
                  ))}
                </ol>
              </details>
            )}
          </Card>

          <Card>
            <CardHeader title="Insurance & license" />
            <dl className="divide-y divide-line-soft">
              <Row label="Liability">{<Badge tone={c.insurance_status === 'insured' ? 'green' : c.insurance_status === 'expired' ? 'red' : 'neutral'}>{INSURANCE[c.insurance_status]}</Badge>}</Row>
              <Row label="Expires">{!c.insurance_expires_on ? '—' : new Date(`${c.insurance_expires_on}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' })}</Row>
              <Row label="License">{c.license_info}</Row>
            </dl>
            {c.documents.length > 0 && (
              <ul className="mt-3 space-y-1.5 border-t border-line-soft pt-3">
                {c.documents.map((d: any) => (
                  <li key={d.id}><a href={`/api/contractors/${c.id}/documents/${d.id}`} className="flex items-center gap-2.5 rounded-md border border-line px-2.5 py-2 text-sm text-ink no-underline hover:border-faint">
                    <FileText className="size-4 shrink-0 text-muted" aria-hidden /><span className="min-w-0 flex-1"><span className="block truncate">{d.filename}</span><span className="block text-xs text-muted"><span className="capitalize">{d.kind}</span>{d.expires_on ? ` · expires ${d.expires_on}` : ''} · {timeAgo(d.created_at)}</span></span><Download className="size-4 text-faint" aria-label="Download" />
                  </a></li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader title="Internal notes" description="Only your team sees this. Never shown to the contractor." action={write && <Button size="sm" icon={StickyNote} onClick={() => { setNotes(c.notes ?? ''); setModal('notes'); }}>{c.notes ? 'Edit' : 'Add'}</Button>} />
            {c.notes ? <p className="whitespace-pre-wrap text-sm text-ink-soft">{c.notes}</p> : <p className="text-sm text-faint">No notes.</p>}
          </Card>
        </div>
      </div>

      {modal === 'edit' && <ContractorFormModal open id={c.id} phoneConsented={c.sms_consent === 'granted'} onClose={() => setModal(null)}
        initial={{ first_name: c.first_name, last_name: c.last_name, company: c.company, phone: formatPhone(c.phone), email: c.email ?? '', category_ids: c.categories.map((k: any) => k.id), is_preferred: !!c.is_preferred, specialties: c.specialties, service_areas: c.service_areas, availability: c.availability, availability_note: c.availability_note, preferred_contact: c.preferred_contact, insurance_status: c.insurance_status, insurance_expires_on: c.insurance_expires_on ?? '', license_info: c.license_info, notes: c.notes }} />}

      <Confirm open={modal === 'archive'} onClose={() => setModal(null)} onConfirm={() => archive.mutate(true)} loading={archive.isPending} danger confirmLabel="Archive" title={`Archive ${name}?`}>
        They will stop receiving jobs and be hidden from your directory. Their history is kept and you can restore them later.
      </Confirm>

      <Modal open={modal === 'cats'} onClose={() => setModal(null)} title="Categories" footer={<><Button onClick={() => setModal(null)}>Cancel</Button><Button variant="primary" loading={patch.isPending} onClick={() => patch.mutate({ category_ids: catSel })}>Save</Button></>}>
        {cats.data ? <ChipSelect label="Categories" options={cats.data} value={catSel} onChange={setCatSel} /> : <Skeleton className="h-20" />}
      </Modal>

      <Modal open={modal === 'notes'} onClose={() => setModal(null)} title="Internal notes" description="Only your team sees this. Never shown to the contractor." footer={<><Button onClick={() => setModal(null)}>Cancel</Button><Button variant="primary" loading={patch.isPending} onClick={() => patch.mutate({ notes })}>Save</Button></>}>
        <Field label="Notes">{(p) => <Textarea {...p} rows={6} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={4000} />}</Field>
      </Modal>

      <Modal open={modal === 'invite'} onClose={() => setModal(null)} title="Onboarding link" description={`A personal link for ${name} to complete their profile and choose whether to receive job texts.`}>
        {!invite ? (sendInvite.error ? <ErrorNote error={sendInvite.error} /> : <Skeleton className="h-24" />) : (
          <div className="space-y-4">
            <div className="flex items-center gap-2"><p className="min-w-0 flex-1 truncate rounded-md bg-canvas px-3 py-2.5 font-mono text-xs">{invite.url}</p><Button icon={Copy} onClick={() => { copy(invite.url); sendInvite.mutate('shared'); }}>Copy</Button></div>
            {typeof navigator !== 'undefined' && 'share' in navigator && <Button variant="primary" block icon={Send} onClick={() => navigator.share({ text: 'Set up your profile to get job offers from us by text — takes about a minute:', url: invite.url }).then(() => sendInvite.mutate('shared')).catch(() => null)}>Share…</Button>}
            {invite.emailed ? <Notice tone="green" icon={CheckCircle2}>Emailed to {c.email}.</Notice>
              : c.email ? <Button icon={Mail} block loading={sendInvite.isPending} onClick={() => sendInvite.mutate(true)}>Email it to {c.email}</Button>
              : <p className="text-[13px] text-muted">Add an email address to this contractor to send the link by email.</p>}
            <Notice tone="honey">Share this by email or in a conversation you already have. Don’t text it from TaskBuzz or as an unsolicited message — they haven’t agreed to texts yet. The link expires in 30 days.</Notice>
          </div>
        )}
      </Modal>

      <Modal open={modal === 'attest'} onClose={() => { setModal(null); consent.reset(); }} title="Record SMS consent"
        footer={<><Button onClick={() => { setModal(null); consent.reset(); }}>Cancel</Button><Button variant="dark" loading={consent.isPending} disabled={attestation.trim().length < 10 || !consentDate} onClick={() => consent.mutate({ status: 'granted', attestation: attestation.trim(), consent_date: consentDate })}>I confirm — record consent</Button></>}>
        <div className="space-y-4">
          {consent.error && <ErrorNote error={consent.error} />}
          <Notice tone="honey" icon={ShieldCheck}>Only do this if {name} has clearly and personally agreed to receive job texts from TaskBuzz on behalf of your business — for example on a signed form. Texting someone without their consent can break the law and carrier rules. Your name, the time and what you write below are stored as the record.</Notice>
          <Field label="Date they gave consent">{(p) => <Input {...p} type="date" max={new Date().toISOString().slice(0, 10)} value={consentDate} onChange={(e) => setConsentDate(e.target.value)} />}</Field>
          <Field label="How did they give consent?" hint="For example: “Signed paper consent form on file, 3 Dec 2026.”">{(p) => <Textarea {...p} value={attestation} onChange={(e) => setAttestation(e.target.value)} maxLength={500} data-autofocus />}</Field>
          <p className="text-[13px] text-muted">When possible, send the onboarding link instead — the contractor agrees themselves and the record is stronger.</p>
        </div>
      {attestation.trim().length < 10 && <p className="mt-2 text-[13px] text-muted">Enter the date and at least a short sentence (10+ characters) on how they agreed. They’ll get a text confirming it, with how to opt out.</p>}
      </Modal>

      <Confirm open={modal === 'revoke'} onClose={() => setModal(null)} onConfirm={() => consent.mutate({ status: 'revoked' })} loading={consent.isPending} danger confirmLabel="Revoke consent" title="Stop texting this contractor?">
        {name} will no longer receive job notifications or other texts from your business. They can agree again later through their onboarding link.
      </Confirm>
    </>
  );
}
