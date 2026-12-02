import { Check, Send } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Avatar, Badge, BeeMark, cx, JobStatusBadge } from '../../ui';

/**
 * Animated walkthrough of the core workflow, built from interface components rather than video:
 *   0 compose → 1 sending → 2 delivered → 3 one contractor accepts → 4 filled + confirmation.
 * Loops while visible. Under prefers-reduced-motion it renders the final state and never animates.
 */
const PEOPLE = [{ name: 'Maria Lopez', trade: 'Sparkle Clean' }, { name: 'Dev Patel', trade: 'Patel Cleaning Co.' }, { name: 'Ana Ruiz', trade: 'Independent' }];
const DURATIONS = [2600, 1500, 1700, 1500, 3800];
const CAPTIONS = ['A business creates a job', 'TaskBuzz texts the contractors they chose', 'Each contractor gets a personal link', 'The first to accept gets the job', 'Everyone knows where they stand'];
const WINNER = 0;

function usePhase() {
  const [reduced] = useState(() => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [phase, setPhase] = useState(reduced ? 4 : 0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (reduced || paused) return;
    const t = setTimeout(() => setPhase((p) => (p + 1) % 5), DURATIONS[phase]);
    return () => clearTimeout(t);
  }, [phase, reduced, paused]);
  return { phase, reduced, paused, setPaused };
}

const Row = ({ k, v, on }: { k: string; v: string; on: boolean }) => (
  <div className="flex items-center justify-between gap-3 border-b border-line-soft py-2 text-[13px] last:border-0">
    <span className="text-muted">{k}</span>
    <span className={cx('truncate font-medium text-ink transition-opacity duration-500', on ? 'opacity-100' : 'opacity-0')}>{v}</span>
  </div>
);

function BusinessCard({ phase }: { phase: number }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4 shadow-md">
      <div className="mb-3 flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-[13px] font-semibold"><span className="flex size-6 items-center justify-center rounded-md bg-honey-400 text-[11px] font-semibold">S</span>Summit Realty</span>
        {phase === 0 ? <Badge>New job</Badge> : phase < 4 ? <JobStatusBadge status="open" /> : <JobStatusBadge status="assigned" />}
      </div>
      <div className="min-h-[178px]">
        {phase === 0 ? (
          <div key="compose" className="animate-fade">
            <Row k="Job" v="House cleaning" on />
            <Row k="When" v="Thu, Dec 10 · 10 AM" on />
            <Row k="Where" v="Grand Junction, CO" on />
            <Row k="Pay" v="$150" on />
            <div className="mt-3 flex h-9 items-center justify-center gap-2 rounded-md border border-honey-500/40 bg-honey-400 text-[13px] font-medium text-ink" style={{ animation: 'tb-press 2.6s ease-in-out both' }}><Send className="size-3.5" aria-hidden />Send to 3 contractors</div>
          </div>
        ) : (
          <div key="sent" className="animate-fade">
            <p className="text-[15px] font-semibold">House cleaning</p>
            <p className="text-[13px] text-muted">Thu, Dec 10 · 10 AM · $150</p>
            <ul className="mt-3 space-y-2">
              {PEOPLE.map((p, i) => {
                const s = phase >= 4 ? (i === WINNER ? 'accepted' : 'seen') : phase >= 3 && i === WINNER ? 'accepted' : phase >= 2 ? 'delivered' : 'sending';
                return (
                  <li key={p.name} className="flex items-center gap-2 text-[13px]">
                    <Avatar name={p.name} size={24} tone={s === 'accepted' ? 'honey' : 'neutral'} />
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    {s === 'accepted' ? <Badge tone="green">Accepted</Badge> : s === 'delivered' || s === 'seen' ? <Badge tone="blue">Delivered</Badge> : <Badge>Sending</Badge>}
                  </li>
                );
              })}
            </ul>
            <p className={cx('mt-3 flex items-center gap-1.5 rounded-md bg-success-soft px-2.5 py-1.5 text-[13px] font-medium text-success transition-opacity duration-500', phase >= 4 ? 'opacity-100' : 'opacity-0')}><Check className="size-3.5" strokeWidth={3} aria-hidden />Maria Lopez accepted</p>
          </div>
        )}
      </div>
    </div>
  );
}

