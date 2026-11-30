import { Fragment, useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { endOfMonth, format, startOfMonth, subMonths } from "date-fns";
import { AlertCircle, AlertTriangle, ChevronDown, ChevronUp, Clock, Download, Loader2 } from "lucide-react";
import { AppLayout } from "@/components/app/AppLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/lib/useAuth";
import { api, type StaffHoursRow } from "@/lib/api";
import { escapeCsvCell } from "@/lib/csv";

const ROLE_LABELS: Record<string, string> = {
  org_admin: "Admin", admin: "Admin", bcba: "BCBA", rbt: "RBT", former: "Former",
};

function hours(minutes: number): string {
  return (minutes / 60).toFixed(2);
}

function dayCount(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

/** Common pay periods, relative to today. */
function presets(today: Date) {
  const day = today.getDate();
  const firstHalf = { from: format(startOfMonth(today), "yyyy-MM-dd"), to: format(new Date(today.getFullYear(), today.getMonth(), 15), "yyyy-MM-dd") };
  const secondHalf = { from: format(new Date(today.getFullYear(), today.getMonth(), 16), "yyyy-MM-dd"), to: format(endOfMonth(today), "yyyy-MM-dd") };
  const last = subMonths(today, 1);
  const lastSecondHalf = { from: format(new Date(last.getFullYear(), last.getMonth(), 16), "yyyy-MM-dd"), to: format(endOfMonth(last), "yyyy-MM-dd") };
  return [
    { label: "This half-month", ...(day <= 15 ? firstHalf : secondHalf) },
    { label: "Previous half-month", ...(day <= 15 ? lastSecondHalf : firstHalf) },
    { label: "Last month", from: format(startOfMonth(last), "yyyy-MM-dd"), to: format(endOfMonth(last), "yyyy-MM-dd") },
  ];
}

export default function StaffHoursPage() {
  const { user, tenantState } = useAuth();
  const [, navigate] = useLocation();
  const isAdmin = user?.role === "org_admin" || user?.role === "admin";

  useEffect(() => {
    if (user && !isAdmin) navigate("/app", { replace: true });
  }, [user, isAdmin, navigate]);

  const periodPresets = useMemo(() => presets(new Date()), []);
  const [dateFrom, setDateFrom] = useState(periodPresets[1].from);
  const [dateTo, setDateTo] = useState(periodPresets[1].to);
  const [expanded, setExpanded] = useState<string | null>(null);

  const rangeError = !dateFrom || !dateTo
    ? "Choose a start and end date."
    : dateFrom > dateTo
      ? "The start date must be on or before the end date."
      : dayCount(dateFrom, dateTo) > 62
        ? "Choose a range of 62 days or fewer."
        : null;

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["staff-hours", dateFrom, dateTo],
    queryFn: () => api.staffHours(dateFrom, dateTo),
    enabled: tenantState === "active" && isAdmin && rangeError == null,
  });

  const downloadCsv = (staff: StaffHoursRow[]) => {
    const headers = [
      "Staff", "Email", "Role", "Payable hours", "Session hours", "Sessions", "Meeting hours",
      "Draft note hours (not paid)", "Appointments without a note", "Hours in appointments without a note (not paid)",
      "Notes missing a duration", "Supervision given hours (info)", "Supervision received hours (info)",
      "Weeks over 40 hours", "Hours by billing code",
    ];
    const rows = staff.map((row) => [
      row.name, row.email, ROLE_LABELS[row.role] ?? row.role,
      hours(row.payableMinutes), hours(row.sessionMinutes), String(row.sessionCount), hours(row.meetingMinutes),
      hours(row.draftNoteMinutes), String(row.undocumentedAppointmentCount), hours(row.undocumentedAppointmentMinutes),
      String(row.missingDurationNoteCount), hours(row.supervisionGivenMinutes), hours(row.supervisionReceivedMinutes),
      row.weeks.filter((week) => week.overtime).map((week) => `${week.weekStart} (${hours(week.payableMinutes)})`).join("; "),
      row.minutesByCode.map((entry) => `${entry.code}: ${hours(entry.minutes)}`).join("; "),
    ]);
    const csv = [headers, ...rows].map((row) => row.map(escapeCsvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `Staff_Hours_${dateFrom}_to_${dateTo}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  if (user && !isAdmin) return null;
  const totals = data?.totals;

  return (
    <AppLayout title="Staff Hours">
      <div className="flex flex-col gap-4 max-w-6xl mx-auto w-full">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 bg-card p-4 rounded-xl border border-border shadow-sm">
          <div>
            <h2 className="text-xl font-bold text-foreground flex items-center gap-2">
              <Clock className="w-5 h-5 text-teal-600 dark:text-teal-400" />
              Staff Hours
            </h2>
            <p className="text-sm text-muted-foreground mt-1 max-w-2xl">
              Payable hours per person for a pay period: submitted session notes plus team meetings on the
              schedule. Draft notes and client appointments with no note are shown but not paid, so they can be
              fixed first. Supervision is shown for reference because it usually overlaps a session.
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
            <Button size="sm" onClick={() => data && downloadCsv(data.staff)} disabled={!data?.staff.length} className="gap-2">
              <Download className="w-4 h-4" /> Payroll CSV
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {periodPresets.map((preset) => (
            <Button
              key={preset.label}
              size="sm"
              variant={preset.from === dateFrom && preset.to === dateTo ? "secondary" : "outline"}
              onClick={() => { setDateFrom(preset.from); setDateTo(preset.to); }}
            >
              {preset.label}
            </Button>
          ))}
        </div>

        {rangeError && (
          <div className="flex items-center gap-2 text-sm text-destructive bg-destructive/10 border border-destructive/30 rounded-lg p-3">
            <AlertCircle className="w-4 h-4 shrink-0" /> {rangeError}
          </div>
        )}
        {isLoading && rangeError == null && (
          <div className="flex items-center justify-center gap-2 py-16 text-muted-foreground">
            <Loader2 className="w-5 h-5 animate-spin" /> Adding up hours…
          </div>
        )}
        {isError && (
          <div className="flex items-center justify-between gap-2 text-sm text-destructive bg-destructive/10 border border-destructive/30 rounded-lg p-3">
            <span className="flex items-center gap-2"><AlertCircle className="w-4 h-4" /> Could not load staff hours.</span>
            <Button variant="outline" size="sm" onClick={() => refetch()}>Try again</Button>
          </div>
        )}

        {data && totals && (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {[
                { label: "Payable hours", value: hours(totals.payableMinutes) },
                { label: "Draft note hours (not paid)", value: hours(totals.draftNoteMinutes), warn: totals.draftNoteMinutes > 0 },
                { label: "Appointment hours with no note", value: hours(totals.undocumentedAppointmentMinutes), warn: totals.undocumentedAppointmentMinutes > 0 },
                { label: "Staff over 40 h in a week", value: String(totals.overtimeStaff), warn: totals.overtimeStaff > 0 },
              ].map((card) => (
                <div key={card.label} className="bg-card border border-border rounded-xl p-4">
                  <div className="text-xs text-muted-foreground">{card.label}</div>
                  <div className={`text-2xl font-bold tabular-nums ${card.warn ? "text-amber-600 dark:text-amber-400" : "text-foreground"}`}>{card.value}</div>
                </div>
              ))}
            </div>

            <div className="bg-card border border-border rounded-xl overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-xs text-muted-foreground">
                  <tr>
                    <th className="text-left font-medium px-3 py-2">Staff</th>
                    <th className="text-right font-medium px-3 py-2">Payable</th>
                    <th className="text-right font-medium px-3 py-2">Sessions</th>
                    <th className="text-right font-medium px-3 py-2">Meetings</th>
                    <th className="text-left font-medium px-3 py-2">Needs attention</th>
                    <th className="px-2 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {data.staff.length === 0 && (
                    <tr><td colSpan={6} className="px-3 py-10 text-center text-muted-foreground">No staff hours in this period.</td></tr>
                  )}
                  {data.staff.map((row) => {
                    const overtimeWeeks = row.weeks.filter((week) => week.overtime);
                    const flags = [
                      row.draftNoteMinutes > 0 && `${hours(row.draftNoteMinutes)} h in draft notes`,
                      row.undocumentedAppointmentCount > 0 && `${row.undocumentedAppointmentCount} appointment${row.undocumentedAppointmentCount === 1 ? "" : "s"} with no note (${hours(row.undocumentedAppointmentMinutes)} h)`,
                      row.missingDurationNoteCount > 0 && `${row.missingDurationNoteCount} note${row.missingDurationNoteCount === 1 ? "" : "s"} missing a duration`,
                      overtimeWeeks.length > 0 && `Over 40 h in ${overtimeWeeks.length} week${overtimeWeeks.length === 1 ? "" : "s"}`,
                    ].filter(Boolean) as string[];
                    const isOpen = expanded === row.staffId;
                    return (
                      <Fragment key={row.staffId}>
                        <tr className="border-t border-border align-top">
                          <td className="px-3 py-2">
                            <div className="font-medium text-foreground">{row.name}</div>
                            <div className="text-xs text-muted-foreground">{ROLE_LABELS[row.role] ?? row.role}</div>
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums font-semibold">{hours(row.payableMinutes)}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{hours(row.sessionMinutes)}<span className="text-xs text-muted-foreground"> ({row.sessionCount})</span></td>
                          <td className="px-3 py-2 text-right tabular-nums">{hours(row.meetingMinutes)}</td>
                          <td className="px-3 py-2">
                            {flags.length === 0 ? <span className="text-xs text-muted-foreground">—</span> : (
                              <ul className="space-y-0.5">
                                {flags.map((flag) => (
                                  <li key={flag} className="text-xs text-amber-700 dark:text-amber-400 flex items-start gap-1">
                                    <AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" /> {flag}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </td>
                          <td className="px-2 py-2 text-right">
                            <Button variant="ghost" size="sm" onClick={() => setExpanded(isOpen ? null : row.staffId)} aria-label={isOpen ? "Hide details" : "Show details"}>
                              {isOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                            </Button>
                          </td>
                        </tr>
                        {isOpen && (
                          <tr className="bg-muted/30">
                            <td colSpan={6} className="px-3 py-3">
                              <div className="grid gap-4 sm:grid-cols-3 text-xs">
                                <div>
                                  <p className="font-semibold mb-1">By week (Mon–Sun)</p>
                                  {row.weeks.length === 0 ? <p className="text-muted-foreground">No payable time.</p> : row.weeks.map((week) => (
                                    <p key={week.weekStart} className={`flex justify-between ${week.overtime ? "text-amber-700 font-semibold" : ""}`}>
                                      <span>Week of {format(new Date(`${week.weekStart}T00:00:00`), "MMM d")}</span>
                                      <span className="tabular-nums">{hours(week.payableMinutes)} h</span>
                                    </p>
                                  ))}
                                </div>
                                <div>
                                  <p className="font-semibold mb-1">Session hours by code</p>
                                  {row.minutesByCode.length === 0 ? <p className="text-muted-foreground">No sessions.</p> : row.minutesByCode.map((entry) => (
                                    <p key={entry.code} className="flex justify-between">
                                      <span className="font-mono">{entry.code}</span>
                                      <span className="tabular-nums">{hours(entry.minutes)} h</span>
                                    </p>
                                  ))}
                                </div>
                                <div>
                                  <p className="font-semibold mb-1">Supervision (reference only)</p>
                                  <p className="flex justify-between"><span>Given</span><span className="tabular-nums">{hours(row.supervisionGivenMinutes)} h</span></p>
                                  <p className="flex justify-between"><span>Received</span><span className="tabular-nums">{hours(row.supervisionReceivedMinutes)} h</span></p>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </AppLayout>
  );
}

