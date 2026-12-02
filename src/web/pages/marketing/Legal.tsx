import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Notice } from '../../ui';
import { Container } from './sections';

const UPDATED = 'December 2, 2026';
const support = <a href="mailto:support@taskbuzz.app">support@taskbuzz.app</a>;

function Doc({ title, intro, children }: { title: string; intro: ReactNode; children: ReactNode }) {
  return (
    <article>
      <header className="border-b border-line bg-surface">
        <Container narrow className="py-12 sm:py-16">
          <h1 className="text-[34px] leading-tight sm:text-5xl">{title}</h1>
          <p className="mt-3 text-sm text-muted">Last updated {UPDATED}</p>
          <div className="mt-6"><Notice tone="honey"><strong className="font-semibold">Draft pending legal review — last updated {UPDATED}.</strong> This document describes how TaskBuzz works today and will be finalized by counsel before general availability.</Notice></div>
          <p className="mt-6 text-[17px] leading-relaxed text-ink-soft">{intro}</p>
        </Container>
      </header>
      <Container narrow className="py-12 sm:py-16">
        <div className="space-y-10 text-[16px] leading-relaxed text-ink-soft [&_a]:font-medium [&_a]:text-ink [&_h2]:mb-3 [&_h2]:text-xl [&_h2]:text-ink [&_li]:mt-1.5 [&_p+p]:mt-3 [&_strong]:font-semibold [&_strong]:text-ink [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:pl-5">{children}</div>
      </Container>
    </article>
  );
}
const S = ({ n, title, children }: { n: number; title: string; children: ReactNode }) => <section><h2>{n}. {title}</h2>{children}</section>;

export function Privacy() {
  return (
    <Doc title="Privacy Policy" intro={<>This policy explains what information TaskBuzz (“TaskBuzz”, “we”) collects, how we use it and the choices you have. It covers businesses that use TaskBuzz (“organizations”), their team members, and the contractors they invite.</>}>
      <S n={1} title="Who is responsible for your information">
        <p>Organizations decide which contractors to add and which jobs to send. For the contractor and job information an organization puts into TaskBuzz, the organization is responsible for that information and TaskBuzz processes it on the organization’s behalf. For account, billing and platform-security information, TaskBuzz is responsible.</p>
      </S>
      <S n={2} title="Information we collect">
        <p><strong>Team members.</strong> Name, email address, a hashed password, the organizations you belong to and your role, sign-in times, IP address and browser information for security.</p>
        <p><strong>Organizations.</strong> Business name, time zone, contact details, logo and accent colour, settings, usage counts and, if billing is enabled in the future, subscription information.</p>
        <p><strong>Contractors.</strong> Name, company, mobile number, email address, service categories, specialties, service areas, availability, insurance and licence details and any documents uploaded, notes written by the organization, and job history. Each organization keeps its own separate record of a contractor.</p>
        <p><strong>SMS consent records.</strong> When a contractor opts in or out we record the mobile number, the date and time, the source (for example the onboarding form or a STOP reply), the exact consent wording and its version, and the IP address and browser used.</p>
        <p><strong>Jobs and messages.</strong> Job details entered by organizations (including property addresses and access instructions), attachments, who was invited, responses and quotes, the text messages sent and received, and their delivery status.</p>
        <p><strong>Technical data.</strong> Server logs with request times, IP addresses and error information. We use a session cookie that is strictly necessary to keep team members signed in. We do not use advertising cookies or third-party analytics trackers.</p>
      </S>
      <S n={3} title="How we use information">
        <ul>
          <li>To provide the service: sending job notifications, showing job pages, recording responses and assignments, and sending reminders.</li>
          <li>To honour communication choices, including enforcing opt-outs.</li>
          <li>To secure the service, prevent abuse, and investigate errors and failed deliveries.</li>
          <li>To provide support and send service-related email such as verification, password reset and job alerts.</li>
          <li>To measure usage, including message volume and estimated messaging cost per organization.</li>
        </ul>
        <p>We do not sell personal information and we do not use contractor information for advertising.</p>
      </S>
      <S n={4} title="Mobile numbers and text messaging">
        <p>We text a contractor only after they have given consent, and only operational messages about job opportunities, assignments, scheduling and related notifications. See the <Link to="/sms-terms">SMS Terms</Link>.</p>
        <p><strong>No mobile information will be shared with third parties or affiliates for marketing or promotional purposes.</strong> Text messaging opt-in data and consent are not shared with any third party, other than the service providers that deliver our messages as described below.</p>
      </S>
      <S n={5} title="How information is shared">
        <ul>
          <li><strong>Within an organization.</strong> Team members can see their organization’s contractors, jobs and messages according to their role.</li>
          <li><strong>With contractors.</strong> A contractor invited to a job sees the organization’s name and branding and the job details. The street address and access instructions are shown only to a contractor who holds the assignment. Internal notes are never shown.</li>
          <li><strong>Between organizations.</strong> Never. One organization cannot see another organization’s contractors, jobs, notes or messages, even when they work with the same person.</li>
          <li><strong>Service providers.</strong> Cloudflare (hosting, database, file storage and email delivery) and Twilio (text message delivery) process information for us under their terms. If billing is introduced, a payment processor will handle payment details.</li>
          <li><strong>Legal.</strong> When required by law, or to protect the rights, safety and security of TaskBuzz, its users or the public.</li>
        </ul>
      </S>
      <S n={6} title="Contractor links">
        <p>Job, onboarding and profile links contain a random token that identifies one contractor. Anyone with the link can view that page, so contractors should not forward their links. Links expire, can be revoked, and are excluded from search engines and caching.</p>
      </S>
      <S n={7} title="Retention">
        <p>We keep organization data for as long as the organization’s account is active. Consent and opt-out records are kept for as long as needed to demonstrate compliance with messaging rules. When an organization is deleted, access ends immediately and its records are removed under our retention procedure, except where we must keep limited records (such as opt-outs and audit logs) for legal or security reasons.</p>
      </S>
      <S n={8} title="Your choices and rights">
        <ul>
          <li><strong>Contractors</strong> can reply STOP to opt out of texts, update their details and preferences through their profile link, or ask the organization that added them to correct or remove their record. You can also contact us at {support}.</li>
          <li><strong>Team members</strong> can update their profile, change their password and delete their account in settings.</li>
          <li><strong>Organizations</strong> can export their data and delete the organization.</li>
        </ul>
        <p>Depending on where you live, you may have rights to access, correct, delete or receive a copy of your personal information. Contact {support} and we will respond or direct your request to the responsible organization.</p>
      </S>
      <S n={9} title="Security">
        <p>We use encryption in transit, hashed passwords, role-based access, organization-level isolation, signed webhooks, and audit logging of administrative access. Uploaded documents and attachments are not publicly accessible. No system is perfectly secure; please tell us at {support} if you believe your information is at risk.</p>
      </S>
      <S n={10} title="Children">
        <p>TaskBuzz is a business tool and is not directed to children under 16. We do not knowingly collect their information.</p>
      </S>
      <S n={11} title="Changes and contact">
        <p>We will post changes on this page and update the date above. For material changes we will notify organization owners by email. Questions: {support}.</p>
      </S>
    </Doc>
  );
}

