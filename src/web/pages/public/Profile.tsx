import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellOff, BellRing, CheckCircle2, FileText, Paperclip } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { api, ApiError, errorMessage } from '../../lib/api';
import { formatUsPhone } from '../../../shared/constants';
import { Checkbox, ChipSelect, cx, ErrorNote, Field, Input, Notice, Select } from '../../ui';
import { AccentButton, checkDoc, Choice, DOC_ACCEPT, LinkProblem, PlainButton, PublicShell, PublicSkeleton, validEmail, type Brand } from './onboard/Shell';

interface Data {
  org: Brand; categories: { id: string; name: string }[]; consent: { version: string; text: string };
  documents?: { id: string; kind: string; filename: string; expires_on: string | null; created_at: number }[];
  jobs?: { title: string; when_text: string; city: string; url: string; kind: 'mine' | 'reconfirm' | 'backup' | 'open' | 'waiting' }[];
  profile: { first_name: string; last_name: string; company: string; phone_last4: string; email: string | null; email_hint?: string | null; specialties: string; service_areas: string; availability: 'available' | 'unavailable'; availability_note: string; insurance_status: string; insurance_expires_on: string | null; license_info: string; sms_consent: boolean; opted_out_by_text: boolean; category_ids: string[] };
}
const Section = ({ title, children }: { title: string; children: React.ReactNode }) => <section className="space-y-4 rounded-xl border border-line bg-surface p-4"><h2 className="text-[15px] font-semibold">{title}</h2>{children}</section>;

