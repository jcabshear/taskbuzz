import { Check, Clock, MapPin, Search, Wallet } from 'lucide-react';
import { Avatar, Badge, ContractorStatusBadge, cx, JobStatusBadge, ResponseBadge, SmsBadge } from '../../ui';
import { Phone } from './sections';

/** Miniature, faithful renderings of the real interface with illustrative sample content. Decorative: hidden from assistive tech, described by a label. */
const Frame = ({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) => (
  <figure role="img" aria-label={label} className={cx('overflow-hidden rounded-xl border border-line bg-surface shadow-md', className)}>
    <div aria-hidden>{children}</div>
  </figure>
);
const Bar = ({ title }: { title: string }) => (
  <div className="flex items-center gap-2 border-b border-line-soft bg-canvas px-4 py-2.5">
    <span className="size-2.5 rounded-full bg-line" /><span className="size-2.5 rounded-full bg-line" /><span className="size-2.5 rounded-full bg-line" />
    <span className="ml-2 text-xs font-medium text-muted">{title}</span>
  </div>
);

export function SmsPhone() {
  return (
    <Phone label="Illustration of the text message a contractor receives for a new job">
      <p className="mb-3 text-center text-[11px] font-medium text-muted">TaskBuzz</p>
      <div className="max-w-[92%] whitespace-pre-line rounded-2xl rounded-bl-md bg-white px-3.5 py-2.5 text-[13px] leading-[1.45] text-ink shadow-xs ring-1 ring-line">
        {'TaskBuzz: New job from Summit Realty.\nHouse cleaning\nThu, Dec 10 at 10 AM\nGrand Junction, CO\nPay: $150\nDetails & respond: '}<span className="text-info underline">taskbuzz.app/j/…</span>{'\nReply STOP to opt out.'}
      </div>
      <p className="mt-1.5 pl-1 text-[10px] text-faint">Today 2:14 PM</p>
      <div className="ml-auto mt-8 w-fit rounded-2xl rounded-br-md bg-line px-3.5 py-2 text-[13px] text-ink-soft">No app. No login.</div>
    </Phone>
  );
}

export function JobPagePhone({ accepted }: { accepted?: boolean }) {
  return (
    <Phone label={accepted ? 'Illustration of the confirmation a contractor sees after accepting a job' : 'Illustration of the mobile job page a contractor opens from the text message'}>
      <div className="mb-3 flex items-center gap-2">
        <span className="flex size-7 items-center justify-center rounded-md bg-honey-400 text-xs font-semibold">S</span>
        <span className="text-[13px] font-semibold">Summit Realty</span>
      </div>
      {accepted ? (
        <div className="rounded-xl border border-success/25 bg-success-soft p-3 text-center">
          <span className="mx-auto flex size-9 items-center justify-center rounded-full bg-success text-white"><Check className="size-5" strokeWidth={3} /></span>
          <p className="mt-2 text-[15px] font-semibold text-success">The job is yours</p>
          <p className="text-[12px] text-ink-soft">We sent you a confirmation text.</p>
        </div>
      ) : <Badge tone="honey" dot>Open — first to accept</Badge>}
      <p className="mt-3 text-[19px] font-semibold leading-tight tracking-tight">House cleaning</p>
      <ul className="mt-3 space-y-2 text-[13px] text-ink-soft">
        <li className="flex gap-2"><Clock className="mt-0.5 size-4 shrink-0 text-muted" />Thursday, December 10 at 10 AM · 3 hrs</li>
        <li className="flex gap-2"><MapPin className="mt-0.5 size-4 shrink-0 text-muted" />{accepted ? '742 Evergreen Terrace, Grand Junction, CO' : 'Grand Junction, CO'}</li>
        <li className="flex gap-2"><Wallet className="mt-0.5 size-4 shrink-0 text-muted" />$150 fixed price</li>
      </ul>
      <p className="mt-3 rounded-lg bg-white p-2.5 text-[12px] leading-snug text-ink-soft ring-1 ring-line">{accepted ? 'Lockbox on the side gate. Code is in your confirmation.' : 'Three bed, two bath. Move-out clean before listing photos.'}</p>
      {accepted ? <p className="mt-3 text-center text-[11px] text-muted">The street address appears only after you accept.</p> : (
        <div className="mt-4 space-y-2">
          <div className="flex h-11 items-center justify-center rounded-lg bg-honey-400 text-[14px] font-semibold text-ink">Accept job</div>
          <div className="flex h-10 items-center justify-center rounded-lg border border-line bg-white text-[13px] font-medium text-ink-soft">Can’t do it</div>
        </div>
      )}
    </Phone>
  );
}

const JOBS = [
  { title: 'House cleaning', when: 'Thu, Dec 10 · 10 AM', where: 'Grand Junction', status: 'assigned', who: 'Maria Lopez' },
  { title: 'Listing photography', when: 'Fri, Dec 11 · 2 PM', where: 'Fruita', status: 'open', who: '2 of 6 responded' },
  { title: 'Fix leaking kitchen tap', when: 'ASAP', where: 'Palisade', status: 'partially_filled', who: '1 of 2 filled' },
  { title: 'Lawn clean-up', when: 'Mon, Dec 14 · 9 AM', where: 'Grand Junction', status: 'completed', who: 'Ben Okafor' },
];
export function JobsVisual() {
  return (
    <Frame label="Illustration of the TaskBuzz jobs list showing each job’s schedule, status and assigned contractor">
      <Bar title="Jobs" />
      <ul className="divide-y divide-line-soft">
        {JOBS.map((j) => (
          <li key={j.title} className="flex items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{j.title}</p><p className="truncate text-xs text-muted">{j.when} · {j.where}</p></div>
            <span className="hidden text-xs text-muted sm:block">{j.who}</span>
            <JobStatusBadge status={j.status} />
          </li>
        ))}
      </ul>
    </Frame>
  );
}

const PEOPLE = [
  { name: 'Maria Lopez', co: 'Sparkle Clean', cats: ['House cleaning', 'Deep cleaning'], status: 'active' },
  { name: 'Ben Okafor', co: 'Okafor Grounds', cats: ['Landscaping', 'Snow removal'], status: 'active' },
  { name: 'Ana Ruiz', co: 'Independent', cats: ['Photography'], status: 'unavailable' },
  { name: 'Cara Nguyen', co: 'Nguyen Plumbing', cats: ['Plumbing'], status: 'pending_invitation' },
  { name: 'Dev Patel', co: 'Patel Cleaning Co.', cats: ['House cleaning'], status: 'opted_out' },
];
export function DirectoryVisual() {
  return (
    <Frame label="Illustration of the contractor directory with categories and each contractor’s availability and SMS consent status">
      <Bar title="Contractors" />
      <div className="flex items-center gap-2 border-b border-line-soft px-4 py-2.5 text-[13px] text-faint"><Search className="size-4" />Search name, company or phone</div>
      <ul className="divide-y divide-line-soft">
        {PEOPLE.map((p) => (
          <li key={p.name} className="flex items-center gap-3 px-4 py-2.5">
            <Avatar name={p.name} size={32} />
            <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{p.name}</p><p className="truncate text-xs text-muted">{p.co}</p></div>
            <span className="hidden gap-1 md:flex">{p.cats.map((c) => <Badge key={c}>{c}</Badge>)}</span>
            <ContractorStatusBadge status={p.status} />
          </li>
        ))}
      </ul>
    </Frame>
  );
}

export function ResponsesVisual() {
  const rows = [['Maria Lopez', 'accepted', 'delivered'], ['Dev Patel', 'backup', 'delivered'], ['Ana Ruiz', 'declined', 'delivered'], ['Ben Okafor', 'pending', 'delivered'], ['Cara Nguyen', 'pending', 'failed']] as const;
  return (
    <Frame label="Illustration of a job’s recipient list showing each contractor’s response and text delivery status">
      <Bar title="House cleaning · Recipients" />
      <ul className="divide-y divide-line-soft">
        {rows.map(([n, r, s]) => (
          <li key={n} className="flex items-center gap-3 px-4 py-2.5">
            <Avatar name={n} size={28} tone={r === 'accepted' ? 'honey' : 'neutral'} />
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{n}</span>
            <SmsBadge status={s} /><ResponseBadge status={r} />
          </li>
        ))}
      </ul>
      <div className="border-t border-line-soft bg-canvas px-4 py-2.5 text-xs text-muted">Every text, delivery receipt and response is kept on the job’s timeline.</div>
    </Frame>
  );
}

export function PreviewVisual() {
  return (
    <Frame label="Illustration of the send preview: number of eligible contractors, who is excluded and why, and the text message preview">
      <Bar title="Review & send" />
      <div className="grid gap-4 p-4 sm:grid-cols-2">
        <div>
          <p className="tabular text-3xl font-semibold tracking-tight">6</p>
          <p className="text-[13px] text-muted">contractors will be texted</p>
          <ul className="mt-3 space-y-1.5 text-[13px] text-ink-soft">
            <li className="flex justify-between gap-2"><span>Cara Nguyen</span><Badge tone="amber">No SMS consent</Badge></li>
            <li className="flex justify-between gap-2"><span>Dev Patel</span><Badge tone="red">Opted out</Badge></li>
            <li className="flex justify-between gap-2"><span>Ana Ruiz</span><Badge tone="amber">Unavailable</Badge></li>
          </ul>
        </div>
        <div className="whitespace-pre-line rounded-lg bg-canvas p-3 text-[12px] leading-snug text-ink-soft ring-1 ring-line">{'TaskBuzz: New job from Summit Realty.\nHouse cleaning\nThu, Dec 10 at 10 AM\nGrand Junction, CO\nPay: $150\nDetails & respond: taskbuzz.app/j/…\nReply STOP to opt out.'}</div>
      </div>
    </Frame>
  );
}
