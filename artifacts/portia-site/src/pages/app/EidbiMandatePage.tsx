import { useState, useMemo } from "react";
import { Link } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { AppLayout } from "@/components/app/AppLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ClipboardList, Plus, CheckCircle2, AlertCircle, Clock,
  ChevronDown, ChevronUp, Trash2, Pencil, Loader2, Info,
  ShieldCheck, TrendingUp, FileDown,
} from "lucide-react";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import {
  api,
  type EidbiTherapistSummary,
  type EidbiDirectHoursEntry,
  type EidbiSupervisionEntry,
  type ClinicSettings,
} from "@/lib/api";

/* ─── Constants ────────────────────────────────────────────── */
const SUPERVISION_TYPES = [
  { value: "individual",           label: "Individual Supervision" },
  { value: "group",                label: "Group Supervision" },
  { value: "direct_observation",   label: "Direct Observation" },
  { value: "case_review",          label: "Case Review / Meeting" },
  { value: "phone_consultation",   label: "Phone / Telehealth Consultation" },
];

function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Monday of the week containing `d`
function weekStart(d: Date): Date {
  const day = d.getDay(); // 0 Sun … 6 Sat
  const diff = (day === 0 ? -6 : 1 - day); // shift to Monday
  const mon = new Date(d);
  mon.setDate(d.getDate() + diff);
  return mon;
}