export default function Profile() {
  const { token } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['profile', token], queryFn: () => api.get<Data>(`/public/profile/${token}`), retry: false, refetchOnWindowFocus: false });
  const [f, setF] = useState({ company: '', email: '', specialties: '', service_areas: '', availability: 'available' as 'available' | 'unavailable', availability_note: '', insurance: 'skip' as 'yes' | 'no' | 'skip', insurance_expires_on: '', license_info: '', category_ids: [] as string[] });
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const [emailErr, setEmailErr] = useState<string | null>(null);
  const [agree, setAgree] = useState(false);          // never preselected
  const [doc, setDoc] = useState<{ kind: string; msg: string; ok: boolean } | null>(null);
  const [docKind, setDocKind] = useState('insurance');
  const fileRef = useRef<HTMLInputElement>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => { setF((s) => ({ ...s, [k]: v })); setDirty(true); setSaved(false); };

  useEffect(() => {
    const p = q.data?.profile;
    if (!p) return;
    setF({ company: p.company, email: p.email ?? '', specialties: p.specialties, service_areas: p.service_areas, availability: p.availability, availability_note: p.availability_note, insurance: p.insurance_status === 'insured' ? 'yes' : p.insurance_status === 'not_insured' ? 'no' : 'skip', insurance_expires_on: p.insurance_expires_on ?? '', license_info: p.license_info, category_ids: p.category_ids });
    setDirty(false);
  }, [q.data]);

  const refresh = () => qc.invalidateQueries({ queryKey: ['profile', token] });
  // Unsaved edits: warn before the page is closed or reloaded.
  useEffect(() => { if (!dirty) return; const w = (e: BeforeUnloadEvent) => e.preventDefault(); window.addEventListener('beforeunload', w); return () => window.removeEventListener('beforeunload', w); }, [dirty]);
  useEffect(() => { if (q.data) document.title = `Your profile · ${q.data.org.name}`; }, [q.data]);
  const save = useMutation({
    mutationFn: () => api.patch(`/public/profile/${token}`, { company: f.company, email: f.email.trim(), specialties: f.specialties, service_areas: f.service_areas, availability: f.availability, availability_note: f.availability_note, has_insurance: f.insurance === 'skip' ? null : f.insurance === 'yes', insurance_expires_on: f.insurance === 'yes' ? f.insurance_expires_on : '', license_info: f.license_info, category_ids: f.category_ids }),
    onSuccess: async () => { await refresh(); setSaved(true); setDirty(false); },
  });
  // Availability is the thing contractors change most, so it saves on its own, immediately.
  const avail = useMutation({ mutationFn: (availability: 'available' | 'unavailable') => api.patch(`/public/profile/${token}`, { availability }), onSuccess: refresh });
  const texts = useMutation({ mutationFn: (on: boolean) => api.patch(`/public/profile/${token}`, { sms_consent: on, consent_version: q.data!.consent.version }), onSuccess: () => { setAgree(false); refresh(); } });
  const upload = useMutation({
    mutationFn: (file: File) => { const fd = new FormData(); fd.append('file', file); fd.append('kind', docKind); if (docKind === 'insurance') fd.append('expires_on', f.insurance_expires_on); return api.post(`/public/profile/${token}/documents`, fd); },
    onSuccess: (_d, file) => setDoc({ kind: docKind, msg: `${file.name} uploaded.`, ok: true }),
    onError: (e) => setDoc({ kind: docKind, msg: errorMessage(e), ok: false }),
  });

  if (q.isLoading) return <PublicSkeleton />;
  if (q.error) return q.error instanceof ApiError && q.error.status === 404 ? <LinkProblem title="This link isn’t valid">Check that you opened the full link, or ask the business for a new one.</LinkProblem> : <LinkProblem title="Something went wrong">{errorMessage(q.error)} Try reloading the page.</LinkProblem>;
  const { org, categories, consent, profile: p } = q.data!;
  const available = p.availability === 'available';
  const onSave = () => { if (f.email.trim() && !validEmail(f.email)) { setEmailErr('That email doesn’t look right.'); return; } setEmailErr(null); save.mutate(); };

  return (
    <PublicShell org={org}
      footer={dirty || save.isPending ? (
        <div className="safe-b sticky bottom-0 z-10 border-t border-line bg-surface/95 backdrop-blur">
          <div className="mx-auto w-full max-w-lg space-y-2 px-4 py-3">{save.error && <ErrorNote error={save.error} />}<AccentButton loading={save.isPending} onClick={onSave}>Save changes</AccentButton></div>
        </div>
      ) : undefined}>
      <div className="space-y-4">
        <div>
          <h1 className="text-2xl">{p.first_name} {p.last_name}</h1>
          <p className="mt-1 text-sm text-muted">Your profile with {org.name}{p.phone_last4 && <> · mobile ending <span className="tabular font-medium text-ink-soft">{p.phone_last4}</span></>}</p>
        </div>
        {saved && <div role="status" className="animate-rise"><Notice tone="green" icon={CheckCircle2}>Your changes are saved.</Notice></div>}

{!!q.data!.jobs?.length && (
          <Section title="Your jobs">
            <ul className="-mt-1 divide-y divide-line-soft">
              {q.data!.jobs!.map((j) => (
                <li key={j.url}><a href={j.url} className="flex min-h-14 items-center justify-between gap-3 py-2.5 text-ink no-underline">
                  <span className="min-w-0"><span className="block truncate text-[15px] font-medium">{j.title}</span><span className="block text-[13px] text-muted">{j.when_text}{j.city ? ` · ${j.city}` : ''}</span></span>
                  <span className={cx('shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold', j.kind === 'mine' ? 'bg-success-soft text-success' : j.kind === 'reconfirm' ? 'bg-honey-100 text-honey-800' : j.kind === 'backup' ? 'bg-line-soft text-ink-soft' : 'bg-honey-100 text-honey-800')}>{{ mine: 'Yours', reconfirm: 'Please confirm', backup: 'Backup list', open: 'Open — respond', waiting: 'Waiting to hear back' }[j.kind]}</span>
                </a></li>
              ))}
            </ul>
          </Section>
        )}
        {!!q.data!.documents?.length && (
          <Section title="Documents on file">
            <ul className="-mt-1 divide-y divide-line-soft text-sm">
              {q.data!.documents!.map((d) => <li key={d.id} className="flex items-center justify-between gap-3 py-2"><span className="min-w-0 break-all">{d.filename}</span><span className="shrink-0 text-xs capitalize text-muted">{d.kind}{d.expires_on ? ` · expires ${d.expires_on}` : ''}</span></li>)}
            </ul>
          </Section>
        )}

        <section className={cx('rounded-xl border p-4 transition-colors', available ? 'border-success/30 bg-success-soft' : 'border-line bg-surface')}>
          <div className="flex items-center justify-between gap-4">
            <div><h2 className="text-[15px] font-semibold">{available ? 'You’re available for work' : 'You’re not taking work right now'}</h2><p className="text-[13px] text-ink-soft">{available ? 'You’ll be offered jobs that match your categories.' : 'You won’t be offered new jobs until you switch this back on.'}</p></div>
            <button type="button" role="switch" aria-checked={available} aria-label="Available for work" disabled={avail.isPending} onClick={() => avail.mutate(available ? 'unavailable' : 'available')}
              className={cx('relative inline-flex h-8 w-14 shrink-0 items-center rounded-full transition-colors disabled:opacity-60', available ? 'bg-success' : 'bg-faint')}>
              <span className={cx('inline-block size-7 rounded-full bg-white shadow-sm transition-transform', available ? 'translate-x-[26px]' : 'translate-x-0.5')} />
            </button>
          </div>
          {avail.error && <p role="alert" className="mt-2 text-xs text-danger">{errorMessage(avail.error)}</p>}
          {!available && <div className="mt-3"><Field label="When will you be back?" optional>{(a) => <Input {...a} className="!h-12" value={f.availability_note} onChange={(e) => set('availability_note', e.target.value)} placeholder="Back in January" />}</Field></div>}
        </section>

        <Section title="Text messages">
          {p.opted_out_by_text ? (
            <Notice tone="honey" icon={BellOff}>You replied STOP, so we can’t text you. To get job texts again, reply <strong>START</strong> to any text you got from TaskBuzz.</Notice>
          ) : p.sms_consent ? <>
            <p className="flex items-start gap-2.5 text-sm text-ink-soft"><BellRing className="mt-0.5 size-[18px] shrink-0 text-success" aria-hidden />Job texts are on. To stop them you can use the button below or reply STOP to any message.</p>
            <PlainButton className="w-full" disabled={texts.isPending} onClick={() => texts.mutate(false)}>{texts.isPending ? 'Turning off…' : 'Turn off job texts'}</PlainButton>
          </> : <>
            <p className="flex items-start gap-2.5 text-sm text-ink-soft"><BellOff className="mt-0.5 size-[18px] shrink-0 text-muted" aria-hidden />Job texts are off. You won’t get any texts from us — not new job offers, and not updates about jobs you already have — so check this page for your jobs.</p>
            <div className="rounded-lg border border-line p-3"><Checkbox checked={agree} onChange={(e) => setAgree(e.target.checked)} className="[&_input]:size-6 [&_input]:mt-0" label={<span className="text-sm leading-relaxed text-ink-soft">{consent.text}</span>} /></div>
            <AccentButton disabled={!agree} loading={texts.isPending} onClick={() => texts.mutate(true)}>Turn on job texts</AccentButton>
            <p className="text-xs text-muted">See the <a href="/sms-terms" target="_blank" rel="noreferrer" className="font-medium text-ink-soft">SMS Terms</a> and <a href="/privacy" target="_blank" rel="noreferrer" className="font-medium text-ink-soft">Privacy Policy</a>.</p>
          </>}
          {texts.error && <ErrorNote error={texts.error} />}
        </Section>

        <Section title="Your work">
          {categories.length > 0 && <div className="space-y-1.5"><p className="text-[13px] font-medium text-ink-soft">Service categories</p><div className="[&_button]:min-h-11 [&_button]:px-4 [&_button]:text-sm"><ChipSelect label="Service categories" options={categories} value={f.category_ids} onChange={(v) => set('category_ids', v)} /></div></div>}
          <Field label="Specialties" optional>{(a) => <Input {...a} className="!h-12" value={f.specialties} onChange={(e) => set('specialties', e.target.value)} />}</Field>
          <Field label="Areas you serve" optional hint="Separated by commas.">{(a) => <Input {...a} className="!h-12" value={f.service_areas} onChange={(e) => set('service_areas', e.target.value)} />}</Field>
        </Section>

        <Section title="Contact">
          <Field label="Company" optional>{(a) => <Input {...a} className="!h-12" autoComplete="organization" value={f.company} onChange={(e) => set('company', e.target.value)} />}</Field>
          <Field label="Email" optional error={emailErr}>{(a) => <Input {...a} className="!h-12" type="email" inputMode="email" autoComplete="email" placeholder={p.email_hint ? `${p.email_hint} — type to change` : 'you@example.com'} value={f.email} onChange={(e) => set('email', e.target.value)} />}</Field>
          <p className="text-xs text-muted">To change your name or mobile number, contact {org.name}{org.contact_phone ? <> at <a href={`tel:${org.contact_phone}`} className="text-ink-soft">{formatUsPhone(org.contact_phone)}</a></> : org.contact_email ? <> at <a href={`mailto:${org.contact_email}`} className="text-ink-soft">{org.contact_email}</a></> : null}.</p>
        </Section>

        <Section title="Insurance and license">
          <div className="space-y-1.5"><p className="text-[13px] font-medium text-ink-soft">Do you carry liability insurance?</p>
            <Choice label="Liability insurance" value={f.insurance} onChange={(v) => set('insurance', v)} options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'skip', label: 'Skip' }]} /></div>
          {p.insurance_status === 'expired' && <Notice tone="red">Your insurance on file has expired. Update the expiry date and upload your new certificate.</Notice>}
          {f.insurance === 'yes' && <Field label="Policy expiry date" optional>{(a) => <Input {...a} className="!h-12" type="date" value={f.insurance_expires_on} onChange={(e) => set('insurance_expires_on', e.target.value)} />}</Field>}
          <Field label="License" optional>{(a) => <Input {...a} className="!h-12" value={f.license_info} onChange={(e) => set('license_info', e.target.value)} />}</Field>
          <div className="space-y-2 border-t border-line-soft pt-4">
            <p className="text-[13px] font-medium text-ink-soft">Upload a document</p>
            <div className="flex gap-2">
              <div className="w-36 shrink-0"><Select aria-label="Document type" className="!h-12" value={docKind} onChange={(e) => setDocKind(e.target.value)}><option value="insurance">Insurance</option><option value="license">License</option><option value="other">Other</option></Select></div>
              <input ref={fileRef} type="file" accept={DOC_ACCEPT} className="sr-only" aria-label="Document file" onChange={(e) => { const x = e.target.files?.[0]; e.target.value = ''; if (!x) return; const err = checkDoc(x); if (err) setDoc({ kind: docKind, msg: err, ok: false }); else upload.mutate(x); }} />
              <PlainButton className="min-w-0 flex-1 border-dashed" disabled={upload.isPending} onClick={() => fileRef.current?.click()}><Paperclip className="size-[18px] shrink-0 text-muted" aria-hidden />{upload.isPending ? 'Uploading…' : 'Photo or PDF'}</PlainButton>
            </div>
            {doc && <p role={doc.ok ? 'status' : 'alert'} className={cx('flex items-center gap-1.5 text-[13px]', doc.ok ? 'text-success' : 'text-danger')}>{doc.ok && <FileText className="size-4" aria-hidden />}{doc.msg}</p>}
            <p className="text-xs text-muted">Only {org.name} can see your documents.</p>
          </div>
        </Section>
      </div>
    </PublicShell>
  );
}
