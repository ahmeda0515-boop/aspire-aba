import { useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { endOfMonth, format, startOfMonth, subMonths } from "date-fns";
import { AlertCircle, CheckCircle2, Download, Loader2, Receipt, RefreshCcw } from "lucide-react";
import { useAuth } from "@/lib/useAuth";
import { AppLayout } from "@/components/app/AppLayout";
import {
  getGetBillingWorksheetQueryKey,
  useGetBillingWorksheet,
  type BillingWorksheetLine,
  type GetBillingWorksheetParams,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { escapeCsvCell } from "@/lib/csv";

const ISSUE_LABELS: Record<string, string> = {
  not_submitted: "Not submitted",
  unsigned: "Unsigned",
  missing_documentation: "Missing documentation",
  missing_duration: "No duration",
  no_billing_code: "No code",
  multiple_billing_codes: "Several codes",
  no_authorization: "No authorization",
  authorization_exhausted: "Auth used up",
  missing_member_id: "No MA ID",
};

type View = "all" | "ready" | "blocked";

function dayCount(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

export default function BillingWorksheetPage() {
  const { user, tenantState } = useAuth();
  const [, navigate] = useLocation();

  useEffect(() => {
    if (user?.role === "rbt") navigate("/app", { replace: true });
  }, [user, navigate]);

  // Billing is done after the fact, so default to last month.
  const lastMonth = subMonths(new Date(), 1);
  const [dateFrom, setDateFrom] = useState(format(startOfMonth(lastMonth), "yyyy-MM-dd"));
  const [dateTo, setDateTo] = useState(format(endOfMonth(lastMonth), "yyyy-MM-dd"));
  const [view, setView] = useState<View>("all");

  const rangeError = !dateFrom || !dateTo
    ? "Choose a start and end date."
    : dateFrom > dateTo
      ? "The start date must be on or before the end date."
      : dayCount(dateFrom, dateTo) > 93
        ? "Choose a range of 93 days or fewer."
        : null;

  const params: GetBillingWorksheetParams = useMemo(() => ({ dateFrom, dateTo }), [dateFrom, dateTo]);
  const { data, isLoading, isError, refetch, isFetching } = useGetBillingWorksheet(params, {
    query: {
      enabled: tenantState === "active" && user?.role !== "rbt" && rangeError == null,
      queryKey: getGetBillingWorksheetQueryKey(params),
    },
  });

  const lines = useMemo(() => {
    const all = data?.lines ?? [];
    if (view === "ready") return all.filter((line) => line.ready);
    if (view === "blocked") return all.filter((line) => !line.ready);
    return all;
  }, [data, view]);

  const downloadCsv = (rows: BillingWorksheetLine[], label: string) => {
    if (rows.length === 0) return;
    const headers = [
      "Date of service", "Learner", "Learner DOB", "Diagnosis", "MA member ID", "Payer", "Provider", "Provider role",
      "Billing code", "Minutes", "Units", "Payer reference", "Authorization ID",
      "Auth units remaining", "Ready to bill", "Issues", "Note ID",
    ];
    const body = rows.map((line) => [
      line.sessionDate, line.learnerName, line.learnerDateOfBirth, line.learnerDiagnosis,
      line.learnerMemberId, line.learnerPayer,
      line.providerName, line.providerRole, line.billingCode,
      line.minutes?.toString() ?? null, line.units?.toString() ?? null,
      line.payerReference, line.authorizationId?.toString() ?? null,
      line.authorizationRemainingUnits == null ? null : String(Math.round(line.authorizationRemainingUnits * 100) / 100),
      line.ready ? "Yes" : "No",
      line.issues.map((issue) => ISSUE_LABELS[issue] ?? issue).join("; "),
      String(line.noteId),
    ]);
    const csv = [headers, ...body].map((row) => row.map(escapeCsvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `Billing_Worksheet_${label}_${dateFrom}_to_${dateTo}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  if (user?.role === "rbt") return null;
  const totals = data?.totals;

  return (
    <AppLayout title="Billing Worksheet">
      <div className="flex flex-col gap-4 max-w-7xl mx-auto w-full">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 bg-card p-4 rounded-xl border border-border shadow-sm">
          <div>
            <h2 className="text-xl font-bold text-foreground flex items-center gap-2">
              <Receipt className="w-5 h-5 text-teal-600 dark:text-teal-400" />
              Billing Worksheet
            </h2>
            <p className="text-sm text-muted-foreground mt-1 max-w-2xl">
              Every session in the period, matched to its authorization. Fix the blocked lines, then send the
              ready lines to your biller. Units use the authorization's unit length and bill a partial unit
              once half of it is delivered. Confirm that matches your payer before submitting.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs text-muted-foreground flex flex-col gap-1">
              From
              <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="w-40" />
            </label>
            <label className="text-xs text-muted-foreground flex flex-col gap-1">
              To
              <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="w-40" />
            </label>
            <Button variant="outline" size="sm" onClick={() => refetch()} disabled={rangeError != null || isFetching} className="gap-2">
              <RefreshCcw className={`w-4 h-4 ${isFetching ? "animate-spin" : ""}`} />
              Refresh
            </Button>
            <Button
              size="sm"
              onClick={() => downloadCsv((data?.lines ?? []).filter((line) => line.ready), "ready")}
              disabled={!totals?.readyLines}
              className="gap-2"
            >
              <Download className="w-4 h-4" />
              Ready lines CSV
            </Button>
            <Button variant="outline" size="sm" onClick={() => downloadCsv(data?.lines ?? [], "all")} disabled={!totals?.lines} className="gap-2">
              <Download className="w-4 h-4" />
              All lines CSV
            </Button>
          </div>
        </div>

        {rangeError && (
          <div className="flex items-center gap-2 text-sm text-destructive bg-destructive/10 border border-destructive/30 rounded-lg p-3">
            <AlertCircle className="w-4 h-4 shrink-0" /> {rangeError}
          </div>
        )}

        {isLoading && rangeError == null && (
          <div className="flex items-center justify-center gap-2 py-16 text-muted-foreground">
            <Loader2 className="w-5 h-5 animate-spin" /> Building worksheet…
          </div>
        )}

        {isError && (
          <div className="flex items-center justify-between gap-2 text-sm text-destructive bg-destructive/10 border border-destructive/30 rounded-lg p-3">
            <span className="flex items-center gap-2"><AlertCircle className="w-4 h-4" /> Could not load the billing worksheet.</span>
            <Button variant="outline" size="sm" onClick={() => refetch()}>Try again</Button>
          </div>
        )}

        {totals && (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {[
                { label: "Sessions", value: totals.lines },
                { label: "Ready to bill", value: totals.readyLines, tone: "text-emerald-600 dark:text-emerald-400" },
                { label: "Blocked", value: totals.blockedLines, tone: totals.blockedLines ? "text-amber-600 dark:text-amber-400" : undefined },
                { label: "Ready units", value: totals.readyUnits },
              ].map((card) => (
                <div key={card.label} className="bg-card border border-border rounded-xl p-4">
                  <div className="text-xs text-muted-foreground">{card.label}</div>
                  <div className={`text-2xl font-bold tabular-nums ${card.tone ?? "text-foreground"}`}>{card.value}</div>
                </div>
              ))}
            </div>

            <div className="grid md:grid-cols-2 gap-3">
              <div className="bg-card border border-border rounded-xl p-4">
                <h3 className="text-sm font-semibold mb-2">Units by billing code</h3>
                {totals.byCode.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No single-code sessions in this period.</p>
                ) : (
                  <table className="w-full text-sm">
                    <thead className="text-xs text-muted-foreground">
                      <tr><th className="text-left font-medium py-1">Code</th><th className="text-right font-medium">Sessions</th><th className="text-right font-medium">Minutes</th><th className="text-right font-medium">Units</th><th className="text-right font-medium">Ready units</th></tr>
                    </thead>
                    <tbody>
                      {totals.byCode.map((row) => (
                        <tr key={row.billingCode} className="border-t border-border">
                          <td className="py-1 font-mono">{row.billingCode}</td>
                          <td className="text-right tabular-nums">{row.lines}</td>
                          <td className="text-right tabular-nums">{row.minutes}</td>
                          <td className="text-right tabular-nums">{row.units}</td>
                          <td className="text-right tabular-nums">{row.readyUnits}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
              <div className="bg-card border border-border rounded-xl p-4">
                <h3 className="text-sm font-semibold mb-2">What's blocking billing</h3>
                {totals.byIssue.length === 0 ? (
                  <p className="text-sm text-emerald-600 dark:text-emerald-400 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4" /> Nothing. Every session is ready.
                  </p>
                ) : (
                  <ul className="text-sm space-y-1">
                    {totals.byIssue.map((row) => (
                      <li key={row.issue} className="flex justify-between gap-2">
                        <span>{row.label}</span>
                        <span className="tabular-nums text-muted-foreground">{row.lines}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            <div className="bg-card border border-border rounded-xl overflow-hidden">
              <div className="flex items-center gap-1 p-2 border-b border-border">
                {(["all", "blocked", "ready"] as View[]).map((option) => (
                  <Button key={option} size="sm" variant={view === option ? "secondary" : "ghost"} onClick={() => setView(option)}>
                    {option === "all" ? `All (${totals.lines})` : option === "ready" ? `Ready (${totals.readyLines})` : `Blocked (${totals.blockedLines})`}
                  </Button>
                ))}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-xs text-muted-foreground">
                    <tr>
                      <th className="text-left font-medium px-3 py-2">Date</th>
                      <th className="text-left font-medium px-3 py-2">Learner</th>
                      <th className="text-left font-medium px-3 py-2">Provider</th>
                      <th className="text-left font-medium px-3 py-2">Code</th>
                      <th className="text-right font-medium px-3 py-2">Min</th>
                      <th className="text-right font-medium px-3 py-2">Units</th>
                      <th className="text-left font-medium px-3 py-2">Payer ref</th>
                      <th className="text-left font-medium px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.length === 0 && (
                      <tr><td colSpan={8} className="px-3 py-10 text-center text-muted-foreground">No sessions to show.</td></tr>
                    )}
                    {lines.map((line) => (
                      <tr key={line.noteId} className="border-t border-border align-top">
                        <td className="px-3 py-2 whitespace-nowrap tabular-nums">{line.sessionDate}</td>
                        <td className="px-3 py-2">
                          <Link href={`/app/learners/${line.learnerId}/notes/${line.noteId}`} className="text-teal-700 dark:text-teal-400 hover:underline">
                            {line.learnerName}
                          </Link>
                        </td>
                        <td className="px-3 py-2">{line.providerName}<span className="text-xs text-muted-foreground uppercase ml-1">{line.providerRole}</span></td>
                        <td className="px-3 py-2 font-mono">{line.billingCode ?? "—"}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{line.minutes ?? "—"}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{line.units ?? "—"}</td>
                        <td className="px-3 py-2">{line.payerReference ?? "—"}</td>
                        <td className="px-3 py-2">
                          {line.ready ? (
                            <Badge variant="outline" className="border-emerald-500/40 text-emerald-700 dark:text-emerald-400">Ready</Badge>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {line.issues.map((issue) => (
                                <Badge key={issue} variant="outline" className="border-amber-500/40 text-amber-700 dark:text-amber-400">
                                  {ISSUE_LABELS[issue] ?? issue}
                                </Badge>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>
    </AppLayout>
  );
}
