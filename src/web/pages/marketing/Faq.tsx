import { Link } from 'react-router';
import { FAQS } from './content';
import { FaqList, FinalCta, PageHero, Section } from './sections';

export default function Faq() {
  return (
    <>
      <PageHero eyebrow="FAQ" title="Frequently asked questions" lead={<>How TaskBuzz works for businesses and for contractors. Can’t find an answer? <Link to="/contact" className="font-medium text-ink">Get in touch</Link>.</>} />
      <Section>
        <div className="mx-auto max-w-3xl space-y-12">
          {FAQS.map((g) => (
            <section key={g.group} aria-labelledby={`faq-${g.group}`}>
              <h2 id={`faq-${g.group}`} className="mb-4 text-xl">{g.group}</h2>
              <FaqList items={g.items} />
            </section>
          ))}
        </div>
      </Section>
      <FinalCta />
    </>
  );
}
