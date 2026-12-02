import { LifeBuoy, Mail, MessageSquareOff, Scale } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { PageHero, Section } from './sections';

function Card({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <article className="rounded-xl border border-line bg-surface p-6 shadow-xs">
      <span className="hex mb-4 flex size-11 items-center justify-center bg-honey-100 text-honey-800"><Icon className="size-5" aria-hidden /></span>
      <h2 className="text-lg">{title}</h2>
      <div className="mt-2 space-y-3 leading-relaxed text-ink-soft">{children}</div>
    </article>
  );
}
const mail = (subject: string, label = 'support@taskbuzz.app') => <a href={`mailto:support@taskbuzz.app?subject=${encodeURIComponent(subject)}`} className="inline-flex min-h-11 items-center font-semibold text-ink">{label}</a>;

export default function Contact() {
  return (
    <>
      <PageHero eyebrow="Contact" title="Talk to the TaskBuzz team" lead="We answer by email. Tell us a little about your business and what you need, and a person will reply." />
      <Section>
        <div className="grid gap-6 md:grid-cols-2">
          <Card icon={Mail} title="Sales and early access">
            <p>Questions about using TaskBuzz for your brokerage or property management company, multiple offices, or messaging volume.</p>
            <p>{mail('TaskBuzz for my business')}</p>
          </Card>
          <Card icon={LifeBuoy} title="Help with your account">
            <p>Already using TaskBuzz? Include your organization name and, if it is about a specific job, its title and date. Please do not email passwords.</p>
            <p>{mail('Help with my TaskBuzz account')}</p>
          </Card>
          <Card icon={MessageSquareOff} title="Contractors: stop or manage texts">
            <p>Reply <strong>STOP</strong> to any TaskBuzz message to opt out immediately, or <strong>HELP</strong> for help. You can also change your details and preferences from the profile link on any job page.</p>
            <p>Questions about a particular job are best sent to the business that offered it. For anything else: {mail('Contractor question')}</p>
          </Card>
          <Card icon={Scale} title="Privacy and legal">
            <p>Requests about your personal information, or questions about our <Link to="/privacy">Privacy Policy</Link>, <Link to="/terms">Terms of Service</Link> or <Link to="/sms-terms">SMS Terms</Link>.</p>
            <p>{mail('Privacy request')}</p>
          </Card>
        </div>
      </Section>
    </>
  );
}