function ContractorCard({ i, phase }: { i: number; phase: number }) {
  const p = PEOPLE[i]!;
  const win = i === WINNER;
  const state = phase < 2 ? 'idle' : phase === 2 ? 'new' : win ? 'won' : phase === 3 ? 'new' : 'filled';
  return (
    <div className={cx('rounded-xl border bg-surface p-3 shadow-sm transition-[border-color,box-shadow] duration-300', state === 'won' ? 'border-success/40 shadow-md' : 'border-line')}>
      <div className="flex items-center gap-2">
        <Avatar name={p.name} size={26} tone={state === 'won' ? 'honey' : 'neutral'} />
        <div className="min-w-0"><p className="truncate text-[13px] font-semibold leading-tight">{p.name}</p><p className="truncate text-[11px] leading-tight text-muted">{p.trade}</p></div>
      </div>
      <div className="mt-2.5 flex min-h-[58px] flex-col justify-center">
        {state === 'idle' && <p className="text-[12px] text-faint">No new messages</p>}
        {state === 'new' && (
          <div key="new" className="animate-rise">
            <p className="rounded-lg rounded-bl-sm bg-line-soft px-2.5 py-1.5 text-[12px] leading-snug text-ink-soft">TaskBuzz: New job from Summit Realty. House cleaning…</p>
            <div className={cx('mt-1.5 flex h-7 items-center justify-center rounded-md bg-ink text-[12px] font-medium text-white', win && phase === 3 && 'scale-95 bg-ink-soft transition-transform')}>Accept job</div>
          </div>
        )}
        {state === 'won' && <p key="won" className="flex animate-pop items-center gap-1.5 text-[13px] font-semibold text-success"><span className="flex size-5 items-center justify-center rounded-full bg-success text-white"><Check className="size-3" strokeWidth={3.5} aria-hidden /></span>The job is yours</p>}
        {state === 'filled' && <p key="filled" className="animate-fade text-[12px] leading-snug text-muted">Another contractor accepted this job. <span className="font-medium text-ink-soft">Join backup list</span></p>}
      </div>
    </div>
  );
}

export default function DispatchDemo() {
  const { phase, reduced, paused, setPaused } = usePhase();
  const sending = phase === 1 && !reduced && !paused;
  const ys = [50, 150, 250];
  return (
    <div className="relative">
    {!reduced && <button type="button" onClick={() => setPaused((p) => !p)} aria-pressed={paused} className="absolute -top-2 right-0 z-10 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink-soft shadow-xs hover:text-ink">{paused ? 'Play demo' : 'Pause demo'}</button>}
    <div className="relative" role="img" aria-label="Animated demonstration: Summit Realty creates a House cleaning job, TaskBuzz texts three contractors, Maria Lopez accepts first, and the other contractors see that the job has been filled.">
      <style>{`@keyframes tb-travel{from{stroke-dashoffset:10}to{stroke-dashoffset:-100}}@keyframes tb-press{0%,72%{transform:scale(1)}82%{transform:scale(.96)}100%{transform:scale(1)}}`}</style>
      <div aria-hidden className="grid items-center gap-4 md:grid-cols-[minmax(0,1fr)_minmax(110px,0.55fr)_minmax(0,1fr)] md:gap-0">
        <BusinessCard phase={phase} />

        {/* Connector: a horizontal network on desktop, a simple vertical link on phones */}
        <div className="relative hidden h-[330px] md:block">
          <svg viewBox="0 0 200 300" preserveAspectRatio="none" className="absolute inset-0 size-full">
            {[1, 2, 0].map((i) => {
              const y = ys[i]!;
              const d = `M0 150 C 60 150, 60 150, 100 150 S 150 ${y}, 200 ${y}`;
              const active = phase >= 3 && i === WINNER;
              return (
                <g key={y} fill="none" vectorEffect="non-scaling-stroke">
                  <path d={d} stroke={active ? '#15803D' : '#E4E4E7'} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeDasharray={active ? undefined : '4 5'} className="transition-[stroke] duration-500" />
                  {sending && <path d={d} pathLength={100} stroke="#F5B82E" strokeWidth="5" strokeLinecap="round" vectorEffect="non-scaling-stroke" strokeDasharray="10 100" style={{ animation: `tb-travel 1.1s ${i * 0.12}s cubic-bezier(.4,0,.2,1) both` }} />}
                </g>
              );
            })}
          </svg>
          <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
            {sending && <span className="absolute inset-0 rounded-full bg-honey-400" style={{ animation: 'var(--animate-ping-slow)' }} />}
            <span className="relative flex size-14 items-center justify-center rounded-full border border-line bg-surface shadow-md"><BeeMark size={32} animated={sending} /></span>
          </div>
        </div>
        <div className="flex flex-col items-center justify-center gap-1.5 md:hidden">
          <span className={cx('h-4 w-0.5 rounded', sending ? 'bg-honey-400' : 'bg-line')} />
          <span className="flex size-11 items-center justify-center rounded-full border border-line bg-surface shadow-sm"><BeeMark size={26} animated={sending} /></span>
          <span className={cx('h-4 w-0.5 rounded', sending ? 'bg-honey-400' : 'bg-line')} />
        </div>

        <div className="grid gap-3 sm:grid-cols-3 md:grid-cols-1">
          {PEOPLE.map((_, i) => <ContractorCard key={i} i={i} phase={phase} />)}
        </div>
      </div>

      <div aria-hidden className="mt-6 flex flex-col items-center gap-3">
        <p key={phase} className="animate-fade text-center text-sm font-medium text-ink-soft">{CAPTIONS[phase]}</p>
        <div className="flex gap-1.5">{CAPTIONS.map((_, i) => <span key={i} className={cx('h-1 rounded-full transition-all duration-300', i === phase ? 'w-6 bg-honey-400' : 'w-1.5 bg-line')} />)}</div>
      </div>
    </div>
    </div>
  );
}
