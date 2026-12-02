import DispatchDemo from './DispatchDemo';
import { Container, Ctas, FinalCta, PageHero, Section, Split, Steps } from './sections';
import { JobPagePhone, PreviewVisual, SmsPhone } from './Visuals';

export default function HowItWorks() {
  return (
    <>
      <PageHero eyebrow="How it works" title="Create a job. Text your network. Get a yes." lead="Three steps for you, one tap for your contractor."><Ctas secondary={{ to: '/features', label: 'Browse features' }} /></PageHero>

      <Section>
        <Steps steps={[
          { title: 'Build your network', body: 'Add the contractors you already trust, import a spreadsheet, or share an onboarding link. Contractors choose their services and opt in to text messages.' },
          { title: 'Create and send a job', body: 'Enter a title, when, where and the pay. Pick who should hear about it. Review the recipients and the message, then send.' },
          { title: 'A contractor accepts', body: 'Contractors open their personal link and tap Accept. The first one gets the job, you get a confirmation, and everyone else sees it has been filled.' },
        ]} />
        <div className="mt-12 rounded-2xl border border-line bg-surface p-4 shadow-sm sm:p-8"><Container className="max-w-4xl !px-0"><DispatchDemo /></Container></div>
      </Section>

      <Section tone="surface" eyebrow="Step by step" title="What each side sees">
        <div className="space-y-16 sm:space-y-24">
          <Split eyebrow="You" title="Review before anything is sent"
            body="TaskBuzz lists who will receive the job and who will not, with the reason. You see the exact text message and how many message segments it uses."
            bullets={['Contractors without consent are never texted', 'Non-urgent jobs wait until quiet hours end', 'Internal notes are never included']}
            visual={<PreviewVisual />} />
          <Split flip eyebrow="Your contractor" title="A short text with one link"
            body="The message names your business, the job, the time, the city and the pay. It always includes how to opt out."
            bullets={['Sent from TaskBuzz on your behalf', 'A personal link that only works for that contractor and that job', 'Reply STOP to opt out, HELP for help']}
            visual={<SmsPhone />} />
          <Split eyebrow="Your contractor" title="Accept, decline, or join the backup list"
            body="The job page loads fast on any phone. Accepting takes one deliberate tap; simply opening the link never accepts anything."
            bullets={['Street address and access notes are revealed after accepting', 'A confirmation text follows', 'They can tell you from the same link if they can no longer make it']}
            visual={<JobPagePhone accepted />} />
        </div>
      </Section>

      <Section eyebrow="Afterwards" title="Managing the job through to done">
        <Steps steps={[
          { title: 'Before the job', body: 'Assigned contractors get reminders at the lead times you choose. If you change the time or place, they are asked to reconfirm.' },
          { title: 'If plans change', body: 'When a contractor withdraws the job reopens and you are told. Offer it to the backup list, send it to more people, or assign someone yourself.' },
          { title: 'When it’s finished', body: 'Mark the job in progress and completed. The timeline keeps every message, response and change for your records.' },
        ]} />
      </Section>
      <FinalCta />
    </>
  );
}
