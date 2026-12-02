import { Link } from 'react-router';
import type { ReactNode } from 'react';

export const FAQS: { group: string; items: { q: string; a: ReactNode }[] }[] = [
  {
    group: 'The basics',
    items: [
      { q: 'What is TaskBuzz?', a: <p>TaskBuzz is a job dispatch tool for real estate professionals. You keep a private directory of the contractors you already work with, create a job, and TaskBuzz texts it to the contractors you choose. They respond from a link in the text and you see who accepted.</p> },
      { q: 'Is TaskBuzz a contractor marketplace?', a: <p>No. TaskBuzz does not find contractors for you and does not list your contractors publicly. It only sends jobs to people you have added to your own network, and no other business can see your contractors, jobs or notes.</p> },
      { q: 'Who is it for?', a: <p>Individual real estate agents, brokerages, property managers and similar businesses that regularly need cleaners, handymen, photographers, landscapers and other trades on short notice.</p> },
    ],
  },
  {
    group: 'For contractors',
    items: [
      { q: 'Do contractors need to download an app or create an account?', a: <p>No. Contractors receive a text message with a personal link. Opening it shows the job on a mobile web page where they can accept or decline. There is no app to install, no password, and no dashboard to learn.</p> },
      { q: 'How do contractors join my network?', a: <><p>You share an onboarding link, by email, on your website, or in person. The contractor enters their details, picks the services they offer, and chooses whether to receive text messages.</p><p>You can also add contractors yourself or import a CSV, but adding someone to your directory never counts as their consent to be texted.</p></> },
      { q: 'What does a contractor see before and after accepting?', a: <><p>Before accepting: the job title, description, city, schedule, estimated duration and pay. After accepting: the street address and any access instructions you entered.</p><p>Your internal notes are never shown to contractors.</p></> },
      { q: 'Can opening the link accept a job by accident?', a: <p>No. Opening a link only displays the job. Accepting requires pressing the Accept button, so link previews and security scanners cannot claim a job.</p> },
    ],
  },
  {
    group: 'Text messages and consent',
    items: [
      { q: 'Do contractors have to agree to receive texts?', a: <p>Yes. TaskBuzz only texts contractors who have given explicit consent, normally through an unchecked-by-default box on the onboarding form. The time, source and exact wording of each consent are recorded. Consent is never a condition of working with you.</p> },
      { q: 'How do contractors stop the messages?', a: <p>They reply STOP to any message. TaskBuzz stops texting that number immediately, and your team cannot override it. Contractors can reply START to opt back in, or HELP for help. They can also switch texts off from their own profile link.</p> },
      { q: 'What kinds of messages are sent?', a: <p>Operational messages only: new job opportunities, assignment confirmations, schedule changes, cancellations, reminders, and one-to-one replies from your team. TaskBuzz is not a marketing or bulk broadcast tool. See the <Link to="/sms-terms">SMS Terms</Link>.</p> },
    ],
  },
  {
    group: 'Dispatching jobs',
    items: [
      { q: 'What happens when two contractors accept at the same moment?', a: <p>Only the number of contractors you asked for can be assigned. The first valid acceptance wins and everyone else sees that the job has been filled. This is enforced in the database, not just on screen.</p> },
      { q: 'Does the first person to accept always get the job?', a: <><p>That is the default, but you choose the mode for each job:</p><p><strong>First to accept</strong>: the first contractor to accept is assigned. <strong>I’ll choose</strong>: contractors express interest or send a quote and you pick. <strong>Multiple contractors</strong>: the job stays open until every position is filled. <strong>Direct offer</strong>: one specific contractor is asked to confirm or decline.</p></> },
      { q: 'What if the assigned contractor cancels?', a: <p>The job reopens and you are notified. If other contractors joined the backup list, you can offer the job to the next one or to all of them. TaskBuzz never assigns a backup automatically; they still have to accept.</p> },
      { q: 'What if I change the job after someone has accepted?', a: <p>If you change something the contractor relies on, such as the time, address or pay, TaskBuzz texts them the update and asks them to reconfirm.</p> },
    ],
  },
  {
    group: 'Payments, data and pricing',
    items: [
      { q: 'Does TaskBuzz pay contractors or process payments?', a: <p>No. The pay shown on a job is information for the contractor. TaskBuzz does not move money between businesses and contractors.</p> },
      { q: 'Is my data separate from other businesses?', a: <p>Yes. Each organization has its own contractors, jobs, messages and settings. If the same contractor works with two businesses, each business has its own private record and neither can see the other’s.</p> },
      { q: 'Can I export or delete my data?', a: <p>Organization admins can export contractors, jobs and message history, and owners can delete the organization. See the <Link to="/privacy">Privacy Policy</Link>.</p> },
      { q: 'How much does it cost?', a: <p>TaskBuzz is in early access and pricing has not been finalized. See <Link to="/pricing">Pricing</Link> for what plans will be based on.</p> },
    ],
  },
];
