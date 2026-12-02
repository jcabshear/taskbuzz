import { BarChart3, BellRing, CalendarClock, FileSpreadsheet, FolderTree, LayoutTemplate, ListChecks, Lock, MessagesSquare, Palette, ShieldCheck, Users } from 'lucide-react';
import { Ctas, FeatureGrid, FinalCta, PageHero, Section, Split } from './sections';
import { DirectoryVisual, JobsVisual, PreviewVisual, ResponsesVisual } from './Visuals';

export default function Features() {
  return (
    <>
      <PageHero eyebrow="Features" title="Everything between “I need someone” and “it’s done.”" lead="TaskBuzz covers the whole loop: your contractor directory, the job, the text, the answer, and the record of what happened."><Ctas /></PageHero>

      <Section>
        <div className="space-y-16 sm:space-y-24">
          <Split eyebrow="Dispatch" title="See exactly who will be texted before you send"
            body="Choose a category, a saved group, a service area or individual contractors. TaskBuzz shows who is eligible, who is left out and why, the exact message, and an estimated messaging cost."
            bullets={['One text per contractor, even if they match several categories', 'People without SMS consent, opted-out or unavailable are excluded and listed', 'Save as a draft, or send now', 'Preferred contractors first, then a wider group if the job is still open']}
            visual={<PreviewVisual />} />
          <Split flip eyebrow="Assignment" title="Four ways to fill a job"
            body="Most jobs go to the first contractor to accept. For bigger work, collect interest and quotes and choose yourself. Need a crew? Keep the job open until every position is filled. Or offer it to one person directly."
            bullets={['Simultaneous taps can never overbook a job', 'Backup list for when plans change', 'Record an agreement you reached outside TaskBuzz', 'Reconfirmation when you change the time, place or pay']}
            visual={<ResponsesVisual />} />
          <Split eyebrow="Contractor network" title="A private directory you control"
            body="Unlimited categories, service areas, availability, insurance and licence details, internal notes and full job history for each contractor."
            bullets={['CSV import and export', 'Duplicate detection', 'Bulk category assignment and archiving', 'Self-service onboarding and profile links for contractors']}
            visual={<DirectoryVisual />} />
          <Split flip eyebrow="Job management" title="Every job, from draft to completed"
            body="List and calendar views, filters by status, category and team member, and a detail page with recipients, responses, messages, attachments and a full activity timeline."
            bullets={['Edit, duplicate, cancel, reopen and redistribute', 'Attachments visible to recipients, the assigned contractor, or your team only', 'Dashboard of what needs attention today']}
            visual={<JobsVisual />} />
        </div>
      </Section>

      <Section tone="surface" eyebrow="And the rest" title="The details that make it dependable">
        <FeatureGrid items={[
          { icon: CalendarClock, title: 'Automatic reminders', body: 'Upcoming-job reminders, unfilled alerts and reconfirmation nudges at the lead times you set, respecting your time zone and quiet hours.' },
          { icon: LayoutTemplate, title: 'Job templates', body: 'Save recurring jobs such as a move-out clean or listing photos, and create the next one in a few taps.' },
          { icon: MessagesSquare, title: 'Messaging center', body: 'A conversation per contractor with every notification, reply, delivery failure and opt-out. Send one-to-one operational messages.' },
          { icon: BarChart3, title: 'Analytics with definitions', body: 'Fill rate, time to first response, time to assignment and contractor responsiveness. Every number says how it is calculated.' },
          { icon: Users, title: 'Teams and roles', body: 'Owners, admins, members and view-only users. Belong to several organizations and switch between them.' },
          { icon: Palette, title: 'Your branding', body: 'Your business name, logo and accent colour on job pages and invitations, with readable contrast enforced.' },
          { icon: ShieldCheck, title: 'Consent ledger', body: 'Timestamp, source and exact consent wording stored for every contractor. STOP, START and HELP handled automatically.' },
          { icon: Lock, title: 'Private by design', body: 'Organizations are isolated from each other. Contractor links are personal, unguessable and expire.' },
          { icon: ListChecks, title: 'Reliable delivery', body: 'Messages are queued durably, retried only when it is safe, and never sent twice for the same event.' },
          { icon: FolderTree, title: 'Categories your way', body: 'Create, rename, merge and archive service categories as your network changes.' },
          { icon: FileSpreadsheet, title: 'Your data, exportable', body: 'Export contractors as CSV and your organization’s records as JSON whenever you need them.' },
          { icon: BellRing, title: 'Team notifications', body: 'Email alerts when a job is accepted, a contractor withdraws, or a job is still unfilled.' },
        ]} />
      </Section>
      <FinalCta />
    </>
  );
}
