import { format } from "date-fns";
import { Link } from "wouter";
import { AlertTriangle, CheckCircle2, Clock, Phone, Mail, Languages, ShieldCheck } from "lucide-react";
import {
  PREFERRED_LANGUAGE_LABELS,
  type ComplianceStatus,
  type Learner,
  type LearnerComplianceItem,
} from "@/lib/api";
import { complianceDetail } from "@/lib/learnerCompliance";


const CLIENT_STATUS_STYLES: Record<string, string> = {
  active: "border-emerald-200 bg-emerald-50 text-emerald-800",
  intake: "border-sky-200 bg-sky-50 text-sky-800",
  on_hold: "border-amber-200 bg-amber-50 text-amber-800",
  discharged: "border-slate-200 bg-slate-100 text-slate-600",
};

const STATUS_STYLES: Record<ComplianceStatus, string> = {
  ok: "border-emerald-200 bg-emerald-50 text-emerald-800",
  due_soon: "border-amber-200 bg-amber-50 text-amber-800",
  overdue: "border-red-200 bg-red-50 text-red-800",
  missing: "border-slate-200 bg-slate-50 text-slate-700",
};

export function ComplianceIcon({ status, className = "w-3.5 h-3.5" }: { status: ComplianceStatus; className?: string }) {
  if (status === "ok") return <CheckCircle2 className={className} />;
  if (status === "due_soon") return <Clock className={className} />;
  return <AlertTriangle className={className} />;
}

export function LearnerProfileCard({
  learner,
  compliance,
  editHref,
}: {
  learner: Learner;
  compliance?: LearnerComplianceItem[];
  editHref?: string;
}) {
  const hasGuardian = learner.guardianName || learner.guardianPhone || learner.guardianEmail;
  const hasPayer = learner.maMemberId || learner.primaryPayer;

  return (
    <div className="mt-4 rounded-xl border border-border bg-slate-50/70 p-3 space-y-3" data-testid="card-learner-profile">
      {(learner.clientStatus || learner.serviceSetting || learner.serviceStartDate || learner.transportationNeeded || learner.dietaryFormOnFile != null) && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs" data-testid="learner-operational-status">
          {learner.clientStatus && (
            <span className={`rounded-full border px-2 py-0.5 font-semibold capitalize ${CLIENT_STATUS_STYLES[learner.clientStatus] ?? "border-slate-200 bg-white text-slate-700"}`}>
              {learner.clientStatus.replace("_", " ")}
            </span>
          )}
          {learner.serviceSetting && <span className="rounded-full border border-border bg-white px-2 py-0.5 capitalize">{learner.serviceSetting}</span>}
          {learner.serviceStartDate && (
            <span className="rounded-full border border-border bg-white px-2 py-0.5">
              Services since {format(new Date(`${learner.serviceStartDate}T00:00:00`), "MMM d, yyyy")}
            </span>
          )}
          {learner.transportationNeeded && <span className="rounded-full border border-sky-200 bg-sky-50 text-sky-800 px-2 py-0.5">Needs transportation</span>}
          {learner.dietaryFormOnFile === false && <span className="rounded-full border border-amber-200 bg-amber-50 text-amber-800 px-2 py-0.5">No dietary form on file</span>}
          {learner.dietaryFormOnFile === true && <span className="rounded-full border border-border bg-white px-2 py-0.5">Dietary form on file</span>}
          <span className="text-muted-foreground">· from Airtable</span>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2 text-sm">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Guardian</p>
          {hasGuardian ? (
            <div className="mt-1 space-y-0.5">
              {learner.guardianName && (
                <p className="font-medium text-foreground">
                  {learner.guardianName}
                  {learner.guardianRelationship && <span className="font-normal text-muted-foreground"> · {learner.guardianRelationship}</span>}
                </p>
              )}
              {learner.guardianPhone && (
                <a href={`tel:${learner.guardianPhone}`} className="flex items-center gap-1.5 text-primary hover:underline">
                  <Phone className="w-3.5 h-3.5" /> {learner.guardianPhone}
                </a>
              )}
              {learner.guardianEmail && (
                <a href={`mailto:${learner.guardianEmail}`} className="flex items-center gap-1.5 text-primary hover:underline break-all">
                  <Mail className="w-3.5 h-3.5" /> {learner.guardianEmail}
                </a>
              )}
            </div>
          ) : (
            <p className="mt-1 text-muted-foreground">Not recorded</p>
          )}
          {learner.preferredLanguage && (
            <p className="mt-1 flex items-center gap-1.5 text-muted-foreground">
              <Languages className="w-3.5 h-3.5" /> {PREFERRED_LANGUAGE_LABELS[learner.preferredLanguage]}
            </p>
          )}
        </div>
        {"maMemberId" in learner && (
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Insurance</p>
            {hasPayer ? (
              <div className="mt-1 space-y-0.5">
                <p className="flex items-center gap-1.5 text-foreground">
                  <ShieldCheck className="w-3.5 h-3.5 text-muted-foreground" />
                  {learner.primaryPayer ?? "Payer not set"}
                </p>
                {learner.maMemberId && <p className="text-muted-foreground">MA ID {learner.maMemberId}</p>}
                {learner.secondaryPayer && (
                  <p className="text-muted-foreground">
                    Secondary: {learner.secondaryPayer}{learner.secondaryMemberId ? ` (${learner.secondaryMemberId})` : ""}
                  </p>
                )}
              </div>
            ) : (
              <p className="mt-1 text-muted-foreground">Not recorded</p>
            )}
          </div>
        )}
      </div>

      {compliance && (
        <div>
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">EIDBI compliance</p>
            {editHref && compliance.some((item) => item.status !== "ok") && (
              <Link href={editHref} className="text-xs font-medium text-primary hover:underline">Update dates</Link>
            )}
          </div>
          <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
            {compliance.map((item) => (
              <div
                key={item.item}
                className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 text-xs ${STATUS_STYLES[item.status]}`}
                data-testid={`compliance-${item.item}`}
              >
                <ComplianceIcon status={item.status} className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                <div>
                  <p className="font-semibold">{item.label}</p>
                  <p>{complianceDetail(item)}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
