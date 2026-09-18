import therapySessionImg from "@assets/generated_images/therapy_session.png";

export default function About() {
  return (
    <div className="flex flex-col bg-white min-h-screen">
      {/* Hero */}
      <section className="pt-32 pb-20 md:pt-40 md:pb-32 bg-[#040B1B] text-white">
        <div className="container mx-auto px-4 md:px-6">
          <div className="max-w-3xl mx-auto text-center">
            <h1 className="text-4xl md:text-6xl font-bold tracking-tight mb-8">
              Care teams deserve <br />
              <span className="text-primary">clarity, not complexity.</span>
            </h1>
            <p className="text-xl text-slate-300 leading-relaxed">
              Aspire brings the day-to-day work of care into one connected place so teams can stay aligned, accountable, and focused on each learner.
            </p>
          </div>
        </div>
      </section>

      {/* Story & Image */}
      <section className="py-20 md:py-32 bg-slate-50">
        <div className="container mx-auto px-4 md:px-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-16 items-center max-w-6xl mx-auto">

            <div className="relative">
              <div className="absolute inset-0 bg-secondary/10 rounded-[40px] transform translate-x-4 translate-y-4 -z-10"></div>
              <img
                src={therapySessionImg}
                alt="Therapy session with child"
                className="rounded-[40px] shadow-xl w-full object-cover aspect-[4/5] md:aspect-square"
              />
            </div>

            <div>
              <div className="inline-block px-4 py-1.5 rounded-full bg-primary/10 text-primary text-sm font-bold tracking-wide uppercase mb-6">
                Our Story
              </div>
              <h2 className="text-3xl md:text-4xl font-bold text-foreground mb-6 leading-tight">
                Centered on the work that happens between every session.
              </h2>
              <div className="space-y-6 text-lg text-muted-foreground leading-relaxed">
                <p>
                  Great care depends on more than good intentions. It depends on records that are easy to find, plans that remain current, and teams that can see what needs attention next.
                </p>
                <p>
                  Aspire was created to reduce the friction between documentation, programs, data collection, and the operational work that keeps a practice moving.
                </p>
                <p className="font-medium text-foreground">
                  One workspace for the details that make care consistent.
                </p>
                <p>
                  From mobile data collection to progress reviews, team permissions, and compliance readiness, Aspire helps clinics turn everyday activity into a clear next step.
                </p>
              </div>
            </div>

          </div>
        </div>
      </section>

      {/* Values */}
      <section className="py-24 bg-white">
        <div className="container mx-auto px-4 md:px-6">
          <div className="max-w-3xl mx-auto text-center mb-16">
            <h2 className="text-3xl md:text-5xl font-bold mb-6">Why clinics trust Aspire</h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-10 max-w-5xl mx-auto">
            <div className="p-8 rounded-3xl bg-slate-50 border border-border">
              <div className="w-12 h-12 rounded-full bg-primary text-white flex items-center justify-center font-bold text-xl mb-6">1</div>
              <h3 className="text-xl font-bold mb-3">Care stays connected</h3>
              <p className="text-muted-foreground">Notes, programs, learner progress, and responsibilities stay connected instead of scattered across tools.</p>
            </div>
            <div className="p-8 rounded-3xl bg-slate-50 border border-border">
              <div className="w-12 h-12 rounded-full bg-primary text-white flex items-center justify-center font-bold text-xl mb-6">2</div>
              <h3 className="text-xl font-bold mb-3">Progress is visible</h3>
              <p className="text-muted-foreground">Teams can move from day-to-day data to a clearer picture of learner progress without extra reporting work.</p>
            </div>
            <div className="p-8 rounded-3xl bg-slate-50 border border-border">
              <div className="w-12 h-12 rounded-full bg-primary text-white flex items-center justify-center font-bold text-xl mb-6">3</div>
              <h3 className="text-xl font-bold mb-3">Teams stay accountable</h3>
              <p className="text-muted-foreground">Role-based access and organization controls help every clinic work confidently as it grows.</p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