export function Terms() {
  return (
    <Doc title="Terms of Service" intro={<>These terms govern use of TaskBuzz by businesses and their team members. By creating an account or using the service you agree to them. Contractors who receive messages through TaskBuzz are covered by the <Link to="/sms-terms">SMS Terms</Link> and the <Link to="/privacy">Privacy Policy</Link>.</>}>
      <S n={1} title="The service">
        <p>TaskBuzz lets an organization keep a private directory of contractors, create jobs, send job notifications by text message to contractors who have consented, and record responses and assignments. TaskBuzz is not a contractor marketplace, an employer, a staffing agency, or a party to any agreement between an organization and a contractor.</p>
      </S>
      <S n={2} title="Accounts">
        <p>You must provide accurate information, keep your password confidential and be authorized to act for your organization. Organization owners control who is on the team and what they can do. You are responsible for activity under your account.</p>
      </S>
      <S n={3} title="Your responsibilities when messaging contractors">
        <ul>
          <li>Only add contractors you have a genuine business relationship with.</li>
          <li>Do not record SMS consent on a contractor’s behalf unless they actually gave it; when you do, describe accurately how it was obtained.</li>
          <li>Use TaskBuzz for operational communication about jobs. Do not use it for marketing, promotions, or unsolicited messages.</li>
          <li>Do not attempt to contact a contractor through TaskBuzz after they have opted out.</li>
          <li>Comply with the laws that apply to your messages, including the U.S. Telephone Consumer Protection Act and carrier rules.</li>
        </ul>
        <p>We may limit or suspend messaging that appears to violate these rules or carrier requirements.</p>
      </S>
      <S n={4} title="Acceptable use">
        <p>You may not misuse the service, including by attempting to access another organization’s data, interfering with the service, uploading malicious files, sending unlawful or deceptive content, or reselling the service without our agreement.</p>
      </S>
      <S n={5} title="Your content">
        <p>You keep ownership of the information you put into TaskBuzz. You give us permission to host, process and transmit it as needed to provide the service. You are responsible for having the right to share it, including property addresses and access instructions.</p>
      </S>
      <S n={6} title="Contractors, jobs and compensation">
        <p>Organizations and contractors deal with each other directly. TaskBuzz does not vet, supervise or guarantee contractors or their work, and does not verify insurance or licensing information entered into the service. Compensation shown on a job is informational; TaskBuzz does not process payments between organizations and contractors and is not responsible for them.</p>
      </S>
      <S n={7} title="Message delivery">
        <p>Text messages are delivered by telecommunications carriers and third-party providers. Delivery can be delayed or fail for reasons outside our control. Do not rely on TaskBuzz as the only means of communication for emergencies or safety-critical situations.</p>
      </S>
      <S n={8} title="Fees">
        <p>TaskBuzz is currently in early access and pricing has not been finalized. We will give notice before introducing any fees, and you will be able to decide whether to continue.</p>
      </S>
      <S n={9} title="Suspension and termination">
        <p>You may stop using TaskBuzz and delete your organization at any time. We may suspend or terminate access for violations of these terms, risk to the service or other users, or legal requirements. Where practical we will give notice and an opportunity to export your data.</p>
      </S>
      <S n={10} title="Disclaimers">
        <p>The service is provided “as is” and “as available”. To the extent permitted by law, we disclaim all warranties, express or implied, including merchantability, fitness for a particular purpose and non-infringement.</p>
      </S>
      <S n={11} title="Limitation of liability">
        <p>To the extent permitted by law, TaskBuzz will not be liable for indirect, incidental, special, consequential or punitive damages, or for lost profits, revenue, data or goodwill. Our total liability for any claim relating to the service is limited to the greater of the amount you paid us for the service in the twelve months before the claim, or one hundred U.S. dollars.</p>
      </S>
      <S n={12} title="Indemnity">
        <p>You agree to defend and indemnify TaskBuzz against claims arising from your content, your messages to contractors, your dealings with contractors, or your violation of these terms or the law.</p>
      </S>
      <S n={13} title="Changes">
        <p>We may update these terms. We will post the new version here and, for material changes, notify organization owners by email before they take effect. Continued use after that date means you accept the changes.</p>
      </S>
      <S n={14} title="Contact">
        <p>Questions about these terms: {support}.</p>
      </S>
    </Doc>
  );
}

