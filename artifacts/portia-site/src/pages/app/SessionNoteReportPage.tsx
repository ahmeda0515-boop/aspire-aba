import { useEffect, useState, useMemo } from "react";
import { Link, useLocation } from "wouter";
import { useAuth } from "@/lib/useAuth";
import { AppLayout } from "@/components/app/AppLayout";
import {
  useGetSessionNoteReport,
  getGetSessionNoteReportQueryKey,
  GetSessionNoteReportNoteType,
  GetSessionNoteReportLateStatus,
  type GetSessionNoteReportParams,
} from "@workspace/api-client-react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { format, startOfMonth, endOfMonth } from "date-fns";
import {
  FileText,
  Printer,
  Download,
  FileDown,
  AlertCircle,
  FileWarning,
  RefreshCcw,
  Loader2,
  CheckCircle2,
} from "lucide-react";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { toast } from "@/hooks/use-toast";
import { escapeCsvCell } from "@/lib/csv";

export default function SessionNoteReportPage() {
  const { user, tenantState } = useAuth();
  const [, navigate] = useLocation();

  // Route Guard
  useEffect(() => {
    if (user?.role === "rbt") {
      navigate("/app", { replace: true });
    }
  }, [user, navigate]);

  // Default filters: current month
  const today = new Date();
  const [dateFrom, setDateFrom] = useState(format(startOfMonth(today), "yyyy-MM-dd"));
  const [dateTo, setDateTo] = useState(format(endOfMonth(today), "yyyy-MM-dd"));
  const [learnerId, setLearnerId] = useState<string>("all");
  const [rbtId, setRbtId] = useState<string>("all");
  const [bcbaId, setBcbaId] = useState<string>("all");
  const [noteType, setNoteType] = useState<GetSessionNoteReportNoteType | "all">("all");
  const [lateStatus, setLateStatus] = useState<GetSessionNoteReportLateStatus>("all");

  const queryParams = useMemo(() => {
    const params: GetSessionNoteReportParams = {};
    if (dateFrom) params.dateFrom = dateFrom;
    if (dateTo) params.dateTo = dateTo;
    if (learnerId && learnerId !== "all") params.learnerId = parseInt(learnerId, 10);
    if (rbtId && rbtId !== "all") params.rbtId = rbtId;
    if (bcbaId && bcbaId !== "all") params.bcbaId = bcbaId;
    if (noteType && noteType !== "all") params.noteType = noteType;
    if (lateStatus !== "all") params.lateStatus = lateStatus;
    return params;
  }, [dateFrom, dateTo, learnerId, rbtId, bcbaId, noteType, lateStatus]);

  const { data: report, isLoading, isError, refetch } = useGetSessionNoteReport(queryParams, {
    query: {
      enabled: tenantState === "active" && user?.role !== "rbt",
      queryKey: getGetSessionNoteReportQueryKey(queryParams),
    },
  });

  const resetFilters = () => {
    setDateFrom(format(startOfMonth(today), "yyyy-MM-dd"));
    setDateTo(format(endOfMonth(today), "yyyy-MM-dd"));
    setLearnerId("all");
    setRbtId("all");
    setBcbaId("all");
    setNoteType("all");
    setLateStatus("all");
  };

  const handlePrint = () => {
    window.print();
  };

  const handleCsvExport = () => {
    if (!report?.rows.length) return;
    const headers = [
      "ID",
      "Date",
      "Learner",
      "Author",
      "Role",
      "Note Type",
      "Billing Codes",
      "Signed",
      "Missing Documentation",
      "Program Data",
      "Late Status",
      "Appointment",
      "Content",
      "Targets Addressed",
      "Next Steps",
    ];

    const rows = report.rows.map((r) => [
      String(r.id),
      r.sessionDate,
      r.learnerName,
      r.authorName,
      r.authorRole,
      r.noteType,
      r.billingCodes.join(", "),
      r.signed ? "Yes" : "No",
      r.missingDocumentation ? "Yes" : "No",
      !r.programCompliance.required ? "Not required" : r.programCompliance.complete ? "Complete" : `Missing (${r.programCompliance.missingProgramIds.length})`,
      r.workflowStatus === "draft" ? "Draft (not evaluated)" : r.lateStatus.replace("_", " "),
      r.appointmentLinkage === "linked" ? `Linked (#${r.appointmentId})` : "Unlinked",
      r.content,
      r.targetsAddressed,
      r.nextSteps,
    ]);

    const csvContent = [
      headers.map(escapeCsvCell).join(","),
      ...rows.map((row) => row.map(escapeCsvCell).join(",")),
    ].join("\n");

    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", `Session_Notes_Report_${format(today, "yyyy-MM-dd")}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const [isPdfExporting, setIsPdfExporting] = useState(false);
  const handlePdfExport = async () => {
    if (!report?.rows.length) return;
    setIsPdfExporting(true);
    try {
      const clinic = await api.settings
        .getClinic()
        .catch(() => ({ clinicName: null, logoData: null }));
      const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
      const pageW = doc.internal.pageSize.getWidth();
      const margin = 14;
      const headerH = 28;

      // Header
      doc.setFillColor(15, 118, 110); // Teal 700 - Clinic theme
      doc.rect(0, 0, pageW, headerH, "F");
      doc.setTextColor(255, 255, 255);

      let textAreaRight = pageW - margin;
      if (clinic.logoData) {
        try {
          const logoW = 20;
          const logoH = 20;
          const logoX = pageW - margin - logoW;
          const logoY = (headerH - logoH) / 2;
          const fmt = clinic.logoData.startsWith("data:image/png")
            ? "PNG"
            : clinic.logoData.startsWith("data:image/webp")
            ? "WEBP"
            : "JPEG";
          doc.addImage(clinic.logoData, fmt, logoX, logoY, logoW, logoH, undefined, "FAST");
          textAreaRight = logoX - 4;
        } catch {
          // ignore
        }
      }

      const clinicDisplayName = clinic.clinicName?.trim() || "Aspire Pro Clinic";
      doc.setFont("helvetica", "bold");
      doc.setFontSize(14);
      doc.text("Clinic Session Notes Report", margin, 12);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(10);
      doc.text(clinicDisplayName, margin, 20);

      const periodStr = `${dateFrom || "All"} to ${dateTo || "All"}`;
      doc.text(`Period: ${periodStr}`, textAreaRight, 12, { align: "right" });
      doc.text(`Generated: ${format(today, "yyyy-MM-dd")}`, textAreaRight, 20, { align: "right" });

      let y = headerH + 8;

      // Summary
      doc.setTextColor(30, 30, 30);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(11);
      doc.text("Report Summary", margin, y);
      y += 6;

      doc.setFont("helvetica", "normal");
      doc.setFontSize(10);
      doc.text(`Total Notes: ${report.totals.notes}`, margin, y);
      doc.text(`Unsigned: ${report.totals.unsigned}`, margin + 40, y);
      doc.text(`Missing Doc: ${report.totals.missingDocumentation}`, margin + 80, y);
      doc.text(`Distinct Learners: ${report.totals.distinctLearners}`, margin + 120, y);
      y += 6;
      doc.setFontSize(8);
      doc.text(
        `Filters: Learner ${selectedLearnerName}; BT/RBT ${selectedRbtName}; BCBA ${selectedBcbaName}; Type ${noteTypeLabel}`,
        margin,
        y,
      );
      y += 6;

      // Data Table
      const tableData = report.rows.map((r) => [
        r.sessionDate,
        r.learnerName,
        r.authorName,
        r.noteType,
        r.billingCodes.join(", "),
        r.signed ? "Yes" : "No",
        r.missingDocumentation ? "Yes" : "No",
        r.workflowStatus === "draft" ? "Draft (not evaluated)" : r.lateStatus.replace("_", " "),
        [
          `Content: ${r.content || "(missing)"}`,
          `Targets: ${r.targetsAddressed || "(missing)"}`,
          `Next steps: ${r.nextSteps || "(missing)"}`,
        ].join("\n"),
      ]);

      autoTable(doc, {
        startY: y,
        margin: { left: margin, right: margin },
        headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: "bold" },
        styles: { fontSize: 8, cellPadding: 3 },
        columnStyles: {
          7: { cellWidth: 100 }, // Make content column wider
        },
        head: [
          [
            "Date",
            "Learner",
            "Author",
            "Type",
            "Codes",
            "Signed",
            "Miss Doc",
            "Late",
            "Documentation",
          ],
        ],
        body: tableData,
      });

      doc.save(`Session_Notes_Report_${format(today, "yyyy-MM-dd")}.pdf`);
    } catch (e) {
      toast({
        title: "Export Failed",
        description: "Could not generate PDF.",
        variant: "destructive"
      });
    } finally {
      setIsPdfExporting(false);
    }
  };

  if (user?.role === "rbt") return null;

  const selectedLearnerName = learnerId === "all"
    ? "All"
    : report?.filterOptions.learners.find((option) => String(option.id) === learnerId)?.name ?? learnerId;
  const selectedRbtName = rbtId === "all"
    ? "All"
    : report?.filterOptions.rbts.find((option) => option.id === rbtId)?.name ?? rbtId;
  const selectedBcbaName = bcbaId === "all"
    ? "All"
    : report?.filterOptions.bcbas.find((option) => option.id === bcbaId)?.name ?? bcbaId;
  const noteTypeLabel = noteType === "all" ? "All" : noteType;

  return (
    <AppLayout title="Session Notes Report">
      <div className="flex flex-col h-full gap-4 max-w-7xl mx-auto w-full">
        {/* Header Actions */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-card p-4 rounded-xl border border-border shadow-sm shrink-0">
          <div>
            <h2 className="text-xl font-bold text-foreground flex items-center gap-2">
              <FileText className="w-5 h-5 text-teal-600 dark:text-teal-400" />
              Clinic Session Notes
            </h2>
            <p className="text-sm text-muted-foreground mt-1">
              Review and audit all session documentation across the organization.
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <Button
              variant="outline"
              size="sm"
              onClick={handleCsvExport}
              disabled={!report?.rows.length}
              className="gap-2"
            >
              <Download className="w-4 h-4" />
              CSV
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handlePdfExport}
              disabled={!report?.rows.length || isPdfExporting}
              className="gap-2"
            >
              {isPdfExporting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileDown className="w-4 h-4" />
              )}
              PDF
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handlePrint}
              disabled={!report?.rows.length}
              className="gap-2"
            >
              <Printer className="w-4 h-4" />
              Print
            </Button>
          </div>
        </div>

        {/* Filters */}
        <div className="bg-card p-4 rounded-xl border border-border shadow-sm shrink-0">
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4 items-end">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">From Date</label>
              <Input
                type="date"
                value={dateFrom}
                max={dateTo || undefined}
                onChange={(e) => setDateFrom(e.target.value)}
                className="h-9"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">To Date</label>
              <Input
                type="date"
                value={dateTo}
                min={dateFrom || undefined}
                onChange={(e) => setDateTo(e.target.value)}
                className="h-9"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">Learner</label>
              <Select value={learnerId} onValueChange={setLearnerId}>
                <SelectTrigger className="h-9">
                  <SelectValue placeholder="All Learners" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Learners</SelectItem>
                  {report?.filterOptions.learners.map((l) => (
                    <SelectItem key={l.id} value={String(l.id)}>
                      {l.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">BCBA</label>
              <Select value={bcbaId} onValueChange={setBcbaId}>
                <SelectTrigger className="h-9">
                  <SelectValue placeholder="All BCBAs" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All BCBAs</SelectItem>
                  {report?.filterOptions.bcbas.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">BT/RBT</label>
              <Select value={rbtId} onValueChange={setRbtId}>
                <SelectTrigger className="h-9">
                  <SelectValue placeholder="All RBTs" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All RBTs</SelectItem>
                  {report?.filterOptions.rbts.map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      {r.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">Type</label>
              <Select
                value={noteType}
                onValueChange={(val) => setNoteType(val as GetSessionNoteReportNoteType | "all")}
              >
                <SelectTrigger className="h-9">
                  <SelectValue placeholder="All Types" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Types</SelectItem>
                  <SelectItem value="97153">97153 (Direct)</SelectItem>
                  <SelectItem value="97155">97155 (Supervision)</SelectItem>
                  <SelectItem value="97156">97156 (Caregiver)</SelectItem>
                  <SelectItem value="other">Other</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">Late Status</label>
              <Select
                value={lateStatus}
                onValueChange={(val) => setLateStatus(val as GetSessionNoteReportLateStatus)}
              >
                <SelectTrigger className="h-9">
                  <SelectValue placeholder="All Late Statuses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Late Statuses</SelectItem>
                  <SelectItem value="late">Late submissions</SelectItem>
                  <SelectItem value="on_time">On time</SelectItem>
                  <SelectItem value="unknown">Unknown / unlinked</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="mt-4 flex justify-end">
            <Button variant="ghost" size="sm" onClick={resetFilters} className="text-muted-foreground gap-1.5">
              <RefreshCcw className="w-3.5 h-3.5" />
              Reset Filters
            </Button>
          </div>
        </div>

        {/* Totals Summary */}
        {!isLoading && !isError && report && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 shrink-0">
            <div className="bg-card rounded-xl border border-border p-4 shadow-sm flex flex-col justify-center">
              <span className="text-sm font-medium text-muted-foreground">Total Notes</span>
              <span className="text-2xl font-bold text-foreground mt-1">{report.totals.notes}</span>
            </div>
            <div className="bg-card rounded-xl border border-violet-200 bg-violet-50/50 dark:bg-violet-950/20 dark:border-violet-900/50 p-4 shadow-sm flex flex-col justify-center">
              <span className="text-sm font-medium text-violet-700 dark:text-violet-400 flex items-center gap-1.5">
                <FileWarning className="w-4 h-4" />
                Program Data Gaps
              </span>
              <span className="text-2xl font-bold text-violet-900 dark:text-violet-300 mt-1">
                {report.rows.filter((row) => row.programCompliance.required && !row.programCompliance.complete).length}
              </span>
              <span className="text-xs text-violet-700/80 dark:text-violet-400/80 mt-1">BT/RBT submissions needing follow-up</span>
            </div>
            <div className="bg-card rounded-xl border border-border p-4 shadow-sm flex flex-col justify-center">
              <span className="text-sm font-medium text-muted-foreground">Distinct Learners</span>
              <span className="text-2xl font-bold text-foreground mt-1">
                {report.totals.distinctLearners}
              </span>
            </div>
            <div className="bg-card rounded-xl border border-red-200 bg-red-50/50 dark:bg-red-950/20 dark:border-red-900/50 p-4 shadow-sm flex flex-col justify-center">
              <span className="text-sm font-medium text-red-700 dark:text-red-400 flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4" />
                Unsigned
              </span>
              <span className="text-2xl font-bold text-red-900 dark:text-red-300 mt-1">{report.totals.unsigned}</span>
            </div>
            <div className="bg-card rounded-xl border border-amber-200 bg-amber-50/50 dark:bg-amber-950/20 dark:border-amber-900/50 p-4 shadow-sm flex flex-col justify-center">
              <span className="text-sm font-medium text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                <FileWarning className="w-4 h-4" />
                Missing Doc
              </span>
              <span className="text-2xl font-bold text-amber-900 dark:text-amber-300 mt-1">
                {report.totals.missingDocumentation}
              </span>
            </div>
            <div className="bg-card rounded-xl border border-red-200 bg-red-50/50 dark:bg-red-950/20 dark:border-red-900/50 p-4 shadow-sm flex flex-col justify-center">
              <span className="text-sm font-medium text-red-700 dark:text-red-400 flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4" />
                Late Submissions
              </span>
              <span className="text-2xl font-bold text-red-900 dark:text-red-300 mt-1">
                {report.rows.filter((row) => row.workflowStatus !== "draft" && row.lateStatus === "late").length}
              </span>
              <span className="text-xs text-red-700/80 dark:text-red-400/80 mt-1">After linked appointment end</span>
            </div>
          </div>
        )}

        {/* Results Table */}
        <div className="flex-1 bg-card rounded-xl border border-border shadow-sm overflow-hidden flex flex-col min-h-[300px]">
          {isLoading ? (
            <div className="flex-1 flex flex-col items-center justify-center text-muted-foreground gap-3">
              <Loader2 className="w-8 h-8 animate-spin text-teal-600 dark:text-teal-400" />
              <p>Loading report...</p>
            </div>
          ) : isError ? (
            <div className="flex-1 flex flex-col items-center justify-center text-red-500 gap-2">
              <AlertCircle className="w-8 h-8" />
              <p>Failed to load report. Please try again.</p>
              <Button variant="outline" size="sm" onClick={() => refetch()}>
                Retry
              </Button>
            </div>
          ) : report?.rows.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-muted-foreground gap-2">
              <FileText className="w-12 h-12 text-slate-200 dark:text-slate-700" />
              <p>No session notes found for these filters.</p>
            </div>
          ) : (
            <div className="flex-1 overflow-auto">
              <table className="w-full text-left text-sm whitespace-nowrap">
                <thead className="bg-muted border-b border-border sticky top-0 z-10">
                  <tr>
                    <th className="px-4 py-3 font-semibold text-foreground">Date</th>
                    <th className="px-4 py-3 font-semibold text-foreground">Learner</th>
                    <th className="px-4 py-3 font-semibold text-foreground">Author</th>
                    <th className="px-4 py-3 font-semibold text-foreground">Type & Codes</th>
                    <th className="px-4 py-3 font-semibold text-foreground">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {report?.rows.map((row) => (
                    <tr key={row.id} className="hover:bg-muted/50 transition-colors">
                      <td className="px-4 py-3 text-foreground font-medium">
                        {row.sessionDate}
                      </td>
                      <td className="px-4 py-3">
                        <Link href={`/app/learners/${row.learnerId}`}>
                          <a className="text-teal-600 dark:text-teal-400 hover:underline font-medium">
                            {row.learnerName}
                          </a>
                        </Link>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col">
                          <span className="text-foreground font-medium">{row.authorName}</span>
                          <span className="text-xs text-muted-foreground uppercase tracking-wide">
                            {row.authorRole}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <Badge variant="secondary" className="bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/30 dark:text-teal-400 dark:border-teal-800/50">
                            {row.noteType}
                          </Badge>
                          {row.billingCodes.length > 0 && (
                            <span className="text-xs text-muted-foreground">
                              {row.billingCodes.join(", ")}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          {row.signed ? (
                            <Badge variant="outline" className="text-green-600 border-green-200 bg-green-50 dark:bg-green-950/20 dark:text-green-400 dark:border-green-900/50 gap-1 pl-1">
                              <CheckCircle2 className="w-3 h-3" /> Signed
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-red-600 border-red-200 bg-red-50 dark:bg-red-950/20 dark:text-red-400 dark:border-red-900/50 gap-1 pl-1">
                              <AlertCircle className="w-3 h-3" /> Unsigned
                            </Badge>
                          )}

                          {row.missingDocumentation && (
                            <Badge variant="outline" className="text-amber-600 border-amber-200 bg-amber-50 dark:bg-amber-950/20 dark:text-amber-400 dark:border-amber-900/50 gap-1 pl-1">
                              <FileWarning className="w-3 h-3" /> Missing Doc
                            </Badge>
                          )}
                          {row.programCompliance.required && (
                            row.programCompliance.complete ? (
                              <Badge variant="outline" className="text-violet-700 border-violet-200 bg-violet-50 dark:bg-violet-950/20 dark:text-violet-400 dark:border-violet-900/50 gap-1 pl-1">
                                <CheckCircle2 className="w-3 h-3" /> Program Data
                              </Badge>
                            ) : (
                              <Badge variant="outline" className="text-violet-700 border-violet-200 bg-violet-50 dark:bg-violet-950/20 dark:text-violet-400 dark:border-violet-900/50 gap-1 pl-1">
                                <FileWarning className="w-3 h-3" /> Program Data Missing
                              </Badge>
                            )
                          )}
                          {row.workflowStatus !== "draft" && row.lateStatus === "late" && (
                            <Badge variant="outline" className="text-red-700 border-red-200 bg-red-50 dark:bg-red-950/20 dark:text-red-400 dark:border-red-900/50 gap-1 pl-1">
                              <AlertCircle className="w-3 h-3" /> Late submission
                            </Badge>
                          )}
                          {row.workflowStatus !== "draft" && row.lateStatus === "unknown" && (
                            <Badge variant="outline" className="text-slate-600 border-slate-200 bg-slate-50 gap-1 pl-1">
                              Late status unknown
                            </Badge>
                          )}
                          {row.appointmentLinkage === "unlinked" && (
                            <Badge variant="outline" className="text-slate-600 border-slate-200 bg-slate-50 gap-1 pl-1">
                              Appointment unlinked
                            </Badge>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Print DOM - visually hidden but rendered for printing */}
      <div id="clinic-notes-print-view">
        <header>
          <h1>Clinic Session Notes Report</h1>
          <p>
            Period: {dateFrom || "All"} to {dateTo || "All"}
          </p>
          <p>Generated: {format(today, "yyyy-MM-dd HH:mm")}</p>
          <p>
            Filters: Learner {selectedLearnerName} · BT/RBT {selectedRbtName} ·
            BCBA {selectedBcbaName} · Type {noteTypeLabel}
          </p>
          <p>
            Totals: {report?.totals.notes ?? 0} notes · {report?.totals.distinctLearners ?? 0} learners ·
            {" "}{report?.totals.unsigned ?? 0} unsigned ·
            {" "}{report?.totals.missingDocumentation ?? 0} missing documentation
          </p>
        </header>

        {report?.rows.map((row) => (
          <article key={row.id}>
            <div className="print-note-heading">
              <h2>
                {row.sessionDate} — {row.learnerName}
              </h2>
              <span className="print-note-meta">
                Author: {row.authorName} ({row.authorRole}) | Type: {row.noteType}
              </span>
            </div>
            <p className="print-note-meta">
              Billing codes: {row.billingCodes.length > 0 ? row.billingCodes.join(", ") : "None recorded"}
            </p>
            
            <div className="print-note-content">
              <h3>Content</h3>
              <p>{row.content || "(No content)"}</p>
              
              <h3>Targets Addressed</h3>
              <p>{row.targetsAddressed || "(None)"}</p>
              
              <h3>Next Steps</h3>
              <p>{row.nextSteps || "(None)"}</p>
            </div>

            <div className="print-signature">
              <strong>Status: </strong>
              {row.signed ? "Signed" : "NOT SIGNED"} 
              {row.missingDocumentation ? " | MISSING DOCUMENTATION" : ""}
              {" | "}Appointment: {row.appointmentLinkage === "linked" ? `Linked (#${row.appointmentId})` : "Unlinked"}
              {" | "}Late: {row.workflowStatus === "draft" ? "Draft (not evaluated)" : row.lateStatus.replace("_", " ")}
            </div>
          </article>
        ))}
      </div>
    </AppLayout>
  );
}
