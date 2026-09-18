import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function Pricing() {
  return (
    <div className="flex flex-col bg-slate-50 min-h-screen">
      {/* Header */}
      <section className="pt-32 pb-16 md:pt-40 md:pb-24 bg-white border-b border-border">
        <div className="container mx-auto px-4 md:px-6">
          <div className="max-w-3xl mx-auto text-center">
            <h1 className="text-4xl md:text-6xl font-bold tracking-tight mb-6">
              Simple, transparent pricing.
            </h1>
            <p className="text-xl text-muted-foreground leading-relaxed">
              No startup fees for our core platform. Month-to-month contracts.
              Start with what you need and scale as your clinic grows.
            </p>
          </div>
        </div>
      </section>

      {/* Pricing Cards */}
      <section className="py-16 md:py-24 -mt-10">
        <div className="container mx-auto px-4 md:px-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 max-w-6xl mx-auto items-start">

            {/* Core */}
            <div className="bg-white rounded-3xl p-8 md:p-10 border border-border shadow-sm flex flex-col">
              <div className="mb-8">
                <h3 className="text-2xl font-bold text-foreground mb-2">Data Collection & Practice Management</h3>
                <p className="text-muted-foreground text-sm">Everything you need to run your clinic.</p>
              </div>

              <div className="flex items-baseline gap-2 mb-2">
                <span className="text-5xl font-bold text-foreground">$30</span>
                <span className="text-lg text-muted-foreground font-medium">USD</span>
              </div>
              <p className="text-sm text-slate-500 mb-8">/ client / month (1 learner minimum)</p>

              <div className="w-full bg-slate-100 p-4 rounded-xl mb-8 text-center text-sm font-medium text-slate-700">
                Month-to-month contract. No startup fees.
              </div>

              <ul className="space-y-4 mb-10 flex-1">
                {[
                  "Unlimited users",
                  "AI-generated session summaries",
                  "Automated scheduling & billing rules",
                  "Authorization utilization tracking",
                  "Revenue cycle management",
                  "Mobile app (online + offline)",
                  "Real-time data & graphs",
                  "Parent access portal"
                ].map((item, i) => (
                  <li key={i} className="flex items-start gap-3">
                    <CheckCircle2 className="w-5 h-5 text-secondary shrink-0 mt-0.5" />
                    <span className="text-slate-700">{item}</span>
                  </li>
                ))}
              </ul>

              <Button size="lg" className="w-full rounded-full h-14 bg-primary hover:bg-primary/90 text-white font-semibold">
                Start Free Trial
              </Button>
            </div>

            {/* Full Service */}
            <div className="bg-[#040B1B] text-white rounded-3xl p-8 md:p-10 border border-[#040B1B] shadow-2xl flex flex-col relative transform lg:-translate-y-6">
              <div className="absolute top-0 right-0 bg-secondary text-[#040B1B] text-sm font-bold px-4 py-2 rounded-bl-xl rounded-tr-3xl">
                Most Popular
              </div>
              <div className="mb-8 mt-2">
                <h3 className="text-2xl font-bold mb-2">Full-Service Insurance Billing</h3>
                <p className="text-slate-400 text-sm">We handle the heavy lifting for you.</p>
              </div>

              <div className="flex items-baseline gap-2 mb-2">
                <span className="text-5xl font-bold">%</span>
              </div>
              <p className="text-sm text-slate-400 mb-8">Percentage of claims paid</p>

              <div className="w-full bg-white/10 p-4 rounded-xl mb-8 text-center text-sm font-medium text-slate-200 backdrop-blur-sm border border-white/5">
                Annual contract. $300 implementation fee.
              </div>

              <ul className="space-y-4 mb-10 flex-1">
                {[
                  "Everything in Practice Management",
                  "All billing staff are USA-based",
                  "Monthly meeting with USA Billing Rep",
                  "Claim submission & tracking",
                  "Denial management & appeals",
                  "Payment posting"
                ].map((item, i) => (
                  <li key={i} className="flex items-start gap-3">
                    <CheckCircle2 className="w-5 h-5 text-secondary shrink-0 mt-0.5" />
                    <span className="text-slate-200">{item}</span>
                  </li>
                ))}
              </ul>

              <Button size="lg" className="w-full rounded-full h-14 bg-white text-[#040B1B] hover:bg-slate-100 font-semibold shadow-lg">
                Contact Sales
              </Button>
            </div>

            {/* Self Service */}
            <div className="bg-white rounded-3xl p-8 md:p-10 border border-border shadow-sm flex flex-col">
              <div className="mb-8">
                <h3 className="text-2xl font-bold text-foreground mb-2">Self-Service Medical Billing</h3>
                <p className="text-muted-foreground text-sm">For clinics with an in-house biller.</p>
              </div>

              <div className="flex items-baseline gap-2 mb-2">
                <span className="text-5xl font-bold text-foreground">Fee</span>
              </div>
              <p className="text-sm text-slate-500 mb-8">Per transaction fee</p>

              <div className="w-full bg-slate-100 p-4 rounded-xl mb-8 text-center text-sm font-medium text-slate-700">
                Month-to-month. $300 implementation + $100 annual fee.
              </div>

              <ul className="space-y-4 mb-10 flex-1">
                {[
                  "Everything in Practice Management",
                  "Connect directly with clearinghouse",
                  "Designed for in-house billers",
                  "Upgrade to full-service at any time",
                  "EDI enrollment support",
                  "Batch claim submission"
                ].map((item, i) => (
                  <li key={i} className="flex items-start gap-3">
                    <CheckCircle2 className="w-5 h-5 text-secondary shrink-0 mt-0.5" />
                    <span className="text-slate-700">{item}</span>
                  </li>
                ))}
              </ul>

              <Button variant="outline" size="lg" className="w-full rounded-full h-14 font-semibold border-slate-300 hover:bg-slate-50">
                Contact Sales
              </Button>
            </div>

          </div>
        </div>
      </section>

      {/* FAQ Hook */}
      <section className="py-20 bg-white border-t border-border">
        <div className="container mx-auto px-4 text-center max-w-2xl">
          <h2 className="text-3xl font-bold mb-4">Have questions?</h2>
          <p className="text-lg text-muted-foreground mb-8">Our team of ABA software specialists is here to help you find the right setup for your clinic.</p>
          <Button size="lg" variant="outline" className="rounded-full h-12 px-8">Talk to our team</Button>
        </div>
      </section>
    </div>
  );
}
