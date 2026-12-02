import { Building2, MessageSquareText, Users, UsersRound } from 'lucide-react';
import { Link } from 'react-router';
import { Button, Notice } from '../../ui';
import { Ctas, FeatureGrid, FinalCta, PageHero, Section } from './sections';

export default function Pricing() {
  return (
    <>
      <PageHero eyebrow="Pricing" title="Pricing is being finalized." lead="TaskBuzz is in early access. We have not published plans or prices yet, and we would rather say so than show numbers that might change.">
        <Ctas secondary={{ to: '/contact', label: 'Contact us' }} />
      </PageHero>
      <Section eyebrow="What to expect" title="What plans will be based on" lead="We will announce pricing before general availability. Plans are expected to scale with how you use TaskBuzz:">
        <FeatureGrid cols={2} items={[
          { icon: Building2, title: 'Your organization', body: 'Plans are per organization, so an individual agent and a multi-office brokerage each pay for what fits.' },
          { icon: UsersRound, title: 'Team members', body: 'The number of people on your team who create and manage jobs.' },
          { icon: Users, title: 'Contractor network size', body: 'How many active contractors you keep in your directory.' },
          { icon: MessageSquareText, title: 'Text message usage', body: 'Text messages cost money to send. Plans are expected to include a messaging allowance, with usage beyond it billed separately.' },
        ]} />
        <div className="mt-10 max-w-2xl space-y-4">
          <Notice tone="honey">Nothing on this page is a price quote or a commitment. Early-access organizations will be told about pricing in advance of any charge.</Notice>
          <p className="text-ink-soft">Monthly and annual billing are planned. TaskBuzz does not charge contractors, and does not process payments between businesses and contractors.</p>
        </div>
      </Section>
      <Section tone="surface" eyebrow="In the meantime" title="Try it with your own network">
        <div className="max-w-2xl">
          <p className="text-[17px] leading-relaxed text-ink-soft">Create an organization, add your contractors and send jobs. If you have questions about volume, multiple offices or messaging requirements, we are happy to talk.</p>
          <div className="mt-6 flex flex-wrap gap-3"><Button variant="primary" size="lg" to="/signup">Get started</Button><Button size="lg" to="/contact">Talk to us</Button></div>
          <p className="mt-6 text-sm text-muted">See also the <Link to="/faq">FAQ</Link>.</p>
        </div>
      </Section>
      <FinalCta />
    </>
  );
}
