import { CalendarClock, ClipboardCheck, History, ShieldCheck, Snowflake, Users, Wrench } from 'lucide-react';
import { Ctas, FeatureGrid, FinalCta, PageHero, Section, Split } from './sections';
import { DirectoryVisual, ResponsesVisual } from './Visuals';

export default function PropertyManagers() {
  return (
    <>
      <PageHero eyebrow="For property managers" title="Dispatch maintenance across your portfolio in seconds." lead="Turnovers, repairs, inspections and seasonal work, sent to your own vendor network and tracked from request to completion."><Ctas /></PageHero>
      <Section eyebrow="Typical jobs" title="Recurring work, without the recurring phone calls">
        <FeatureGrid items={[
          { icon: ClipboardCheck, title: 'Unit turnovers', body: 'Cleaning, painting and repairs for a vacated unit, each sent to the right category of vendor.' },
          { icon: Wrench, title: 'Maintenance requests', body: 'Plumbing, electrical and HVAC jobs offered to every qualified vendor at once.' },
          { icon: Snowflake, title: 'Seasonal and multi-crew work', body: 'Need three crews for snow removal? Keep the job open until every position is filled.' },
          { icon: CalendarClock, title: 'Scheduled inspections', body: 'Templates and a calendar view keep regular inspections on track, with automatic reminders.' },
          { icon: ShieldCheck, title: 'Insurance and licensing', body: 'Record insurance status and expiry dates, collect documents, and get notified before cover lapses.' },
          { icon: Users, title: 'A team behind every property', body: 'Assign jobs to team members, control who can send and who can only view, and see activity by person.' },
        ]} />
      </Section>
      <Section tone="surface">
        <div className="space-y-16 sm:space-y-24">
          <Split eyebrow="Vendor management" title="Know who you can actually reach"
            body="Each vendor record tracks categories, service areas, availability and SMS consent separately, so a filter tells you exactly who would receive a job today."
            bullets={['Filter by category, area, availability and insurance status', 'Saved groups for preferred vendors', 'Private notes your vendors never see']}
            visual={<DirectoryVisual />} />
          <Split flip eyebrow="Accountability" title="A record of every assignment"
            body="Who was asked, who answered, who was assigned, what changed and when. Useful when an owner asks what happened, and for understanding your vendor network over time."
            bullets={['Activity timeline on every job', 'Message and delivery history per vendor', 'Analytics by category, team member and vendor']}
            visual={<ResponsesVisual />} />
        </div>
      </Section>
      <Section eyebrow="Multiple entities" title="One login, separate books">
        <div className="max-w-2xl"><p className="flex gap-3 text-[17px] leading-relaxed text-ink-soft"><History className="mt-1 size-5 shrink-0 text-honey-700" aria-hidden /><span>Manage more than one company? Each organization keeps its own vendors, jobs, branding and settings, fully separate from the others. Switch between the organizations you belong to without signing out.</span></p></div>
      </Section>
      <FinalCta title="Fewer calls. Faster turnovers." />
    </>
  );
}
