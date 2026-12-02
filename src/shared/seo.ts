/** Per-route metadata for the public marketing pages. Injected server-side so crawlers and link previews see it. */
export interface PageMeta { title: string; description: string }
export const DEFAULT_META: PageMeta = {
  title: 'TaskBuzz — Find the right contractor. Without the back and forth.',
  description: 'TaskBuzz helps real estate professionals send jobs to their own trusted contractor network by text and confirm an assignment in seconds. No app or account for contractors.',
};
export const MARKETING_META: Record<string, PageMeta> = {
  '/': DEFAULT_META,
  '/features': { title: 'Features — TaskBuzz', description: 'Contractor directory, one-tap job dispatch by SMS, first-to-accept assignment, backups, reminders, messaging history and analytics.' },
  '/how-it-works': { title: 'How it works — TaskBuzz', description: 'Create a job, text your whole contractor network at once, and let the first available contractor accept from their phone.' },
  '/for-real-estate-agents': { title: 'TaskBuzz for real estate agents', description: 'Get listings cleaned, photographed and repaired faster. Send one job to every contractor you trust and stop chasing replies.' },
  '/for-property-managers': { title: 'TaskBuzz for property managers', description: 'Dispatch turnovers, maintenance and inspections to your private vendor network and track every assignment through completion.' },
  '/pricing': { title: 'Pricing — TaskBuzz', description: 'TaskBuzz is in early access. Pricing will be announced before general availability.' },
  '/faq': { title: 'Frequently asked questions — TaskBuzz', description: 'How TaskBuzz works for businesses and contractors: accounts, text messages, consent, privacy and more.' },
  '/contact': { title: 'Contact — TaskBuzz', description: 'Get in touch with the TaskBuzz team.' },
  '/privacy': { title: 'Privacy Policy — TaskBuzz', description: 'How TaskBuzz collects, uses and protects information, including mobile numbers and SMS consent.' },
  '/terms': { title: 'Terms of Service — TaskBuzz', description: 'The terms that govern use of TaskBuzz.' },
  '/sms-terms': { title: 'SMS Terms — TaskBuzz', description: 'TaskBuzz text messaging program terms: what we send, frequency, rates, and how to opt out with STOP or get HELP.' },
  '/login': { title: 'Sign in — TaskBuzz', description: 'Sign in to TaskBuzz.' },
  '/signup': { title: 'Create your account — TaskBuzz', description: 'Start sending jobs to your contractor network with TaskBuzz.' },
};
export const SITEMAP_PATHS = ['/', '/features', '/how-it-works', '/for-real-estate-agents', '/for-property-managers', '/pricing', '/faq', '/contact', '/privacy', '/terms', '/sms-terms'];
