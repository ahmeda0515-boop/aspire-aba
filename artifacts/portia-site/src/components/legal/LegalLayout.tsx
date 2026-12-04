import type { ReactNode } from "react";

/**
 * Shared layout for Privacy Policy, Terms of Service and HIPAA pages.
 * Uses the same Tailwind tokens as the rest of aspireaba.net
 * (bg-white, text-slate-*, text-primary, container mx-auto px-4 md:px-6).
 * Header and footer come from your existing app shell, so this only
 * renders the page body.
 */

export type LegalSection = {
  id: string;
  title: string;
  body: ReactNode;
};

type Props = {
  eyebrow: string;
  title: string;
  intro: ReactNode;
  lastUpdated: string;
  sections: LegalSection[];
};

export default function LegalLayout({ eyebrow, title, intro, lastUpdated, sections }: Props) {
  return (
    <div className="flex flex-col bg-white">
      <section className="pt-32 pb-12 md:pt-40 md:pb-16 bg-[#040B1B] text-white">
        <div className="container mx-auto px-4 md:px-6 max-w-4xl">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/5 border border-white/10 text-sm font-medium mb-6 text-slate-300">
            {eyebrow}
          </div>
          <h1 className="text-4xl md:text-5xl font-bold tracking-tight mb-4">{title}</h1>
          <div className="text-lg text-slate-300 leading-relaxed max-w-2xl">{intro}</div>
          <p className="mt-6 text-sm text-slate-400">Last updated: {lastUpdated}</p>
        </div>
      </section>

      <section className="py-16 md:py-20">
        <div className="container mx-auto px-4 md:px-6 max-w-4xl grid grid-cols-1 lg:grid-cols-[220px_1fr] gap-10">
          <nav aria-label="On this page" className="hidden lg:block">
            <div className="sticky top-28">
              <p className="text-xs font-semibold uppercase tracking-widest text-slate-500 mb-4">
                On this page
              </p>
              <ul className="space-y-2">
                {sections.map((s) => (
                  <li key={s.id}>
                    <a
                      href={`#${s.id}`}
                      className="text-sm text-slate-600 hover:text-primary transition-colors"
                    >
                      {s.title}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </nav>

          <article className="min-w-0 space-y-12">
            {sections.map((s) => (
              <section key={s.id} id={s.id} className="scroll-mt-28">
                <h2 className="text-2xl font-bold text-slate-900 tracking-tight mb-4">{s.title}</h2>
                <div className="space-y-4 text-slate-600 leading-relaxed [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:space-y-2 [&_a]:text-primary [&_a]:underline [&_strong]:text-slate-900">
                  {s.body}
                </div>
              </section>
            ))}
          </article>
        </div>
      </section>
    </div>
  );
}
