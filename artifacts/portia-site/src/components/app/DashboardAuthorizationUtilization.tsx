import { useGetOrganizationAuthorizationUtilization } from "@workspace/api-client-react";
import { AlertTriangle, Receipt } from "lucide-react";

export function authorizationSeverityBadge(severity: "none" | "warning" | "critical") {
  if (severity === "critical") return { label: "Critical", className: "bg-destructive/10 text-destructive" };
  if (severity === "warning") return { label: "Warning", className: "bg-amber-50 text-amber-700" };
  return null;
}

export function DashboardAuthorizationUtilization() {
  const query = useGetOrganizationAuthorizationUtilization();
  if (query.isLoading) return <div className="h-32 animate-pulse rounded-2xl border bg-white" data-testid="loading-dashboard-authorizations" />;
  if (query.isError) return <div className="rounded-2xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive" data-testid="error-dashboard-authorizations">Authorization utilization could not be loaded.</div>;
  const learners = query.data?.learners.filter((learner) => learner.utilization.some((item) => item.authorization.status === "active")) ?? [];
  return (
    <section data-testid="section-dashboard-authorizations">
      <h3 className="mb-3 flex items-center gap-2 text-base font-semibold"><Receipt className="h-4 w-4 text-muted-foreground" />Authorization Utilization</h3>
      {learners.length === 0 ? <div className="rounded-2xl border border-dashed bg-white p-8 text-center text-sm text-muted-foreground" data-testid="empty-dashboard-authorizations">No active service authorizations.</div> :
        <div className="rounded-2xl border bg-white divide-y">{learners.map((learner) => <div key={learner.learnerId} className="p-4" data-testid={`dashboard-authorization-learner-${learner.learnerId}`}>
          <p className="mb-2 font-semibold">{learner.learnerName}</p>
          <div className="grid gap-2 sm:grid-cols-2">{learner.utilization.filter((item) => item.authorization.status === "active").map((item) => <div key={item.authorization.id} className="rounded-lg bg-slate-50 p-3">
            <div className="flex justify-between"><strong className="text-sm">{item.authorization.serviceCode}</strong>{(() => { const badge = authorizationSeverityBadge(item.alertSeverity); return badge && <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${badge.className}`} data-testid={`authorization-severity-${item.authorization.id}`}><AlertTriangle className="mr-1 inline h-3 w-3" />{badge.label}</span>; })()}</div>
            <p className="text-xs text-muted-foreground">{item.usedUnits.toFixed(1)} / {item.authorization.approvedUnits} used · {item.remainingUnits.toFixed(1)} remaining</p>
            <p className="text-xs text-muted-foreground">Expires {item.authorization.endDate}</p>
          </div>)}</div>
        </div>)}</div>}
    </section>
  );
}