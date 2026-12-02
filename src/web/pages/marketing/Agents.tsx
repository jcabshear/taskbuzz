import { Camera, Clock, Hammer, Sparkles, Users, FileText } from 'lucide-react';
import { Ctas, FeatureGrid, FinalCta, PageHero, Section, Split } from './sections';
import { JobsVisual, SmsPhone } from './Visuals';

export default function Agents() {
  return (
    <>
      <PageHero eyebrow="For real estate agents" title="Get the listing ready without working the phones." lead="Cleaning, staging, photos, a last-minute repair before the open house. Send each job to every contractor you trust and let the first available one take it."><Ctas /></PageHero>
      <Section eyebrow="Typical jobs" title="The work around every listing">
        <FeatureGrid items={[
          { icon: Sparkles, title: 'Pre-listing and move-out cleans', body: 'Send to your cleaners with the date, the city and the pay. The street address is shared with whoever accepts.' },
          { icon: Camera, title: 'Listing photography', body: 'Offer the shoot to your photographers at once, or directly to your first choice.' },
          { icon: Hammer, title: 'Repairs from the inspection', body: 'Ask your handymen and trades for interest or a quote, then choose who does the work.' },
          { icon: Clock, title: 'Same-day emergencies', body: 'Mark a job urgent and it goes out immediately, even during quiet hours.' },
          { icon: FileText, title: 'Repeatable templates', body: 'Save your standard jobs once. The next listing takes a few taps.' },
          { icon: Users, title: 'Solo or a whole brokerage', body: 'Work on your own, or share one contractor network across a team with roles and permissions.' },
        ]} />
      </Section>
      <Section tone="surface">
        <div className="space-y-16 sm:space-y-24">
          <Split eyebrow="From your phone" title="Dispatch between showings"
            body="TaskBuzz is designed for a phone as much as a desk. Create a job, pick recipients and send, then get on with your day while the answers come in."
            bullets={['Create Job is always one tap away', 'Email alerts when someone accepts or withdraws', 'A dashboard of what needs your attention']}
            visual={<JobsVisual />} />
          <Split flip eyebrow="For your contractors" title="Easier for them means faster for you"
            body="Contractors respond to a text. They do not need an app, an account or a password, so the people you rely on will actually use it."
            bullets={['One clear message per job', 'Accept or decline in a tap', 'They control their own availability and can opt out any time']}
            visual={<SmsPhone />} />
        </div>
      </Section>
      <FinalCta title="Your next listing, handled." />
    </>
  );
}
