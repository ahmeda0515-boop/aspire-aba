import { useEffect, useState } from "react";
import { Link } from "wouter";
import { ClipboardCheck } from "lucide-react";
import { api, type LearnerComplianceSummary } from "@/lib/api";
import { ComplianceIcon } from "@/components/app/LearnerProfileCard";
import { complianceDetail } from "@/lib/learnerCompliance";

const TEXT_TONE = {
  overdue: "text-red-700",
  missing: "text-slate-700",
  due_soon: "text-amber-800",
  ok: "text-emerald-700",
} as const;

/** Home-page list of learners with CMDE, ITP review, consent or MA ID items needing attention. */
export function DashboardLearnerCompliance() {
  const [learners, setLearners] = useState<LearnerComplianceSummary[] | null>(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let active = true;
    api.learners.compliance()
      .then((res) => { if (active) setLearners(res.learners); })
      .catch(() => { if (active) setLearners([]); });
    return () => { active = false; };
  }, []);

  if (!learners || learners.length === 0) return null;
  const shown = expanded ? learners : learners.slice(0, 8);
  const overdueCount = learners.filter((learner) => learner.items.some((item) => item.status === "overdue")).length;

  return (
    <div className="rounded-2xl border border-border bg-white overflow-hidden" data-testid="card-learner-compliance">
      <div className="px-5 py-3 border-b border-border flex items-center gap-2">
        <ClipboardCheck className="w-4 h-4 text-primary" />
        <h3 className="font-semibold text-sm">EIDBI due dates and missing records</h3>
        <span className="text-xs rounded-full bg-slate-100 border border-border px-2 py-0.5">{learners.length}</span>
        {overdueCount > 0 && (
          <span className="text-xs rounded-full bg-red-50 border border-red-200 text-red-700 px-2 py-0.5">{overdueCount} overdue</span>
        )}
      </div>
      <div className="divide-y divide-border">
        {shown.map((learner) => (
          <Link key={learner.learnerId} href={`/app/learners/${learner.learnerId}/edit`}>
            <div className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-4 hover:bg-slate-50 cursor-pointer">
              <p className="text-sm font-medium text-foreground">{learner.learnerName}</p>
              <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs sm:justify-end">
                {learner.items.map((item) => (
                  <li key={item.item} className={`flex items-center gap-1 ${TEXT_TONE[item.status]}`}>
                    <ComplianceIcon status={item.status} />
                    <span className="font-medium">{item.label}:</span> {complianceDetail(item)}
                  </li>
                ))}
              </ul>
            </div>
          </Link>
        ))}
      </div>
      {learners.length > 8 && (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          className="w-full px-5 py-2 text-xs font-medium text-primary hover:bg-slate-50 border-t border-border"
        >
          {expanded ? "Show fewer" : `Show all ${learners.length}`}
        </button>
      )}
    </div>
  );
}
