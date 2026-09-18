import { Link } from "wouter";
import {
  ArrowRight,
  CheckCircle2,
  Activity,
  Calendar,
  Smartphone,
  ShieldCheck,
  Building2,
  LineChart,
  BookOpen
} from "lucide-react";
import { appUrl } from "@/lib/appOrigin";

export default function Home() {
  const features = [
    {
      icon: <Activity className="w-6 h-6" />,
      title: "Data Tracking",
      desc: "Capture daily progress and turn it into clear, shareable trends.",
      colSpanClass: "md:col-span-2",
      visual: (
        <div className="absolute right-0 bottom-0 p-8 w-1/2 h-full hidden md:flex items-end gap-3 opacity-[0.03] group-hover:opacity-10 transition-opacity duration-500 pointer-events-none">
          {[40, 55, 45, 70, 65, 80, 90].map((h, i) => (
            <div key={i} className="flex-1 bg-primary rounded-t-md" style={{ height: `${h}%` }} />
          ))}
        </div>
      )
    },
    {
      icon: <BookOpen className="w-6 h-6" />,
      title: "Curriculum",
      desc: "Organize goals, targets, and teaching programs in a usable shared library.",
      colSpanClass: "md:col-span-1",
      visual: (
        <div className="absolute right-[-10%] bottom-[-10%] w-48 h-48 opacity-[0.03] group-hover:opacity-10 transition-opacity duration-500 pointer-events-none rotate-12">
          <div className="space-y-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-8 w-full bg-primary rounded-lg" />
            ))}
          </div>
        </div>
      )
    },
    {
      icon: <Smartphone className="w-6 h-6" />,
      title: "Mobile App",
      desc: "Document sessions and collect data from the field—even when connectivity is limited.",
      colSpanClass: "md:col-span-1",
      visual: (
        <div className="absolute right-6 bottom-[-20px] w-24 h-40 border-[4px] border-primary rounded-2xl opacity-[0.05] group-hover:opacity-[0.15] transition-opacity duration-500 pointer-events-none flex justify-center">
          <div className="w-10 h-1 bg-primary rounded-b-md" />
        </div>
      )
    },
    {
      icon: <Calendar className="w-6 h-6" />,
      title: "Scheduling",
      desc: "Keep sessions, coverage, and operational details in one coordinated view.",
      colSpanClass: "md:col-span-1",
      visual: (
        <div className="absolute right-[-5%] bottom-[-5%] w-32 h-32 opacity-[0.03] group-hover:opacity-10 transition-opacity duration-500 pointer-events-none">
          <div className="grid grid-cols-3 gap-2">
            {[...Array(9)].map((_, i) => (
              <div key={i} className={`h-8 rounded-md ${i % 2 === 0 ? 'bg-primary' : 'bg-primary/40'}`} />
            ))}
          </div>
        </div>
      )
    },
    {
      icon: <ShieldCheck className="w-6 h-6" />,
      title: "Electronic Medical Records",
      desc: "Create consistent records with the context your team needs to act confidently.",
      colSpanClass: "md:col-span-1",
      visual: (
        <div className="absolute right-4 bottom-[-10%] w-28 h-36 border-2 border-primary rounded-t-xl opacity-[0.05] group-hover:opacity-10 transition-opacity duration-500 pointer-events-none flex flex-col p-4 gap-2">
          <div className="w-1/2 h-2 bg-primary rounded" />
          <div className="w-full h-1.5 bg-primary/40 rounded" />
          <div className="w-4/5 h-1.5 bg-primary/40 rounded" />
          <div className="w-full h-1.5 bg-primary/40 rounded mt-2" />
        </div>
      )
    }
  ];

  return (
    <div className="flex flex-col bg-white">
      {/* Hero Section */}
      <section className="relative overflow-hidden pt-32 pb-24 md:pt-40 md:pb-40 bg-slate-950 text-white">
        <div className="absolute inset-0 pointer-events-none">
          <div className="absolute top-[-20%] right-[-10%] w-[70%] h-[70%] bg-primary/20 rounded-full blur-[150px] mix-blend-screen" />
          <div className="absolute bottom-[-20%] left-[-10%] w-[50%] h-[50%] bg-secondary/10 rounded-full blur-[150px] mix-blend-screen" />
        </div>
        
        <div className="container mx-auto px-4 md:px-6 relative z-10">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-16 lg:gap-8 items-center">
            <div className="max-w-2xl animate-in slide-in-from-bottom-6 duration-700 fade-in fill-mode-both">
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/5 border border-white/10 text-sm font-medium mb-6 text-slate-300 backdrop-blur-sm">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-secondary opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-secondary"></span>
                </span>
                One connected operating system
              </div>
              <h1 className="text-5xl md:text-6xl lg:text-7xl font-bold tracking-tight mb-6 leading-[1.1]">
                Clearer operations. <br/>
                <span className="text-transparent bg-clip-text bg-gradient-to-r from-primary to-blue-400">
                  Better care.
                </span>
              </h1>
              <p className="text-lg md:text-xl text-slate-300 mb-8 leading-relaxed max-w-lg">
                Bring clinical documentation, learner programs, team coordination, and progress data into one calm, reliable workspace.
              </p>
              <div className="flex flex-col sm:flex-row gap-4">
                <a href={appUrl("/sign-in")} className="inline-flex h-12 items-center justify-center rounded-full bg-primary px-8 text-base font-medium text-white shadow hover:bg-primary/90 transition-colors">
                  Sign In <ArrowRight className="ml-2 w-4 h-4" />
                </a>
              </div>

              <div className="mt-10 flex items-center gap-6 text-sm text-slate-400">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-5 h-5 text-secondary" />
                  <span>Connected clinical workflows</span>
                </div>
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-5 h-5 text-secondary" />
                  <span>Ready for growing teams</span>
                </div>
              </div>
            </div>

            {/* Custom App Mockup */}
            <div className="relative lg:h-[600px] flex items-center justify-center lg:justify-end animate-in slide-in-from-right-8 duration-1000 delay-300 fade-in fill-mode-both w-full">
              <div className="relative w-full max-w-[540px] aspect-[4/3] lg:aspect-auto lg:h-[480px]">
                {/* Decorative background bloom */}
                <div className="absolute inset-0 bg-gradient-to-tr from-primary/30 to-secondary/20 rounded-3xl blur-3xl opacity-40"></div>
                
                {/* Main App Window */}
                <div className="absolute inset-0 bg-[#0f172a] rounded-2xl border border-white/10 shadow-2xl flex flex-col overflow-hidden z-10 backdrop-blur-sm">
                  {/* App Header */}
                  <div className="h-12 border-b border-white/10 flex items-center px-4 justify-between bg-white/[0.02]">
                     <div className="flex gap-2">
                       <div className="w-3 h-3 rounded-full bg-white/20" />
                       <div className="w-3 h-3 rounded-full bg-white/20" />
                       <div className="w-3 h-3 rounded-full bg-white/20" />
                     </div>
                     <div className="h-4 w-32 bg-white/5 rounded-full" />
                     <div className="w-7 h-7 rounded-full bg-gradient-to-tr from-primary to-blue-400 text-white flex items-center justify-center text-xs font-bold shadow-sm">
                       AM
                     </div>
                  </div>

                  {/* App Body */}
                  <div className="flex flex-1 overflow-hidden">
                    {/* Sidebar */}
                    <div className="w-24 md:w-32 border-r border-white/10 p-4 flex flex-col gap-4 bg-white/[0.01]">
                      <div className="h-3 w-12 md:w-16 bg-white/20 rounded-sm mb-4" />
                      <div className="space-y-3">
                        {[1, 2, 3, 4, 5].map((i) => (
                          <div key={i} className={`h-2.5 w-full rounded-sm ${i === 1 ? 'bg-primary' : 'bg-white/10'}`} />
                        ))}
                      </div>
                      <div className="mt-auto h-2.5 w-12 md:w-16 bg-white/10 rounded-sm" />
                    </div>
                    
                    {/* Main Content Area */}
                    <div className="flex-1 p-4 md:p-6 flex flex-col gap-4 md:gap-6 bg-slate-900/50">
                       {/* Header */}
                       <div className="flex justify-between items-end">
                          <div>
                             <div className="h-3 w-20 md:w-24 bg-white/30 rounded-sm mb-2 md:mb-3" />
                             <div className="h-5 md:h-6 w-36 md:w-48 bg-white/80 rounded-sm" />
                          </div>
                          <div className="h-6 md:h-8 w-16 md:w-24 bg-primary rounded-md shadow-sm" />
                       </div>

                       {/* Chart Area */}
                       <div className="h-28 md:h-36 rounded-xl border border-white/10 bg-white/[0.03] p-4 flex items-end gap-2 md:gap-3 backdrop-blur-md">
                          {[35, 45, 60, 50, 75, 65, 85, 100].map((h, i) => (
                            <div key={i} className="flex-1 relative flex items-end h-full group">
                               <div className="w-full bg-primary/80 rounded-t-sm transition-all duration-700 ease-out" style={{ height: `${h}%` }} />
                            </div>
                          ))}
                       </div>

                       {/* Grid Area */}
                       <div className="grid grid-cols-2 gap-3 md:gap-4">
                          <div className="h-20 md:h-24 rounded-xl border border-white/10 bg-white/[0.03] p-3 md:p-4 flex flex-col justify-between">
                             <div className="h-2.5 w-16 md:w-20 bg-white/20 rounded-sm" />
                             <div className="h-5 md:h-6 w-12 md:w-16 bg-secondary rounded-sm" />
                          </div>
                          <div className="h-20 md:h-24 rounded-xl border border-white/10 bg-white/[0.03] p-3 md:p-4 flex flex-col justify-between">
                             <div className="h-2.5 w-16 md:w-20 bg-white/20 rounded-sm" />
                             <div className="space-y-1.5 md:space-y-2">
                               <div className="h-1.5 md:h-2 w-full bg-white/10 rounded-sm" />
                               <div className="h-1.5 md:h-2 w-4/5 bg-white/10 rounded-sm" />
                             </div>
                          </div>
                       </div>
                    </div>
                  </div>
                </div>
                
                {/* Floating Element 1 */}
                <div className="absolute -left-2 md:-left-8 top-[10%] md:top-[20%] bg-white rounded-xl shadow-[0_20px_40px_-15px_rgba(0,0,0,0.3)] border border-slate-100 p-3 md:p-4 w-48 md:w-56 animate-in slide-in-from-left-8 duration-1000 delay-700 z-20">
                   <div className="flex items-center gap-2 md:gap-3 mb-1.5 md:mb-2">
                      <CheckCircle2 className="w-4 h-4 md:w-5 md:h-5 text-secondary" />
                      <div className="text-xs md:text-sm font-bold text-slate-800">Target Mastered</div>
                   </div>
                   <div className="text-[10px] md:text-xs text-slate-500">Echoics: 2-Syllable words</div>
                </div>

                {/* Floating Element 2 */}
                <div className="absolute -right-2 md:-right-8 bottom-[5%] md:bottom-[15%] bg-slate-950 rounded-xl shadow-[0_20px_40px_-15px_rgba(0,0,0,0.5)] border border-slate-800 p-3 md:p-4 w-52 md:w-60 animate-in slide-in-from-right-8 duration-1000 delay-1000 z-20">
                   <div className="flex items-center justify-between mb-3 md:mb-4">
                      <div className="flex items-center gap-2">
                         <span className="relative flex h-2 w-2">
                           <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-75"></span>
                           <span className="relative inline-flex rounded-full h-2 w-2 bg-primary"></span>
                         </span>
                         <div className="text-[10px] md:text-xs font-semibold text-white">Session Active</div>
                      </div>
                      <div className="text-[10px] md:text-xs font-mono text-slate-400">01:45:20</div>
                   </div>
                   <div className="space-y-2.5 md:space-y-3">
                      <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
                         <div className="h-full bg-primary w-2/3 rounded-full" />
                      </div>
                      <div className="flex justify-between text-[9px] md:text-[10px] text-slate-500 uppercase tracking-wider">
                         <span>Current Program</span>
                         <span className="text-slate-300">Mand Training</span>
                      </div>
                   </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Capabilities Strip */}
      <section className="py-12 border-b border-border bg-slate-50">
        <div className="container mx-auto px-4 md:px-6">
          <p className="text-center text-sm font-semibold text-slate-500 uppercase tracking-widest mb-8">
            Integrated Clinical Workflows
          </p>
          <div className="flex flex-wrap justify-center items-center gap-8 md:gap-16">
            <div className="flex items-center gap-3 text-slate-600 font-medium">
              <ShieldCheck className="w-5 h-5 text-slate-400" />
              <span>Role-Based Access</span>
            </div>
            <div className="flex items-center gap-3 text-slate-600 font-medium">
              <Smartphone className="w-5 h-5 text-slate-400" />
              <span>Offline Mobile Collection</span>
            </div>
            <div className="flex items-center gap-3 text-slate-600 font-medium">
              <BookOpen className="w-5 h-5 text-slate-400" />
              <span>Session Documentation</span>
            </div>
            <div className="flex items-center gap-3 text-slate-600 font-medium">
              <LineChart className="w-5 h-5 text-slate-400" />
              <span>Learner Progress</span>
            </div>
            <div className="flex items-center gap-3 text-slate-600 font-medium">
              <Building2 className="w-5 h-5 text-slate-400" />
              <span>Organization Controls</span>
            </div>
          </div>
        </div>
      </section>

      {/* Features Overview */}
      <section className="py-24 bg-white relative overflow-hidden">
        {/* Subtle background grid pattern */}
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#80808012_1px,transparent_1px),linear-gradient(to_bottom,#80808012_1px,transparent_1px)] bg-[size:24px_24px] pointer-events-none"></div>

        <div className="container mx-auto px-4 md:px-6 relative z-10">
          <div className="text-center max-w-3xl mx-auto mb-20">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-slate-100 text-slate-600 text-sm font-medium mb-6">
              Platform Features
            </div>
            <h2 className="text-4xl md:text-5xl font-bold text-slate-900 mb-6 tracking-tight">
              Spend less time chasing information. <br />
              <span className="text-slate-500">Spend more time moving care forward.</span>
            </h2>
            <p className="text-lg text-slate-600 leading-relaxed">
              Aspire keeps the details that matter—notes, programs, data, and responsibilities—visible to the people who need them.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 max-w-6xl mx-auto">
            {features.map((feat, i) => (
              <div 
                key={i} 
                className={`group relative overflow-hidden p-8 rounded-3xl border border-slate-200 bg-white hover:shadow-xl hover:shadow-primary/5 transition-all duration-500 hover:-translate-y-1 ${feat.colSpanClass || ''}`}
              >
                {/* Decorative subtle background fill on hover */}
                <div className="absolute inset-0 bg-gradient-to-br from-primary/[0.02] to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-500 pointer-events-none" />
                
                {feat.visual}

                <div className="relative z-10 h-full flex flex-col">
                  <div className="w-12 h-12 rounded-2xl bg-slate-50 text-primary flex items-center justify-center mb-6 group-hover:bg-primary group-hover:text-white transition-colors duration-500 shadow-sm border border-slate-100">
                    {feat.icon}
                  </div>
                  <h3 className="text-xl font-bold text-slate-900 mb-3 tracking-tight">{feat.title}</h3>
                  <p className="text-slate-600 leading-relaxed mt-auto">{feat.desc}</p>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-16 text-center">
            <Link href="/features" className="inline-flex h-12 items-center justify-center rounded-full bg-white border border-slate-200 px-8 text-base font-medium text-slate-700 shadow-sm hover:bg-slate-50 hover:text-slate-900 transition-all">
              Explore all features <ArrowRight className="ml-2 w-4 h-4" />
            </Link>
          </div>
        </div>
      </section>

      {/* Final CTA */}
      <section className="py-24 bg-primary relative overflow-hidden">
        {/* Dynamic Abstract Background */}
        <div className="absolute inset-0 overflow-hidden">
          <div className="absolute -top-[20%] -right-[10%] w-[60%] h-[140%] bg-gradient-to-br from-white/10 to-transparent rotate-12 blur-3xl mix-blend-overlay"></div>
          <div className="absolute -bottom-[20%] -left-[10%] w-[60%] h-[140%] bg-gradient-to-tr from-secondary/30 to-transparent -rotate-12 blur-3xl mix-blend-overlay"></div>
        </div>

        <div className="container mx-auto px-4 md:px-6 relative z-10">
          <div className="bg-white/10 backdrop-blur-md border border-white/20 rounded-3xl p-10 md:p-16 max-w-4xl mx-auto text-center shadow-2xl">
            <h2 className="text-4xl md:text-5xl font-bold text-white mb-6 tracking-tight">Ready to get started?</h2>
            <p className="text-xl text-primary-foreground/90 max-w-2xl mx-auto mb-10 leading-relaxed">
              Give your team a shared view of care, from the first session note to measurable progress.
            </p>
            <div className="flex flex-col sm:flex-row justify-center gap-4">
              <a href={appUrl("/sign-in")} className="inline-flex h-14 items-center justify-center rounded-full bg-white px-10 text-lg font-bold text-primary shadow-xl hover:bg-slate-50 hover:scale-105 transition-all duration-300">
                Sign In to Aspire <ArrowRight className="ml-2 w-5 h-5" />
              </a>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
