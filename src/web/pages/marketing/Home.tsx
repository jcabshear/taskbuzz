import { BellRing, CalendarClock, ListChecks, MessagesSquare, ShieldCheck, Users, Zap, FolderTree, Building2, KeyRound } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '../../ui';
import { FAQS } from './content';
import DispatchDemo from './DispatchDemo';
import { Container, Ctas, Eyebrow, FaqList, FeatureGrid, FinalCta, Section, Split } from './sections';
import { DirectoryVisual, JobPagePhone, JobsVisual, ResponsesVisual, SmsPhone } from './Visuals';

export default function Home() {
  return (
    <>
      <header className="honeycomb relative border-b border-line bg-surface">
        <Container className="pb-14 pt-14 sm:pb-20 sm:pt-24">
          <div className="mx-auto max-w-3xl text-center">
            <div className="flex justify-center"><Eyebrow>Job dispatch for real estate</Eyebrow></div>
            <h1 className="text-[40px] leading-[1.05] sm:text-6xl">Find the right contractor. <span className="relative whitespace-nowrap">Without<svg aria-hidden viewBox="0 0 200 12" preserveAspectRatio="none" className="absolute -bottom-1 left-0 h-2.5 w-full text-honey-400"><path d="M2 8 C 50 2, 150 2, 198 7" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" /></svg></span> the back and forth.</h1>
            <p className="mx-auto mt-6 max-w-2xl text-lg leading-relaxed text-ink-soft">TaskBuzz helps real estate professionals instantly connect with their trusted contractor network, distribute jobs and confirm assignments without repetitive calls and text messages.</p>
            <Ctas className="mt-8 justify-center" />
            <p className="mt-4 text-[13px] text-muted">Contractors need no app and no account.</p>
          </div>
          <div className="mx-auto mt-12 max-w-4xl rounded-2xl border border-line bg-canvas p-4 shadow-sm sm:mt-16 sm:p-8">
            <DispatchDemo />
          </div>
        </Container>
      </header>

      <Section eyebrow="The contractor experience" title="A text, a tap, and it’s theirs." lead="Your contractors are on roofs, in vans and between jobs. TaskBuzz meets them where they already are: their text messages.">
        <div className="grid items-start gap-10 lg:grid-cols-[1fr_1fr_1.1fr] lg:gap-8">
          <div><SmsPhone /><p className="mt-4 text-center text-sm text-muted">1. A short, clear text</p></div>
          <div><JobPagePhone /><p className="mt-4 text-center text-sm text-muted">2. The job, on one page</p></div>
          <div className="lg:pt-6">
            <FeatureGrid cols={2} items={[
              { icon: Zap, title: 'Nothing to install', body: 'A personal link opens the job in their browser. No app, no password.' },
              { icon: KeyRound, title: 'Private until accepted', body: 'The street address and access details appear only for the contractor who gets the job.' },
              { icon: ShieldCheck, title: 'Consent first', body: 'Only contractors who opted in are texted. STOP always works.' },
              { icon: BellRing, title: 'Clear outcomes', body: 'They see “The job is yours” or “already filled”, never silence.' },
            ]} />
          </div>
        </div>
      </Section>

      <Section tone="surface" eyebrow="Why TaskBuzz" title="One message instead of a dozen calls." lead="Stop working down a list to find out who is free. Ask everyone qualified at once, and let availability sort itself out.">
        <FeatureGrid items={[
          { icon: Zap, title: 'Create a job in under a minute', body: 'A title is all that’s required. Add the schedule, pay and details you need, or start from a saved template.' },
          { icon: Users, title: 'Reach your whole network at once', body: 'Send to a category, a saved group, a service area or hand-picked people. Each contractor gets exactly one text.' },
          { icon: ListChecks, title: 'No double booking', body: 'When several contractors tap Accept at once, only the number you asked for are assigned.' },
          { icon: CalendarClock, title: 'Reminders that run themselves', body: 'Upcoming-job reminders, unfilled-job alerts and reconfirmation nudges, sent in your time zone and outside quiet hours.' },
          { icon: MessagesSquare, title: 'Every message in one place', body: 'Notifications, replies, delivery failures and opt-outs are recorded against the contractor and the job.' },
          { icon: ShieldCheck, title: 'Compliance built in', body: 'Recorded consent, STOP and HELP handling, and required disclosures are part of the product, not an afterthought.' },
        ]} />
      </Section>

      <Section eyebrow="Your contractor network" title="A directory that knows who can take the job.">
        <div className="space-y-16 sm:space-y-24">
          <Split title="Organized by what people actually do"
            body="Group contractors into your own service categories. A contractor can belong to several, and each category shows how many people you can reach right now."
            bullets={['Search by name, company or phone', 'Track availability, service areas, insurance and licensing', 'Import from CSV, with duplicates caught before they are saved', 'Share one onboarding link and let contractors fill in their own details']}
            visual={<DirectoryVisual />} />
          <Split flip title="See every response as it happens"
            body="Each job shows who was texted, whether the text was delivered, and how each contractor answered, so you always know where a job stands."
            bullets={['Accepted, declined, interested, quoted or on the backup list', 'Delivery status for every text', 'A timeline of everything that happened on the job']}
            visual={<ResponsesVisual />} />
        </div>
      </Section>

      <Section tone="honey" eyebrow="Who it’s for" title="Built for the people who keep properties moving.">
        <div className="grid gap-6 md:grid-cols-2">
          {[
            { icon: Building2, to: '/for-real-estate-agents', title: 'Real estate agents', body: 'Get a listing cleaned, staged, photographed and repaired on a deadline, without spending the afternoon on the phone.', cta: 'TaskBuzz for agents' },
            { icon: FolderTree, to: '/for-property-managers', title: 'Property managers', body: 'Dispatch turnovers, maintenance and inspections across your portfolio, and keep a record of every assignment.', cta: 'TaskBuzz for property managers' },
          ].map((u) => (
            <article key={u.to} className="flex flex-col rounded-xl border border-line bg-surface p-6 shadow-xs sm:p-8">
              <span className="hex mb-5 flex size-12 items-center justify-center bg-honey-400 text-ink"><u.icon className="size-5" aria-hidden /></span>
              <h3 className="text-xl">{u.title}</h3>
              <p className="mt-2 flex-1 leading-relaxed text-ink-soft">{u.body}</p>
              <div className="mt-6"><Button to={u.to}>{u.cta}</Button></div>
            </article>
          ))}
        </div>
      </Section>

      <Section eyebrow="The product" title="From “who’s free?” to “it’s handled.”" lead="Jobs move from open to assigned to completed, and you can see all of them at a glance.">
        <div className="grid items-center gap-10 lg:grid-cols-[1.25fr_0.75fr]">
          <JobsVisual />
          <div><JobPagePhone accepted /></div>
        </div>
        <p className="mt-6 text-center text-[13px] text-muted">Interface illustrations with sample data.</p>
      </Section>

      <Section tone="surface" eyebrow="Questions" title="Frequently asked">
        <div className="max-w-3xl">
          <FaqList items={[FAQS[1]!.items[0]!, FAQS[0]!.items[1]!, FAQS[2]!.items[0]!, FAQS[3]!.items[0]!, FAQS[4]!.items[0]!]} />
          <p className="mt-6 text-sm"><Link to="/faq" className="font-medium text-ink">Read all questions</Link></p>
        </div>
      </Section>

      <FinalCta />
    </>
  );
}
