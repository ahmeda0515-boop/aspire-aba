import { CheckCircle2, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import abstractDataVis from "@assets/generated_images/data_vis.png";

export default function Features() {
  const featureCategories = [
    {
      title: "Data Tracking",
      description: "Ditch the paper. Collect precise, real-time data seamlessly.",
      features: [
        "Easy digital forms replacement for paper workflows",
        "Real-time data visualization and graphing",
        "Customizable data collection templates",
        "Instant progress reports for learners"
      ]
    },
    {
      title: "Electronic Medical Records",
      description: "Secure, compliant, and deeply integrated clinical notes.",
      features: [
        "AI-generated session summaries to save hours of typing",
        "Secure cloud storage for all clinical notes",
        "HIPAA compliant architecture",
        "Easy retrieval and audit logging"
      ]
    },
    {
      title: "Curriculum",
      description: "Ready-to-use resources to build effective learning plans.",
      features: [
        "Built-in curriculum library developed by experts",
        "Extensive integrated image library included",
        "Custom program creation tools",
        "Baseline and mastery tracking"
      ]
    },
    {
      title: "Scheduling",
      description: "Smart calendars that respect complex clinic rules.",
      features: [
        "Automated complex scheduling rules",
        "Authorization Utilization Tracking built-in",
        "Provider and room conflict prevention",
        "Recurring session management"
      ]
    },
    {
      title: "Mobile App",
      description: "Take Aspire wherever the therapy happens.",
      features: [
        "Full functionality in both online and offline modes",
        "Automatic sync when connection is restored",
        "Dedicated parent access portal included",
        "Available on iOS and Android"
      ]
    }
  ];

  return (
    <div className="flex flex-col bg-slate-50 min-h-screen">
      {/* Header */}
      <section className="pt-32 pb-16 md:pt-40 md:pb-24 bg-white border-b border-border">
        <div className="container mx-auto px-4 md:px-6">
          <div className="max-w-3xl mx-auto text-center">
            <h1 className="text-4xl md:text-6xl font-bold tracking-tight mb-6">
              Powerful features, <br />
              <span className="text-primary">beautifully simple.</span>
            </h1>
            <p className="text-xl text-muted-foreground leading-relaxed">
              Keep documentation, learner progress, mobile data collection, and team coordination moving together in one consistent system.
            </p>
          </div>
        </div>
      </section>

      {/* Hero Image */}
      <section className="py-12 bg-slate-50">
        <div className="container mx-auto px-4 md:px-6">
          <div className="max-w-5xl mx-auto rounded-3xl overflow-hidden shadow-2xl border border-border relative h-[400px] md:h-[500px]">
             <img
               src={abstractDataVis}
               alt="Abstract Data Visualization"
               className="w-full h-full object-cover"
             />
             <div className="absolute inset-0 bg-gradient-to-t from-slate-900/80 via-transparent to-transparent flex items-end p-10">
               <div className="text-white">
                 <h2 className="text-2xl font-bold mb-2">Precision meets design.</h2>
                 <p className="text-slate-200">Our real-time graphing engine processes thousands of data points instantly.</p>
               </div>
             </div>
          </div>
        </div>
      </section>

      {/* Feature Grid */}
      <section className="py-16 md:py-24">
        <div className="container mx-auto px-4 md:px-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 md:gap-12 max-w-6xl mx-auto">
            {featureCategories.map((category, idx) => (
              <div key={idx} className="bg-white rounded-3xl p-8 md:p-10 border border-border shadow-sm hover:shadow-md transition-shadow">
                <h3 className="text-2xl font-bold text-foreground mb-3">{category.title}</h3>
                <p className="text-muted-foreground mb-8 text-lg">{category.description}</p>
                <ul className="space-y-4">
                  {category.features.map((feature, fIdx) => (
                    <li key={fIdx} className="flex items-start gap-3">
                      <CheckCircle2 className="w-5 h-5 text-secondary shrink-0 mt-0.5" />
                      <span className="text-slate-700">{feature}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </section>

    </div>
  );
}