function buildWeekOptions() {
  const opts: { label: string; start: string; end: string }[] = [];
  const now = new Date();
  for (let i = 0; i < 8; i++) {
    const mon = weekStart(new Date(now));
    mon.setDate(mon.getDate() - i * 7);
    const sun = new Date(mon);
    sun.setDate(mon.getDate() + 6);
    const label = i === 0
      ? "This Week"
      : i === 1
      ? "Last Week"
      : `Week of ${mon.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
    opts.push({ label, start: isoDate(mon), end: isoDate(sun) });
  }
  return opts;
}

function buildMonthOptions() {
  const opts: { label: string; start: string; end: string }[] = [];
  const now = new Date();
  for (let i = 0; i < 12; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    opts.push({
      label: d.toLocaleDateString("en-US", { month: "long", year: "numeric" }),
      start: isoDate(new Date(d.getFullYear(), d.getMonth(), 1)),
      end: isoDate(last),
    });
  }
  return opts;
}

const WEEK_OPTIONS  = buildWeekOptions();
const MONTH_OPTIONS = buildMonthOptions();

const THIS_MONTH_START = MONTH_OPTIONS[0].start;
const THIS_MONTH_END   = MONTH_OPTIONS[0].end;

/* ─── Helpers ───────────────────────────────────────────────── */
function therapistName(t: EidbiTherapistSummary["therapist"]): string {
  return t.firstName ? `${t.firstName}${t.lastName ? " " + t.lastName : ""}` : (t.email ?? "Therapist");
}

function fmt(h: number): string {
  return h % 1 === 0 ? `${h}h` : `${h.toFixed(2)}h`;
}

function minToHours(m: number): string {
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h === 0) return `${rem}m`;
  return rem === 0 ? `${h}h` : `${h}h ${rem}m`;
}

function compliancePct(s: EidbiTherapistSummary): number {
  if (s.requiredSupHours === 0) return 100;
  return Math.min(100, Math.round((s.supHours / s.requiredSupHours) * 100));
}

/* ─── Main Component ────────────────────────────────────────── */
export default function EidbiMandatePage() {
  const queryClient = useQueryClient();

  const [periodView, setPeriodView] = useState<"week" | "month">("week");
  const [selectedWeekKey, setSelectedWeekKey]   = useState("0");
  const [selectedMonthKey, setSelectedMonthKey] = useState("0");
  const [periodStart, setPeriodStart] = useState(WEEK_OPTIONS[0].start);
  const [periodEnd, setPeriodEnd]     = useState(WEEK_OPTIONS[0].end);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const activePeriodLabel =
    periodView === "week"
      ? WEEK_OPTIONS[parseInt(selectedWeekKey)]?.label ?? "This Week"
      : MONTH_OPTIONS[parseInt(selectedMonthKey)]?.label ?? "";

  // Log Direct Hours dialog
  const [directDialog, setDirectDialog] = useState<{ open: boolean; therapistId: string; therapistName: string; editing: EidbiDirectHoursEntry | null }>({
    open: false, therapistId: "", therapistName: "", editing: null,
  });
  const [directForm, setDirectForm] = useState({ directHours: "", periodStart: THIS_MONTH_START, periodEnd: THIS_MONTH_END, notes: "" });

  // Log Supervision dialog
  const [supDialog, setSupDialog] = useState<{ open: boolean; therapistId: string; therapistName: string; editing: EidbiSupervisionEntry | null }>({
    open: false, therapistId: "", therapistName: "", editing: null,
  });
  const [supForm, setSupForm] = useState({ supervisionDate: TODAY(), durationHours: "", durationMins: "0", supervisionType: "individual", notes: "" });

  /* ─── Queries ─── */
  const { data: summaryData, isLoading } = useQuery({
    queryKey: ["eidbi-summary", periodStart, periodEnd],
    queryFn: () => api.eidbi.summary({ start: periodStart, end: periodEnd }),
  });

  const { data: detailData, isLoading: detailLoading } = useQuery({
    queryKey: ["eidbi-detail", expandedId, periodStart, periodEnd],
    queryFn: () => api.eidbi.therapistDetail(expandedId!, { start: periodStart, end: periodEnd }),
    enabled: !!expandedId,
  });

  /* ─── Mutations ─── */
  const logDirectMutation = useMutation({
    mutationFn: (data: Parameters<typeof api.eidbi.logDirectHours>[0]) => api.eidbi.logDirectHours(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["eidbi-summary"] });
      queryClient.invalidateQueries({ queryKey: ["eidbi-detail"] });
      setDirectDialog((d) => ({ ...d, open: false }));
    },
  });

  const updateDirectMutation = useMutation({
    mutationFn: ({ id, data }: { id: number; data: any }) => api.eidbi.updateDirectHours(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["eidbi-summary"] });
      queryClient.invalidateQueries({ queryKey: ["eidbi-detail"] });
      setDirectDialog((d) => ({ ...d, open: false }));
    },
  });

  const deleteDirectMutation = useMutation({
    mutationFn: (id: number) => api.eidbi.deleteDirectHours(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["eidbi-summary"] });
      queryClient.invalidateQueries({ queryKey: ["eidbi-detail"] });
    },
  });

  const logSupMutation = useMutation({
    mutationFn: (data: Parameters<typeof api.eidbi.logSupervision>[0]) => api.eidbi.logSupervision(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["eidbi-summary"] });
      queryClient.invalidateQueries({ queryKey: ["eidbi-detail"] });
      setSupDialog((d) => ({ ...d, open: false }));
    },
  });

  const updateSupMutation = useMutation({
    mutationFn: ({ id, data }: { id: number; data: any }) => api.eidbi.updateSupervision(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["eidbi-summary"] });
      queryClient.invalidateQueries({ queryKey: ["eidbi-detail"] });
      setSupDialog((d) => ({ ...d, open: false }));
    },
  });

  const deleteSupMutation = useMutation({
    mutationFn: (id: number) => api.eidbi.deleteSupervision(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["eidbi-summary"] });
      queryClient.invalidateQueries({ queryKey: ["eidbi-detail"] });
    },
  });

  /* ─── PDF Export ─── */
  const [exporting, setExporting] = useState(false);

  const exportPDF = async () => {
    if (!summaryData) return;
    setExporting(true);
    try {
      const { summary: therapists, periodStart: ps, periodEnd: pe, mandateRatio } = summaryData;

      // Fetch clinic settings + all therapist detail logs in parallel
      const [clinic, ...details] = await Promise.all([
        api.settings.getClinic().catch(() => ({ clinicName: null, logoData: null } as ClinicSettings)),
        ...therapists.map((s) =>
          api.eidbi.therapistDetail(s.therapist.id, { start: ps, end: pe })
        ),
      ]);

      const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      const pageW = doc.internal.pageSize.getWidth();
      const margin = 16;
      const headerH = 32;

      // ── Header ──
      doc.setFillColor(37, 99, 235);
      doc.rect(0, 0, pageW, headerH, "F");
      doc.setTextColor(255, 255, 255);

      let textAreaRight = pageW - margin;
      if (clinic.logoData) {
        try {
          const logoW = 22;
          const logoH = 22;
          const logoX = pageW - margin - logoW;
          const logoY = (headerH - logoH) / 2;
          const fmt = clinic.logoData.startsWith("data:image/png") ? "PNG"
            : clinic.logoData.startsWith("data:image/webp") ? "WEBP"
            : "JPEG";
          doc.addImage(clinic.logoData, fmt, logoX, logoY, logoW, logoH, undefined, "FAST");
          textAreaRight = logoX - 4;
        } catch { /* logo failed — continue */ }
      }

      const clinicDisplayName = clinic.clinicName?.trim() || "Portia ABA Software";
      doc.setFont("helvetica", "bold");
      doc.setFontSize(14);
      doc.text("EIDBI 1:" + mandateRatio + " Compliance Report", margin, 12);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      doc.text(clinicDisplayName, margin, 20);
      const periodLabel = `${formatDate(ps)} – ${formatDate(pe)}`;
      doc.text(periodLabel, textAreaRight, 20, { align: "right" });
      doc.text(`Generated: ${formatDate(TODAY())}`, textAreaRight, 27, { align: "right" });

      let y = headerH + 8;

      // ── Compliance Summary Table ──
      doc.setTextColor(30, 30, 30);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(11);
      doc.text("Practitioner Compliance Summary", margin, y);
      y += 2;

      autoTable(doc, {
        startY: y,
        margin: { left: margin, right: margin },
        head: [["Practitioner", "Direct Hrs", "Sup Hrs", "Required Hrs", "Ratio", "Status"]],
        body: therapists.map((s) => {
          const pct = compliancePct(s);
          const noData = s.directHours === 0 && s.supHours === 0;
          const statusText = noData
            ? "No Data"
            : s.compliant
            ? "✓ Compliant"
            : `✗ Short ${fmt(s.shortfallHours)}`;
          return [
            therapistName(s.therapist),
            fmt(s.directHours),
            fmt(s.supHours),
            fmt(s.requiredSupHours),
            s.directHours > 0 ? `1:${s.ratio.toFixed(1)}` : "—",
            statusText,
          ];
        }),
        headStyles: { fillColor: [37, 99, 235], textColor: 255, fontStyle: "bold", fontSize: 9 },
        bodyStyles: { fontSize: 9 },
        alternateRowStyles: { fillColor: [245, 247, 255] },
        columnStyles: {
          0: { cellWidth: 50 },
          1: { cellWidth: 24, halign: "center" },
          2: { cellWidth: 24, halign: "center" },
          3: { cellWidth: 28, halign: "center" },
          4: { cellWidth: 20, halign: "center" },
          5: { cellWidth: 32, halign: "center" },
        },
        didParseCell: (data) => {
          if (data.section === "body" && data.column.index === 5) {
            const txt = String(data.cell.text);
            if (txt.startsWith("✓")) {
              data.cell.styles.textColor = [5, 150, 105] as any; // emerald
              data.cell.styles.fontStyle = "bold";
            } else if (txt.startsWith("✗")) {
              data.cell.styles.textColor = [220, 38, 38] as any; // rose
              data.cell.styles.fontStyle = "bold";
            }
          }
        },
      });

      // ── Per-practitioner Supervision Detail ──
      const hasAnyLogs = details.some(
        (d) => d.supervisionLogs.length > 0 || d.directHours.length > 0
      );

      if (hasAnyLogs) {
        // Check if we need a new page (estimate: need ~40px min)
        const currentY = (doc as any).lastAutoTable?.finalY ?? y + 20;
        if (currentY > doc.internal.pageSize.getHeight() - 50) {
          doc.addPage();
          y = margin;
        } else {
          y = currentY + 10;
        }

        doc.setFont("helvetica", "bold");
        doc.setFontSize(11);
        doc.setTextColor(30, 30, 30);
        doc.text("Supervision Session Detail", margin, y);
        y += 4;

        for (let i = 0; i < therapists.length; i++) {
          const s = therapists[i];
          const detail = details[i];
          if (!detail.supervisionLogs.length && !detail.directHours.length) continue;

          const checkY = (doc as any).lastAutoTable?.finalY ?? y;
          const nextY = i === 0 ? y : checkY + 6;
          if (nextY > doc.internal.pageSize.getHeight() - 40) {
            doc.addPage();
            y = margin;
          } else {
            y = nextY;
          }

          // Practitioner sub-header
          const name = therapistName(s.therapist);
          const badge = s.requiredSupHours === 0
            ? "No Data"
            : s.compliant
            ? "✓ Compliant"
            : `✗ ${fmt(s.shortfallHours)} short`;
          doc.setFont("helvetica", "bold");
          doc.setFontSize(9);
          doc.setTextColor(37, 99, 235);
          doc.text(name, margin, y);
          doc.setFont("helvetica", "normal");
          doc.setTextColor(100, 100, 100);
          doc.text(badge, margin + doc.getTextWidth(name) + 3, y);
          y += 3;

          if (detail.supervisionLogs.length > 0) {
            autoTable(doc, {
              startY: y,
              margin: { left: margin + 4, right: margin },
              head: [["Date", "Type", "Duration", "Notes"]],
              body: detail.supervisionLogs.map((sl) => [
                formatDate(sl.supervisionDate),
                SUPERVISION_TYPES.find((t) => t.value === sl.supervisionType)?.label ?? sl.supervisionType,
                minToHours(sl.durationMinutes),
                sl.notes ?? "",
              ]),
              headStyles: { fillColor: [99, 102, 241], textColor: 255, fontSize: 8, fontStyle: "bold" },
              bodyStyles: { fontSize: 8 },
              alternateRowStyles: { fillColor: [248, 250, 252] },
              columnStyles: {
                0: { cellWidth: 30 },
                1: { cellWidth: 48 },
                2: { cellWidth: 22, halign: "center" },
                3: { cellWidth: "auto" as any },
              },
            });
          }
        }
      }

      // ── Footer on every page ──
      const pageCount = (doc.internal as any).getNumberOfPages();
      for (let pg = 1; pg <= pageCount; pg++) {
        doc.setPage(pg);
        const ph = doc.internal.pageSize.getHeight();
        doc.setFontSize(7);
        doc.setTextColor(160, 160, 160);
        doc.setFont("helvetica", "normal");
        doc.text(`${clinicDisplayName} — Confidential EIDBI Compliance Document`, margin, ph - 7);
        doc.text(`Page ${pg} of ${pageCount}`, pageW - margin, ph - 7, { align: "right" });
      }

      const safeDate = TODAY().replace(/-/g, "");
      doc.save(`eidbi_compliance_${safeDate}.pdf`);
    } catch (e) {
      console.error("EIDBI PDF export failed", e);
    } finally {
      setExporting(false);
    }
  };

  /* ─── Period selection handlers ─── */
  const handleWeekSelect = (key: string) => {
    setSelectedWeekKey(key);
    const w = WEEK_OPTIONS[parseInt(key)];
    if (w) { setPeriodStart(w.start); setPeriodEnd(w.end); }
  };

  const handleMonthSelect = (key: string) => {
    setSelectedMonthKey(key);
    const m = MONTH_OPTIONS[parseInt(key)];
    if (m) { setPeriodStart(m.start); setPeriodEnd(m.end); }
  };

  const switchView = (view: "week" | "month") => {
    setPeriodView(view);
    if (view === "week") {
      const w = WEEK_OPTIONS[parseInt(selectedWeekKey)];
      if (w) { setPeriodStart(w.start); setPeriodEnd(w.end); }
    } else {
      const m = MONTH_OPTIONS[parseInt(selectedMonthKey)];
      if (m) { setPeriodStart(m.start); setPeriodEnd(m.end); }
    }
  };

  /* ─── Open dialogs ─── */
  const openDirectDialog = (s: EidbiTherapistSummary, editing: EidbiDirectHoursEntry | null = null) => {
    setDirectForm({
      directHours: editing ? String(parseFloat(editing.directHours)) : "",
      periodStart: editing?.periodStart ?? periodStart,
      periodEnd: editing?.periodEnd ?? periodEnd,
      notes: editing?.notes ?? "",
    });
    setDirectDialog({ open: true, therapistId: s.therapist.id, therapistName: therapistName(s.therapist), editing });
  };

  const openSupDialog = (s: EidbiTherapistSummary, editing: EidbiSupervisionEntry | null = null) => {
    const h = editing ? Math.floor(editing.durationMinutes / 60) : 1;
    const m = editing ? editing.durationMinutes % 60 : 0;
    setSupForm({
      supervisionDate: editing?.supervisionDate ?? TODAY(),
      durationHours: String(h),
      durationMins: String(m),
      supervisionType: editing?.supervisionType ?? "individual",
      notes: editing?.notes ?? "",
    });
    setSupDialog({ open: true, therapistId: s.therapist.id, therapistName: therapistName(s.therapist), editing });
  };

  /* ─── Submit handlers ─── */
  const handleDirectSave = () => {
    const hrs = parseFloat(directForm.directHours);
    if (!hrs || hrs <= 0) return;
    if (directDialog.editing) {
      updateDirectMutation.mutate({ id: directDialog.editing.id, data: { directHours: hrs, periodStart: directForm.periodStart, periodEnd: directForm.periodEnd, notes: directForm.notes || undefined } });
    } else {
      logDirectMutation.mutate({ therapistId: directDialog.therapistId, periodStart: directForm.periodStart, periodEnd: directForm.periodEnd, directHours: hrs, notes: directForm.notes || undefined });
    }
  };

  const handleSupSave = () => {
    const totalMins = (parseInt(supForm.durationHours) || 0) * 60 + (parseInt(supForm.durationMins) || 0);
    if (!totalMins || !supForm.supervisionDate || !supDialog.therapistId) return;
    if (supDialog.editing) {
      updateSupMutation.mutate({ id: supDialog.editing.id, data: { supervisionDate: supForm.supervisionDate, durationMinutes: totalMins, supervisionType: supForm.supervisionType, notes: supForm.notes || undefined } });
    } else {
      logSupMutation.mutate({ superviseeId: supDialog.therapistId, supervisionDate: supForm.supervisionDate, durationMinutes: totalMins, supervisionType: supForm.supervisionType, notes: supForm.notes || undefined });
    }
  };

  /* ─── Summary stats ─── */
  const summary = summaryData?.summary ?? [];
  const compliantCount = summary.filter((s) => s.compliant || s.requiredSupHours === 0).length;
  const atRiskCount = summary.filter((s) => !s.compliant && s.requiredSupHours > 0).length;
  const totalTeamHours = summary.reduce((acc, s) => acc + s.directHours, 0);

  /* ─── Render ─── */
  return (
    <AppLayout title="EIDBI Mandate">
      <div className="max-w-4xl mx-auto space-y-6">

        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-start gap-4">
          <div className="flex-1">
            <h2 className="text-2xl font-bold text-foreground">EIDBI 1:16 Mandate</h2>
            <p className="text-sm text-muted-foreground mt-1">
              Minnesota regulations require 1 hour of qualified supervisor time for every 16 hours
              of EIDBI direct services delivered by each practitioner.
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              Hours worked come from submitted session notes billed as 97153 or 97154. A manual
              entry for the period replaces the note total.
            </p>
            {summary.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                onClick={exportPDF}
                disabled={exporting || isLoading}
                className="mt-3 rounded-xl gap-1.5"
              >
                {exporting
                  ? <><Loader2 className="w-4 h-4 animate-spin" /> Generating…</>
                  : <><FileDown className="w-4 h-4" /> Export PDF</>
                }
              </Button>
            )}
          </div>

          {/* Period picker — Week / Month toggle */}
          <div className="shrink-0 flex flex-col gap-2 w-full sm:w-60">
            {/* Toggle */}
            <div className="flex rounded-xl border border-border overflow-hidden bg-slate-50 p-0.5 gap-0.5">
              {(["week", "month"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => switchView(v)}
                  className={`flex-1 text-xs font-semibold py-1.5 rounded-lg transition-colors capitalize
                    ${periodView === v
                      ? "bg-white shadow-sm text-foreground"
                      : "text-muted-foreground hover:text-foreground"}`}
                >
                  {v === "week" ? "Weekly" : "Monthly"}
                </button>
              ))}
            </div>
            {/* Period dropdown */}
            {periodView === "week" ? (
              <Select value={selectedWeekKey} onValueChange={handleWeekSelect}>
                <SelectTrigger className="rounded-xl text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {WEEK_OPTIONS.map((w, i) => (
                    <SelectItem key={i} value={String(i)}>
                      {w.label}
                      <span className="text-muted-foreground text-[10px] ml-1">
                        {i > 0 && `(${w.start.slice(5)} → ${w.end.slice(5)})`}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Select value={selectedMonthKey} onValueChange={handleMonthSelect}>
                <SelectTrigger className="rounded-xl text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MONTH_OPTIONS.map((m, i) => (
                    <SelectItem key={i} value={String(i)}>
                      {m.label}
                      {i === 0 && " (current)"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
        </div>

        {/* Summary bar */}
        {!isLoading && summary.length > 0 && (
          <div className="grid grid-cols-3 gap-3">
            <StatCard
              icon={<ShieldCheck className="w-5 h-5 text-emerald-600" />}
              label="Compliant"
              value={String(compliantCount)}
              sub={`of ${summary.length} practitioners`}
              color="bg-emerald-50 border-emerald-200"
            />
            <StatCard
              icon={<AlertCircle className="w-5 h-5 text-rose-500" />}
              label="At Risk"
              value={String(atRiskCount)}
              sub="need more supervision"
              color={atRiskCount > 0 ? "bg-rose-50 border-rose-200" : "bg-slate-50 border-border"}
            />
            <StatCard
              icon={<TrendingUp className="w-5 h-5 text-primary" />}
              label="Total BT Hours"
              value={fmt(totalTeamHours)}
              sub={activePeriodLabel}
              color="bg-primary/5 border-primary/20"
            />
          </div>
        )}

        {/* Mandate explainer */}
        <div className="flex items-start gap-3 bg-blue-50 border border-blue-200 rounded-xl px-4 py-3">
          <Info className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />
          <p className="text-xs text-blue-800 leading-relaxed">
            <strong>How it works:</strong> Log each practitioner's direct EIDBI service hours, then log your supervision
            sessions with them. The dashboard calculates whether you've met the 1:16 ratio. Supervision types include
            individual, group (counts toward each participant), direct observation, case review, and phone/telehealth.
          </p>
        </div>

        {/* Therapist cards */}
        {isLoading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => <div key={i} className="h-28 bg-white rounded-2xl border animate-pulse" />)}
          </div>
        ) : summary.length === 0 ? (
          <div className="text-center py-20 bg-white rounded-2xl border border-dashed border-border">
            <ClipboardList className="w-12 h-12 text-muted-foreground/30 mx-auto mb-3" />
            <p className="font-semibold text-foreground">No practitioners yet</p>
            <p className="text-sm text-muted-foreground mt-1">
              Practitioners (RBTs) appear here once they join the team.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {summary.map((s) => {
              const pct = compliancePct(s);
              const isExpanded = expandedId === s.therapist.id;
              const noData = s.directHours === 0 && s.supHours === 0;

              return (
                <div
                  key={s.therapist.id}
                  className={`bg-white rounded-2xl border transition-all
                    ${s.compliant || noData ? "border-border" : "border-rose-300"}`}
                >
                  {/* Summary row */}
                  <div className="p-4">
                    <div className="flex items-center gap-4">
                      {/* Avatar */}
                      <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 text-sm font-bold
                        ${noData ? "bg-slate-100 text-slate-400" : s.compliant ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"}`}>
                        {therapistName(s.therapist).charAt(0).toUpperCase()}
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-semibold text-foreground">{therapistName(s.therapist)}</p>
                          {noData ? (
                            <span className="text-[10px] text-muted-foreground bg-slate-100 px-2 py-0.5 rounded-full font-medium">No data logged</span>
                          ) : s.compliant ? (
                            <span className="text-[10px] text-emerald-700 bg-emerald-100 border border-emerald-200 px-2 py-0.5 rounded-full font-bold flex items-center gap-1">
                              <CheckCircle2 className="w-2.5 h-2.5" /> Compliant
                            </span>
                          ) : (
                            <span className="text-[10px] text-rose-700 bg-rose-100 border border-rose-200 px-2 py-0.5 rounded-full font-bold flex items-center gap-1">
                              <AlertCircle className="w-2.5 h-2.5" /> {fmt(s.shortfallHours)} short
                            </span>
                          )}
                        </div>

                        {/* Hours stat strip */}
                        <div className="mt-2 flex items-center gap-3">
                          <HoursStat
                            label="Hours Worked"
                            value={fmt(s.directHours)}
                            highlight
                          />
                          <div className="w-px h-6 bg-border shrink-0" />
                          <HoursStat
                            label="Supervision"
                            value={fmt(s.supHours)}
                          />
                          <div className="w-px h-6 bg-border shrink-0" />
                          <HoursStat
                            label="Required"
                            value={fmt(s.requiredSupHours)}
                          />
                          {!noData && s.ratio > 0 && (
                            <>
                              <div className="w-px h-6 bg-border shrink-0" />
                              <HoursStat label="Ratio" value={`1:${s.ratio.toFixed(1)}`} />
                            </>
                          )}
                        </div>

                        <p className="mt-1 text-[10px] text-muted-foreground">
                          {s.directHoursSource === "manual"
                            ? `Manual entry used · session notes show ${fmt(s.noteHours)}`
                            : "From session notes"}
                          {s.draftNoteHours > 0 && (
                            <span className="text-amber-700"> · {fmt(s.draftNoteHours)} more in draft notes, not counted</span>
                          )}
                        </p>

                        {/* Progress bar */}
                        {!noData && (
                          <div className="mt-2 space-y-0.5">
                            <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all ${s.compliant ? "bg-emerald-500" : pct >= 75 ? "bg-amber-400" : "bg-rose-500"}`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <p className="text-[10px] text-muted-foreground">
                              {pct}% of required supervision met
                            </p>
                          </div>
                        )}
                      </div>

                      {/* Actions */}
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => openDirectDialog(s)}
                          className="text-xs text-muted-foreground hover:text-foreground hover:bg-slate-100 px-2 py-1.5 rounded-lg transition-colors font-medium flex items-center gap-1"
                          title="Enter direct hours manually, replacing the session note total"
                        >
                          <Clock className="w-3.5 h-3.5" /> Override hrs
                        </button>
                        <button
                          type="button"
                          onClick={() => openSupDialog(s)}
                          className="text-xs text-primary hover:bg-primary/10 border border-primary/30 px-2 py-1.5 rounded-lg transition-colors font-semibold flex items-center gap-1"
                          title="Log supervision session"
                        >
                          <Plus className="w-3.5 h-3.5" /> Supervision
                        </button>
                        <button
                          type="button"
                          onClick={() => setExpandedId(isExpanded ? null : s.therapist.id)}
                          className="p-1.5 text-muted-foreground hover:text-foreground hover:bg-slate-100 rounded-lg transition-colors"
                        >
                          {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Expanded detail */}
                  {isExpanded && (
                    <div className="border-t border-border px-4 pb-4 pt-3 space-y-4">
                      {detailLoading ? (
                        <div className="flex items-center gap-2 text-sm text-muted-foreground py-4 justify-center">
                          <Loader2 className="w-4 h-4 animate-spin" /> Loading logs…
                        </div>
                      ) : (
                        <div className="grid sm:grid-cols-2 gap-4">
                          {/* Direct hours log */}
                          <div>
                            <div className="flex items-center justify-between mb-2">
                              <p className="text-xs font-bold text-muted-foreground uppercase tracking-wide">Manual Overrides</p>
                              <button type="button" onClick={() => openDirectDialog(s)} className="text-xs text-primary hover:underline flex items-center gap-0.5">
                                <Plus className="w-3 h-3" /> Add
                              </button>
                            </div>
                            {!detailData?.directHours.length ? (
                              <p className="text-xs text-muted-foreground italic">None. Session note hours are used.</p>
                            ) : (
                              <div className="space-y-2">
                                {detailData.directHours.map((dh) => (
                                  <div key={dh.id} className="flex items-start gap-2 bg-slate-50 rounded-xl p-2.5 group">
                                    <div className="flex-1 min-w-0">
                                      <p className="text-xs font-semibold text-foreground">{fmt(parseFloat(dh.directHours))} direct hours</p>
                                      <p className="text-[10px] text-muted-foreground mt-0.5">
                                        {formatDate(dh.periodStart)} → {formatDate(dh.periodEnd)}
                                      </p>
                                      {dh.notes && <p className="text-[10px] text-muted-foreground mt-0.5 italic">{dh.notes}</p>}
                                    </div>
                                    <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                      <button type="button" onClick={() => openDirectDialog(s, dh)}
                                        className="p-1 text-muted-foreground hover:text-foreground hover:bg-white rounded">
                                        <Pencil className="w-3 h-3" />
                                      </button>
                                      <button type="button" onClick={() => deleteDirectMutation.mutate(dh.id)}
                                        className="p-1 text-muted-foreground hover:text-destructive hover:bg-white rounded">
                                        <Trash2 className="w-3 h-3" />
                                      </button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          {/* Sessions behind the note hours */}
                          <div className="sm:col-span-2">
                            <p className="text-xs font-bold text-muted-foreground uppercase tracking-wide mb-2">
                              Direct-service sessions ({detailData?.directSessions.length ?? 0})
                            </p>
                            {!detailData?.directSessions.length ? (
                              <p className="text-xs text-muted-foreground italic">No 97153 or 97154 session notes in this period.</p>
                            ) : (
                              <div className="max-h-56 overflow-y-auto rounded-xl border border-border divide-y divide-border">
                                {detailData.directSessions.map((session) => (
                                  <Link key={session.id} href={`/app/learners/${session.learnerId}/notes/${session.id}`}>
                                    <div className="flex items-center justify-between gap-3 px-3 py-1.5 text-xs hover:bg-slate-50 cursor-pointer">
                                      <span className="tabular-nums text-muted-foreground w-24 shrink-0">{formatDate(session.sessionDate)}</span>
                                      <span className="flex-1 truncate text-foreground">{session.learnerName}</span>
                                      {!session.submitted && (
                                        <span className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 px-1.5 rounded-full">Draft</span>
                                      )}
                                      <span className="tabular-nums font-medium">{minToHours(session.durationMinutes)}</span>
                                    </div>
                                  </Link>
                                ))}
                              </div>
                            )}
                          </div>

                          {/* Supervision log */}
                          <div>
                            <div className="flex items-center justify-between mb-2">
                              <p className="text-xs font-bold text-muted-foreground uppercase tracking-wide">Supervision Sessions</p>
                              <button type="button" onClick={() => openSupDialog(s)} className="text-xs text-primary hover:underline flex items-center gap-0.5">
                                <Plus className="w-3 h-3" /> Log
                              </button>
                            </div>
                            {!detailData?.supervisionLogs.length ? (
                              <p className="text-xs text-muted-foreground italic">None logged for this period.</p>
                            ) : (
                              <div className="space-y-2">
                                {detailData.supervisionLogs.map((sl) => (
                                  <div key={sl.id} className="flex items-start gap-2 bg-slate-50 rounded-xl p-2.5 group">
                                    <div className="flex-1 min-w-0">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <p className="text-xs font-semibold text-foreground">{minToHours(sl.durationMinutes)}</p>
                                        <span className="text-[10px] text-primary bg-primary/10 px-1.5 py-0.5 rounded-full font-medium">
                                          {SUPERVISION_TYPES.find((t) => t.value === sl.supervisionType)?.label ?? sl.supervisionType}
                                        </span>
                                      </div>
                                      <p className="text-[10px] text-muted-foreground mt-0.5">{formatDate(sl.supervisionDate)}</p>
                                      {sl.notes && <p className="text-[10px] text-muted-foreground mt-0.5 italic">{sl.notes}</p>}
                                    </div>
                                    <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                      <button type="button" onClick={() => openSupDialog(s, sl)}
                                        className="p-1 text-muted-foreground hover:text-foreground hover:bg-white rounded">
                                        <Pencil className="w-3 h-3" />
                                      </button>
                                      <button type="button" onClick={() => deleteSupMutation.mutate(sl.id)}
                                        className="p-1 text-muted-foreground hover:text-destructive hover:bg-white rounded">
                                        <Trash2 className="w-3 h-3" />
                                      </button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ── Log Direct Hours Dialog ── */}
      <Dialog open={directDialog.open} onOpenChange={(o) => setDirectDialog((d) => ({ ...d, open: o }))}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {directDialog.editing ? "Edit" : "Add"} Manual Direct Hours
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="bg-slate-50 border border-border rounded-xl px-3 py-2">
              <p className="text-xs text-muted-foreground">Practitioner</p>
              <p className="text-sm font-semibold text-foreground">{directDialog.therapistName}</p>
            </div>
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
              Only needed for services not documented in session notes. A manual entry replaces the
              session note total for any period it overlaps.
            </p>
            <div>
              <Label>Direct Hours *</Label>
              <Input
                type="number"
                min="0.25"
                step="0.25"
                value={directForm.directHours}
                onChange={(e) => setDirectForm((f) => ({ ...f, directHours: e.target.value }))}
                placeholder="e.g. 12.5"
                className="mt-1 rounded-xl"
              />
              <p className="text-[10px] text-muted-foreground mt-1">
                Requires {directForm.directHours ? (parseFloat(directForm.directHours) / 16).toFixed(2) : "0"} hrs supervision at the 1:16 ratio.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Period Start *</Label>
                <Input type="date" value={directForm.periodStart}
                  onChange={(e) => setDirectForm((f) => ({ ...f, periodStart: e.target.value }))}
                  className="mt-1 rounded-xl" />
              </div>
              <div>
                <Label>Period End *</Label>
                <Input type="date" value={directForm.periodEnd}
                  onChange={(e) => setDirectForm((f) => ({ ...f, periodEnd: e.target.value }))}
                  className="mt-1 rounded-xl" />
              </div>
            </div>
            <div>
              <Label>Notes</Label>
              <Textarea value={directForm.notes}
                onChange={(e) => setDirectForm((f) => ({ ...f, notes: e.target.value }))}
                placeholder="Optional note…" rows={2} className="mt-1 rounded-xl" />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setDirectDialog((d) => ({ ...d, open: false }))} className="rounded-xl">Cancel</Button>
            <Button
              onClick={handleDirectSave}
              disabled={!directForm.directHours || parseFloat(directForm.directHours) <= 0 || logDirectMutation.isPending || updateDirectMutation.isPending}
              className="rounded-xl"
            >
              {(logDirectMutation.isPending || updateDirectMutation.isPending)
                ? <><Loader2 className="w-4 h-4 animate-spin mr-1" /> Saving…</>
                : directDialog.editing ? "Save Changes" : "Log Hours"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Log Supervision Session Dialog ── */}
      <Dialog open={supDialog.open} onOpenChange={(o) => setSupDialog((d) => ({ ...d, open: o }))}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {supDialog.editing ? "Edit" : "Log"} Supervision Session
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="bg-slate-50 border border-border rounded-xl px-3 py-2">
              <p className="text-xs text-muted-foreground">Practitioner</p>
              <p className="text-sm font-semibold text-foreground">{supDialog.therapistName}</p>
            </div>
            <div>
              <Label>Date *</Label>
              <Input type="date" value={supForm.supervisionDate}
                onChange={(e) => setSupForm((f) => ({ ...f, supervisionDate: e.target.value }))}
                className="mt-1 rounded-xl" />
            </div>
            <div>
              <Label>Duration *</Label>
              <div className="flex gap-2 mt-1">
                <div className="flex-1">
                  <Input
                    type="number" min="0" placeholder="Hours"
                    value={supForm.durationHours}
                    onChange={(e) => setSupForm((f) => ({ ...f, durationHours: e.target.value }))}
                    className="rounded-xl"
                  />
                  <p className="text-[10px] text-muted-foreground mt-0.5 text-center">hours</p>
                </div>
                <div className="flex-1">
                  <Select value={supForm.durationMins} onValueChange={(v) => setSupForm((f) => ({ ...f, durationMins: v }))}>
                    <SelectTrigger className="rounded-xl"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {[0, 15, 30, 45].map((m) => (
                        <SelectItem key={m} value={String(m)}>{m} min</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-[10px] text-muted-foreground mt-0.5 text-center">minutes</p>
                </div>
              </div>
              {(parseInt(supForm.durationHours) || 0) + (parseInt(supForm.durationMins) || 0) > 0 && (
                <p className="text-[10px] text-muted-foreground mt-1">
                  Total: {minToHours((parseInt(supForm.durationHours) || 0) * 60 + (parseInt(supForm.durationMins) || 0))} = {(((parseInt(supForm.durationHours) || 0) * 60 + (parseInt(supForm.durationMins) || 0)) / 60 * 16).toFixed(1)} direct service hours covered
                </p>
              )}
            </div>
            <div>
              <Label>Supervision Type *</Label>
              <Select value={supForm.supervisionType} onValueChange={(v) => setSupForm((f) => ({ ...f, supervisionType: v }))}>
                <SelectTrigger className="mt-1 rounded-xl"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {SUPERVISION_TYPES.map((t) => (
                    <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Notes</Label>
              <Textarea value={supForm.notes}
                onChange={(e) => setSupForm((f) => ({ ...f, notes: e.target.value }))}
                placeholder="Topics covered, observations, goals for next session…"
                rows={2} className="mt-1 rounded-xl" />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setSupDialog((d) => ({ ...d, open: false }))} className="rounded-xl">Cancel</Button>
            <Button
              onClick={handleSupSave}
              disabled={
                !supForm.supervisionDate ||
                ((parseInt(supForm.durationHours) || 0) * 60 + (parseInt(supForm.durationMins) || 0)) === 0 ||
                logSupMutation.isPending || updateSupMutation.isPending
              }
              className="rounded-xl"
            >
              {(logSupMutation.isPending || updateSupMutation.isPending)
                ? <><Loader2 className="w-4 h-4 animate-spin mr-1" /> Saving…</>
                : supDialog.editing ? "Save Changes" : "Log Session"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppLayout>
  );
}

/* ─── Sub-components ─────────────────────────────────────────── */
function StatCard({ icon, label, value, sub, color }: {
  icon: React.ReactNode; label: string; value: string; sub: string; color: string;
}) {
  return (
    <div className={`rounded-2xl border p-4 flex items-center gap-3 ${color}`}>
      <div className="shrink-0">{icon}</div>
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground font-medium truncate">{label}</p>
        <p className="text-xl font-bold text-foreground leading-tight">{value}</p>
        <p className="text-[10px] text-muted-foreground truncate">{sub}</p>
      </div>
    </div>
  );
}

function HoursStat({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5 min-w-0">
      <p className="text-[10px] text-muted-foreground font-medium uppercase tracking-wide whitespace-nowrap">{label}</p>
      <p className={`text-sm font-bold leading-tight ${highlight ? "text-foreground" : "text-muted-foreground"}`}>{value}</p>
    </div>
  );
}

/* ─── Pure helpers ───────────────────────────────────────────── */
function TODAY(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function formatDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  return `${months[parseInt(m) - 1]} ${parseInt(d)}, ${y}`;
}
