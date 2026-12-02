import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, BellOff, Check, CheckCircle2, FileText, MessageSquareText, Paperclip, Smartphone, UserRound, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { api, ApiError, errorMessage } from '../../lib/api';
import { consentText, formatUsPhone } from '../../../shared/constants';
import { Checkbox, ChipSelect, cx, ErrorNote, Field, Input, Notice } from '../../ui';
import { AccentButton, checkDoc, Choice, DOC_ACCEPT, LinkProblem, PlainButton, PublicShell, PublicSkeleton, Turnstile, typePhone, validEmail, validPhone, type Brand } from './onboard/Shell';

interface Info { org: Brand; categories: { id: string; name: string }[]; consent: { version: string; text: string }; prefill: { first_name: string; last_name: string; company: string; phone: string | null; email: string | null } | null; turnstile_site_key: string | null }
interface Done { sms_consent: boolean; previously_opted_out: boolean; profile_url: string; org_name: string }

const STEPS = ['About you', 'Your work', 'Insurance', 'Text messages'];

export default function Onboard() {
  const { token } = useParams();
  const q = useQuery({ queryKey: ['onboard', token], queryFn: () => api.get<Info>(`/public/onboard/${token}`), retry: false, refetchOnWindowFocus: false });
  const [step, setStep] = useState(0);
  const [f, setF] = useState({ first_name: '', last_name: '', company: '', phone: '', email: '', category_ids: [] as string[], specialties: '', service_areas: '', availability: 'available' as 'available' | 'unavailable', availability_note: '', insurance: 'skip' as 'yes' | 'no' | 'skip', insurance_expires_on: '', license_info: '' });
  const [file, setFile] = useState<File | null>(null);
  const [fileErr, setFileErr] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);          // never preselected
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [turnstile, setTurnstile] = useState('');
  const [done, setDone] = useState<Done | null>(null);
  const [docFailed, setDocFailed] = useState(false);
  const top = useRef<HTMLHeadingElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => { setF((s) => ({ ...s, [k]: v })); setErrors((e) => { const { [k]: _, ...rest } = e; return rest; }); };

  useEffect(() => {
    const p = q.data?.prefill;
    if (p) setF((s) => ({ ...s, category_ids: (p as any).category_ids?.length ? (p as any).category_ids : s.category_ids, first_name: p.first_name || s.first_name, last_name: p.last_name || s.last_name, company: p.company || s.company, phone: p.phone ? typePhone(p.phone.replace(/^\+1/, '')) : s.phone, email: p.email || s.email }));
  }, [q.data]);
  useEffect(() => { top.current?.focus(); window.scrollTo(0, 0); }, [step, done]);
  useEffect(() => { if (q.data) document.title = `Join ${q.data.org.name} · TaskBuzz`; }, [q.data]);

  const submit = useMutation({
    mutationFn: async (withConsent: boolean) => {
      const res = await api.post<Done>(`/public/onboard/${token}`, {
        first_name: f.first_name.trim(), last_name: f.last_name.trim(), company: f.company.trim(), phone: f.phone, email: f.email.trim(), category_ids: f.category_ids,
        specialties: f.specialties, service_areas: f.service_areas, availability: f.availability, availability_note: f.availability_note,
        has_insurance: f.insurance === 'skip' ? null : f.insurance === 'yes', insurance_expires_on: f.insurance === 'yes' ? f.insurance_expires_on : '', license_info: f.license_info,
        sms_consent: withConsent, consent_version: q.data!.consent.version, turnstile_token: turnstile || undefined,
      });
      if (file && f.insurance === 'yes') {
        // The document is uploaded with the contractor's own profile token, which only exists once they are registered.
        try {
          const fd = new FormData();
          fd.append('file', file); fd.append('kind', 'insurance'); fd.append('expires_on', f.insurance_expires_on);
          await api.post(`/public/profile/${res.profile_url.split('/p/')[1]}/documents`, fd);
        } catch { setDocFailed(true); }
      }
      return res;
    },
    onSuccess: setDone,
  });

  if (q.isLoading) return <PublicSkeleton />;
  if (q.error) return q.error instanceof ApiError && q.error.status === 404
    ? <LinkProblem title="This invitation isn’t active">It may have expired or been turned off. Ask the business that invited you for a new link.</LinkProblem>
    : <LinkProblem title="Something went wrong">{errorMessage(q.error)} Try reloading the page.</LinkProblem>;
  const { org, categories, consent: c } = q.data!;

  const validate = (): boolean => {
    const e: Record<string, string> = {};
    if (step === 0) {
      if (!f.first_name.trim()) e.first_name = 'Enter your first name.';
      if (!f.last_name.trim()) e.last_name = 'Enter your last name.';
      if (!validPhone(f.phone)) e.phone = 'Enter a 10-digit mobile number.';
      if (f.email.trim() && !validEmail(f.email)) e.email = 'That email doesn’t look right.';
    }
    // Jobs are matched by work type, so someone with none selected would never hear about anything.
    if (step === 1 && categories.length > 0 && !f.category_ids.length) e.category_ids = 'Pick at least one kind of work so you get matching jobs.';
    setErrors(e);
    if (Object.keys(e).length) requestAnimationFrame(() => document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
    return !Object.keys(e).length;
  };
  const next = () => { if (validate()) setStep((s) => s + 1); };

  if (done) {
    return (
      <PublicShell org={org}>
        <div className="animate-rise">
          <span className="mb-5 flex size-14 animate-pop items-center justify-center rounded-full bg-success-soft text-success"><CheckCircle2 className="size-8" aria-hidden /></span>
          <h1 ref={top} tabIndex={-1} className="text-2xl outline-none">You’re in, {f.first_name.trim()}.</h1>
          <p className="mt-2 text-ink-soft">You’re registered with <strong className="font-semibold">{done.org_name}</strong>.</p>

          {done.sms_consent && !done.previously_opted_out && (
            <section className="mt-6 rounded-xl border border-line bg-surface p-4">
              <h2 className="text-[15px] font-semibold">How jobs will reach you</h2>
              <ol className="mt-3 space-y-3.5">
                {[[MessageSquareText, 'You’ll get a text from TaskBuzz', `When ${done.org_name} has a job that fits, it arrives as a text with a personal link.`], [Smartphone, 'Tap the link to see the details', 'No app, no password. Just the job: what, when, where and pay.'], [Check, 'Accept with one tap', 'If you want it, accept. If not, decline or ignore it — no hard feelings.']].map(([Icon, t, d]: any) => (
                  <li key={t} className="flex gap-3"><span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-honey-100 text-honey-800"><Icon className="size-[18px]" aria-hidden /></span><span><span className="block text-sm font-medium">{t}</span><span className="block text-[13px] text-muted">{d}</span></span></li>
                ))}
              </ol>
              <p className="mt-4 border-t border-line-soft pt-3 text-[13px] text-muted">We just sent a confirmation text. Reply <strong className="font-semibold text-ink-soft">STOP</strong> to any message to unsubscribe, or <strong className="font-semibold text-ink-soft">HELP</strong> for help.</p>
            </section>
          )}
          {done.sms_consent && done.previously_opted_out && (
            <div className="mt-6"><Notice tone="honey" icon={BellOff}>This number previously replied STOP, so your carrier is still blocking our texts. To start receiving job texts, text <strong>START</strong> to the number that TaskBuzz messages came from.</Notice></div>
          )}
          {!done.sms_consent && (
            <div className="mt-6"><Notice tone="honey" icon={BellOff}>You chose not to receive text messages, so job opportunities won’t be texted to you. {done.org_name} may contact you another way. You can turn texts on at any time from your profile page.</Notice></div>
          )}
          {docFailed && <div className="mt-3"><Notice tone="red">We couldn’t upload your insurance document. You can add it from your profile page.</Notice></div>}

          <section className="mt-4 rounded-xl border border-line bg-surface p-4">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold"><UserRound className="size-[18px] text-muted" aria-hidden />Your profile page</h2>
            <p className="mt-1 text-[13px] text-muted">Update your details, mark yourself unavailable, or change text settings — no password needed. Bookmark it so you can find it again.</p>
            <a href={done.profile_url} className="mt-3 inline-flex h-12 w-full items-center justify-center rounded-lg border border-line bg-surface text-[15px] font-medium text-ink no-underline shadow-xs hover:bg-canvas">Open my profile</a>
          </section>
          <p className="mt-6 text-center text-sm text-muted">That’s it — you can close this page.</p>
        </div>
      </PublicShell>
    );
  }

  return (
    <PublicShell org={org}>
      <div className="mb-6">
        <div className="flex gap-1.5" aria-hidden>{STEPS.map((_, i) => <span key={i} className="h-1.5 flex-1 overflow-hidden rounded-full bg-line"><span className={cx('block h-full rounded-full transition-[width] duration-300', i <= step ? 'w-full' : 'w-0')} style={{ background: 'var(--accent)' }} /></span>)}</div>
        <p className="mt-2 text-[13px] text-muted" aria-live="polite">Step {step + 1} of {STEPS.length} · {STEPS[step]}</p>
      </div>

      <form key={step} className="animate-rise space-y-5" noValidate onSubmit={(e) => { e.preventDefault(); if (step < 3) next(); }}>
        {step === 0 && <>
          <div><h1 ref={top} tabIndex={-1} className="text-2xl outline-none">Join {org.name}’s contractor network</h1><p className="mt-2 text-ink-soft">Get job opportunities sent straight to your phone. It takes about a minute, and there’s no app or password.</p></div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="First name" error={errors.first_name}>{(p) => <Input {...p} className="!h-12" autoComplete="given-name" value={f.first_name} onChange={(e) => set('first_name', e.target.value)} />}</Field>
            <Field label="Last name" error={errors.last_name}>{(p) => <Input {...p} className="!h-12" autoComplete="family-name" value={f.last_name} onChange={(e) => set('last_name', e.target.value)} />}</Field>
          </div>
          <Field label="Company" optional>{(p) => <Input {...p} className="!h-12" autoComplete="organization" value={f.company} onChange={(e) => set('company', e.target.value)} />}</Field>
          <Field label="Mobile number" error={errors.phone} hint="The number job texts would be sent to. You decide about texts in a later step.">{(p) => <Input {...p} className="!h-12" type="tel" inputMode="tel" autoComplete="tel-national" placeholder="(970) 555-0142" value={f.phone} onChange={(e) => set('phone', typePhone(e.target.value))} />}</Field>
          <Field label="Email" optional error={errors.email}>{(p) => <Input {...p} className="!h-12" type="email" inputMode="email" autoComplete="email" value={f.email} onChange={(e) => set('email', e.target.value)} />}</Field>
        </>}

        {step === 1 && <>
          <div><h1 ref={top} tabIndex={-1} className="text-2xl outline-none">What kind of work do you do?</h1><p className="mt-2 text-ink-soft">Pick everything that applies — you’ll only hear about jobs that match.</p></div>
          {categories.length > 0 && <div className="[&_button]:min-h-11 [&_button]:px-4 [&_button]:text-sm"><ChipSelect label="Service categories" options={categories} value={f.category_ids} onChange={(v) => set('category_ids', v)} />{errors.category_ids && <p role="alert" className="mt-2 text-sm font-medium text-danger">{errors.category_ids}</p>}</div>}
          <Field label="Specialties" optional hint="Anything you’re especially good at.">{(p) => <Input {...p} className="!h-12" value={f.specialties} onChange={(e) => set('specialties', e.target.value)} placeholder="Move-out cleans, tile repair…" />}</Field>
          <Field label="Areas you serve" optional hint="Towns or neighborhoods, separated by commas.">{(p) => <Input {...p} className="!h-12" value={f.service_areas} onChange={(e) => set('service_areas', e.target.value)} placeholder="Grand Junction, Fruita" />}</Field>
          <div className="space-y-1.5"><p className="text-[13px] font-medium text-ink-soft">Are you taking on work right now?</p>
            <Choice label="Availability" value={f.availability} onChange={(v) => set('availability', v)} options={[{ value: 'available', label: 'Yes, available' }, { value: 'unavailable', label: 'Not right now' }]} /></div>
          {f.availability === 'unavailable' && <Field label="When will you be available?" optional>{(p) => <Input {...p} className="!h-12" value={f.availability_note} onChange={(e) => set('availability_note', e.target.value)} placeholder="Back in January" />}</Field>}
        </>}

        {step === 2 && <>
          <div><h1 ref={top} tabIndex={-1} className="text-2xl outline-none">Insurance and qualifications</h1><p className="mt-2 text-ink-soft">This helps {org.name} match you with the right jobs. Everything here is optional.</p></div>
          <div className="space-y-1.5"><p className="text-[13px] font-medium text-ink-soft">Do you carry liability insurance?</p>
            <Choice label="Liability insurance" value={f.insurance} onChange={(v) => set('insurance', v)} options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'skip', label: 'Skip' }]} /></div>
          {f.insurance === 'yes' && <div className="animate-rise space-y-5">
            <Field label="Policy expiry date" optional>{(p) => <Input {...p} className="!h-12" type="date" value={f.insurance_expires_on} onChange={(e) => set('insurance_expires_on', e.target.value)} />}</Field>
            <div className="space-y-1.5">
              <p className="flex items-baseline justify-between text-[13px] font-medium text-ink-soft"><span>Proof of insurance</span><span className="text-xs font-normal text-faint">Optional</span></p>
              <input ref={fileRef} type="file" accept={DOC_ACCEPT} className="sr-only" aria-label="Proof of insurance file" onChange={(e) => { const x = e.target.files?.[0]; if (!x) return; const err = checkDoc(x); setFileErr(err); setFile(err ? null : x); e.target.value = ''; }} />
              {file ? (
                <div className="flex items-center gap-3 rounded-lg border border-line bg-surface p-3"><FileText className="size-5 shrink-0 text-muted" aria-hidden /><span className="min-w-0 flex-1 truncate text-sm">{file.name}</span><button type="button" aria-label="Remove file" onClick={() => setFile(null)} className="flex size-9 items-center justify-center rounded-md text-muted hover:bg-line-soft"><X className="size-4" aria-hidden /></button></div>
              ) : <PlainButton className="w-full border-dashed" onClick={() => fileRef.current?.click()}><Paperclip className="size-[18px] text-muted" aria-hidden />Add a photo or PDF</PlainButton>}
              {fileErr ? <p role="alert" className="text-xs text-danger">{fileErr}</p> : <p className="text-xs text-muted">Only {org.name} can see this document.</p>}
            </div>
          </div>}
          <Field label="License" optional hint="Type and number, if your trade needs one.">{(p) => <Input {...p} className="!h-12" value={f.license_info} onChange={(e) => set('license_info', e.target.value)} placeholder="CO Master Plumber #12345" />}</Field>
        </>}

        {step === 3 && <>
          <div><h1 ref={top} tabIndex={-1} className="text-2xl outline-none">Get jobs by text?</h1>
            <p className="mt-2 text-ink-soft">{org.name} uses TaskBuzz to offer jobs to contractors by text message. When a job fits, you get a short text with a link to view and accept it.</p></div>
          <ul className="space-y-2 rounded-xl border border-line bg-surface p-4 text-sm text-ink-soft">
            {['New job opportunities, assignment confirmations, schedule changes and reminders', 'Only about work with ' + org.name + ' — never marketing', 'How often depends on how many jobs come up. Message and data rates may apply', 'Reply STOP at any time to unsubscribe, or HELP for help'].map((t) => <li key={t} className="flex gap-2.5"><Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />{t}</li>)}
          </ul>
          <div className={cx('rounded-xl border-2 p-4 transition-colors', consent ? 'border-ink bg-surface' : 'border-line bg-surface')}>
            <Checkbox checked={consent} onChange={(e) => setConsent(e.target.checked)} className="[&_input]:size-6 [&_input]:mt-0" label={<span className="text-sm leading-relaxed text-ink-soft">{consentText(org.name, formatUsPhone('+1' + f.phone.replace(/\D/g, '').slice(-10)))}</span>} />
          </div>
          <p className="text-xs text-muted">See our <a href="/sms-terms" target="_blank" rel="noreferrer" className="font-medium text-ink-soft">SMS Terms</a>, <a href="/privacy" target="_blank" rel="noreferrer" className="font-medium text-ink-soft">Privacy Policy</a> and <a href="/terms" target="_blank" rel="noreferrer" className="font-medium text-ink-soft">Terms of Service</a>. Your number is never sold or shared for marketing.</p>
          <Turnstile siteKey={q.data!.turnstile_site_key} onToken={setTurnstile} />
          {submit.error && <ErrorNote error={submit.error} />}
        </>}

        <div className="space-y-3 pt-1">
          {step < 3 ? (
            <div className="flex gap-3">
              {step > 0 && <PlainButton onClick={() => setStep((s) => s - 1)} aria-label="Back"><ArrowLeft className="size-5" aria-hidden /></PlainButton>}
              <AccentButton type="submit">Continue<ArrowRight className="size-5" aria-hidden /></AccentButton>
            </div>
          ) : <>
            <div className="flex gap-3">
              <PlainButton onClick={() => setStep(2)} aria-label="Back" disabled={submit.isPending}><ArrowLeft className="size-5" aria-hidden /></PlainButton>
              <AccentButton disabled={!consent} loading={submit.isPending && submit.variables === true} onClick={() => submit.mutate(true)}>Agree and finish</AccentButton>
            </div>
            <p className="text-center text-sm text-ink-soft">Texts would go to <strong className="font-semibold text-ink">{f.phone}</strong>.</p>
            {!consent && <p className="text-center text-sm text-ink-soft">Tick the box above to agree, or continue without texts below.</p>}
            <button type="button" disabled={submit.isPending} onClick={() => submit.mutate(false)} className="flex min-h-11 w-full items-center justify-center rounded-lg px-3 text-sm font-medium text-ink-soft underline underline-offset-2 hover:text-ink disabled:opacity-50">
              {submit.isPending && submit.variables === false ? 'Finishing…' : 'Continue without text messages'}
            </button>
            <p className="text-center text-xs text-muted">Texts are optional. Without them you won’t receive job opportunities by text.</p>
          </>}
        </div>
      </form>
    </PublicShell>
  );
}