export function SmsTerms() {
  return (
    <Doc title="SMS Terms" intro={<>These terms apply to text messages sent through TaskBuzz to contractors on behalf of the businesses they work with.</>}>
      <S n={1} title="Program name and description">
        <p><strong>Program: TaskBuzz Job Notifications.</strong> When you opt in, TaskBuzz sends you text messages on behalf of a business you work with (the business is named in each job notification). Messages are about job opportunities, assignment confirmations, schedule changes, cancellations, reminders and related operational notices, plus one-to-one replies from that business. We do not send marketing or promotional messages.</p>
      </S>
      <S n={2} title="How you opt in">
        <p>You opt in by checking the consent box on a business’s TaskBuzz onboarding form or on your TaskBuzz profile page, or by giving your consent to the business directly, which the business then records. The box is never pre-checked. <strong>Consent is not a condition of purchase or of working with any business.</strong> After you opt in you will receive a confirmation message.</p>
      </S>
      <S n={3} title="Message frequency">
        <p><strong>Message frequency varies.</strong> It depends on how many jobs the businesses you work with send and on the jobs you accept.</p>
      </S>
      <S n={4} title="Cost">
        <p><strong>Message and data rates may apply.</strong> TaskBuzz does not charge you for messages, but your mobile carrier may, depending on your plan.</p>
      </S>
      <S n={5} title="How to opt out">
        <p><strong>Reply STOP to any message to opt out.</strong> You will receive one final message confirming that you have been unsubscribed, and then no more messages from that TaskBuzz number. STOP applies to every business that messages you through the same TaskBuzz number. The words STOPALL, UNSUBSCRIBE, CANCEL, END and QUIT work the same way.</p>
        <p>To opt back in, reply START. You can also turn text messages on or off from your TaskBuzz profile link.</p>
      </S>
      <S n={6} title="How to get help">
        <p><strong>Reply HELP for help</strong>, or contact {support}. For questions about a specific job, contact the business that offered it.</p>
      </S>
      <S n={7} title="Carriers">
        <p>Messages are supported on major U.S. carriers, though not every carrier or device may be supported. <strong>Carriers are not liable for delayed or undelivered messages.</strong> Delivery is not guaranteed.</p>
      </S>
      <S n={8} title="Your number">
        <p>If you change or give up your mobile number, reply STOP first or tell the business, so that messages are not sent to the number’s next owner.</p>
      </S>
      <S n={9} title="Privacy">
        <p>We record your consent and opt-out choices. No mobile information will be shared with third parties or affiliates for marketing or promotional purposes. See the <Link to="/privacy">Privacy Policy</Link> for details.</p>
      </S>
      <S n={10} title="Changes and contact">
        <p>We may update these terms and will post changes here. Questions: {support}. See also the <Link to="/terms">Terms of Service</Link>.</p>
      </S>
    </Doc>
  );
}
