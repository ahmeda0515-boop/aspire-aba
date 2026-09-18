import { useState, useEffect, useCallback, useMemo } from "react";
import { api, type VbmappAssessment, type ClinicSettings } from "@/lib/api";
import { VBMAPP_DOMAINS, EMPTY_SCORES } from "@/lib/vbmapp";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  Legend, ResponsiveContainer,
} from "recharts";
import { format } from "date-fns";
import { Plus, Trash2, BarChart2, TrendingUp, ArrowUpRight, ArrowDownRight, Minus, FileDown } from "lucide-react";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

interface Props { learnerId: number; learnerName?: string }

type ScoreMap = Record<string, { level1: number; level2: number; level3: number }>;
type ViewMode = "single" | "trend";

function ScoreInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <input
      type="number"
      min={0}
      max={5}
      value={value}
      onChange={(e) => {
        const v = Math.max(0, Math.min(5, parseInt(e.target.value) || 0));
        onChange(v);
      }}
      className="w-14 h-8 text-center border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
    />
  );
}

const LEVEL_COLORS = { L1: "#3b82f6", L2: "#8b5cf6", L3: "#10b981" };

export function VBMAPPTab({ learnerId, learnerName }: Props) {
  const [assessments, setAssessments] = useState<VbmappAssessment[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [selectedAssessment, setSelectedAssessment] = useState<VbmappAssessment | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleteId, setDeleteId] = useState<number | null>(null);
  const [form, setForm] = useState({ assessmentDate: new Date().toISOString().split("T")[0], notes: "" });
  const [scores, setScores] = useState<ScoreMap>(EMPTY_SCORES());

  // Trend view state
  const [viewMode, setViewMode] = useState<ViewMode>("single");
  const [trendDomain, setTrendDomain] = useState<string>(VBMAPP_DOMAINS[0].id);
  const [allDetails, setAllDetails] = useState<VbmappAssessment[]>([]);
  const [loadingAllDetails, setLoadingAllDetails] = useState(false);

  const load = useCallback(() => {
    api.vbmapp.list(learnerId)
      .then((d) => {
        const sorted = [...d.assessments].sort((a, b) => a.assessmentDate.localeCompare(b.assessmentDate));
        setAssessments(sorted);
        if (sorted.length > 0 && !selectedId) {
          setSelectedId(sorted[sorted.length - 1].id);
        }
      })
      .catch(() => setAssessments([]))
      .finally(() => setLoading(false));
  }, [learnerId, selectedId]);

  useEffect(() => { load(); }, [load]);

  // Load individual assessment detail for single view
  useEffect(() => {
    if (!selectedId) { setSelectedAssessment(null); return; }
    setLoadingDetail(true);
    api.vbmapp.get(learnerId, selectedId)
      .then((d) => setSelectedAssessment(d.assessment))
      .catch(() => setSelectedAssessment(null))
      .finally(() => setLoadingDetail(false));
  }, [selectedId, learnerId]);

  // Load all assessment details when switching to trend view
  useEffect(() => {
    if (viewMode !== "trend" || assessments.length === 0) return;
    setLoadingAllDetails(true);
    Promise.all(assessments.map((a) => api.vbmapp.get(learnerId, a.id).then((d) => d.assessment)))
      .then((details) => setAllDetails(details.sort((a, b) => a.assessmentDate.localeCompare(b.assessmentDate))))
      .catch(() => setAllDetails([]))
      .finally(() => setLoadingAllDetails(false));
  }, [viewMode, assessments, learnerId]);

  const handleCreate = async () => {
    if (!form.assessmentDate) return;
    setSaving(true);
    try {
      await api.vbmapp.create(learnerId, { assessmentDate: form.assessmentDate, notes: form.notes || undefined, scores });
      setDialogOpen(false);
      setForm({ assessmentDate: new Date().toISOString().split("T")[0], notes: "" });
      setScores(EMPTY_SCORES());
      setSelectedId(null);
      setAllDetails([]);
      load();
    } catch (e) {
      console.error(e);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteId) return;
    await api.vbmapp.delete(learnerId, deleteId).catch(() => {});
    setDeleteId(null);
    if (selectedId === deleteId) setSelectedId(null);
    setAllDetails([]);
    load();
  };

  const updateScore = (domain: string, level: "level1" | "level2" | "level3", val: number) => {
    setScores((prev) => ({ ...prev, [domain]: { ...prev[domain], [level]: val } }));
  };

  // Build bar chart data from selected assessment
  const barChartData = selectedAssessment?.scores
    ? VBMAPP_DOMAINS.map((d) => {
        const s = selectedAssessment.scores!.find((sc) => sc.domain === d.id);
        return { domain: d.label.length > 8 ? d.label.slice(0, 8) + "…" : d.label, fullLabel: d.label, L1: s?.level1 ?? 0, L2: s?.level2 ?? 0, L3: s?.level3 ?? 0 };
      })
    : [];

  // Build line chart data for trend view
  const lineChartData = useMemo(() => {
    return allDetails.map((a) => {
      const s = a.scores?.find((sc) => sc.domain === trendDomain);
      return {
        date: format(new Date(a.assessmentDate + "T00:00:00"), "MMM d, yyyy"),
        shortDate: format(new Date(a.assessmentDate + "T00:00:00"), "MM/dd/yy"),
        L1: s?.level1 ?? 0,
        L2: s?.level2 ?? 0,
        L3: s?.level3 ?? 0,
      };
    });
  }, [allDetails, trendDomain]);

  // Build domain improvement summary (first vs most recent)
  const improvementSummary = useMemo(() => {
    if (allDetails.length < 2) return [];
    const first = allDetails[0];
    const last = allDetails[allDetails.length - 1];
    return VBMAPP_DOMAINS.map((d) => {
      const fs = first.scores?.find((sc) => sc.domain === d.id);
      const ls = last.scores?.find((sc) => sc.domain === d.id);
      const firstTotal = (fs?.level1 ?? 0) + (fs?.level2 ?? 0) + (fs?.level3 ?? 0);
      const lastTotal = (ls?.level1 ?? 0) + (ls?.level2 ?? 0) + (ls?.level3 ?? 0);
      return { id: d.id, label: d.label, firstTotal, lastTotal, delta: lastTotal - firstTotal };
    }).sort((a, b) => b.delta - a.delta);
  }, [allDetails]);

  const totalScore = (a: VbmappAssessment) =>
    (a.scores ?? []).reduce((sum, s) => sum + s.level1 + s.level2 + s.level3, 0);

  const selectedDomainLabel = VBMAPP_DOMAINS.find((d) => d.id === trendDomain)?.label ?? "";

  const [exporting, setExporting] = useState(false);
  const [exportingId, setExportingId] = useState<number | null>(null);

  const exportSinglePDF = async (assessmentId: number) => {
    setExportingId(assessmentId);
    try {
      const [detail, clinic] = await Promise.all([
        api.vbmapp.get(learnerId, assessmentId).then((d) => d.assessment),
        api.settings.getClinic().catch(() => ({ clinicName: null, logoData: null } as ClinicSettings)),
      ]);

      const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      const pageW = doc.internal.pageSize.getWidth();
      const margin = 16;
      let y = margin;

      // ── Header ──
      const headerH = 30;
      doc.setFillColor(37, 99, 235);
      doc.rect(0, 0, pageW, headerH, "F");
      doc.setTextColor(255, 255, 255);

      let textAreaRight = pageW - margin;
      if (clinic.logoData) {
        try {
          const logoW = 20;
          const logoH = 20;
          const logoX = pageW - margin - logoW;
          const logoY = (headerH - logoH) / 2;
          const fmt = clinic.logoData.startsWith("data:image/png") ? "PNG"
                    : clinic.logoData.startsWith("data:image/webp") ? "WEBP"
                    : "JPEG";
          doc.addImage(clinic.logoData, fmt, logoX, logoY, logoW, logoH, undefined, "FAST");
          textAreaRight = logoX - 4;
        } catch {
          // Logo failed to render — continue without it
        }
      }

      const clinicDisplayName = clinic.clinicName?.trim() || "Portia ABA Software";
      doc.setFont("helvetica", "bold");
      doc.setFontSize(15);
      doc.text("VB-MAPP Assessment", margin, 11);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      doc.text(clinicDisplayName, margin, 19);
      doc.text(learnerName ?? "Learner", margin, 26);
      doc.text(
        format(new Date(detail.assessmentDate + "T00:00:00"), "MMMM d, yyyy"),
        textAreaRight, 26, { align: "right" }
      );
      y = headerH + 8;

      // ── Notes ──
      if (detail.notes) {
        doc.setTextColor(100, 100, 100);
        doc.setFont("helvetica", "italic");
        doc.setFontSize(9);
        doc.text(`Notes: ${detail.notes}`, margin, y);
        y += 8;
      }

      // ── Domain Scores ──
      doc.setTextColor(30, 30, 30);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(12);
      doc.text("Domain Scores", margin, y);
      y += 2;

      autoTable(doc, {
        startY: y,
        margin: { left: margin, right: margin },
        head: [["Domain", "Level 1", "Level 2", "Level 3", "Total"]],
        body: VBMAPP_DOMAINS.map((d) => {
          const s = detail.scores?.find((sc) => sc.domain === d.id);
          const l1 = s?.level1 ?? 0;
          const l2 = s?.level2 ?? 0;
          const l3 = s?.level3 ?? 0;
          return [d.label, l1, l2, l3, l1 + l2 + l3];
        }),
        foot: [["Total", "", "", "", totalScore(detail)]],
        headStyles: { fillColor: [37, 99, 235], textColor: 255, fontStyle: "bold", fontSize: 9 },
        footStyles: { fillColor: [230, 236, 255], textColor: [30, 30, 30] as any, fontStyle: "bold", fontSize: 9 },
        bodyStyles: { fontSize: 9 },
        alternateRowStyles: { fillColor: [245, 247, 255] },
        columnStyles: {
          0: { cellWidth: 55 },
          1: { cellWidth: 22, halign: "center" },
          2: { cellWidth: 22, halign: "center" },
          3: { cellWidth: 22, halign: "center" },
          4: { cellWidth: 22, halign: "center", fontStyle: "bold" },
        },
      });

      // ── Footer ──
      doc.setFontSize(8);
      doc.setTextColor(160, 160, 160);
      doc.setFont("helvetica", "normal");
      const ph = doc.internal.pageSize.getHeight();
      doc.text(`${clinicDisplayName} — Confidential Clinical Document`, margin, ph - 8);
      doc.text(`Generated: ${format(new Date(), "MMMM d, yyyy")}`, pageW - margin, ph - 8, { align: "right" });

      const safeName = (learnerName ?? "learner").replace(/\s+/g, "_");
      const safeDate = detail.assessmentDate.replace(/-/g, "");
      doc.save(`vbmapp_${safeName}_${safeDate}.pdf`);
    } catch (e) {
      console.error("Single PDF export failed", e);
    } finally {
      setExportingId(null);
    }
  };

  const exportPDF = async () => {
    if (assessments.length === 0) return;
    setExporting(true);
    try {
      // Fetch all assessment details and clinic settings in parallel
      const [details, clinic] = await Promise.all([
        Promise.all(
          [...assessments]
            .sort((a, b) => a.assessmentDate.localeCompare(b.assessmentDate))
            .map((a) => api.vbmapp.get(learnerId, a.id).then((d) => d.assessment))
        ),
        api.settings.getClinic().catch(() => ({ clinicName: null, logoData: null } as ClinicSettings)),
      ]);

      const latestDetail = details[details.length - 1];

      // Compute improvement summary (first vs. most recent)
      const summary =
        details.length >= 2
          ? VBMAPP_DOMAINS.map((d) => {
              const fs = details[0].scores?.find((sc) => sc.domain === d.id);
              const ls = latestDetail.scores?.find((sc) => sc.domain === d.id);
              const firstTotal = (fs?.level1 ?? 0) + (fs?.level2 ?? 0) + (fs?.level3 ?? 0);
              const lastTotal = (ls?.level1 ?? 0) + (ls?.level2 ?? 0) + (ls?.level3 ?? 0);
              return { id: d.id, label: d.label, firstTotal, lastTotal, delta: lastTotal - firstTotal };
            }).sort((a, b) => b.delta - a.delta)
          : [];

      const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      const pageW = doc.internal.pageSize.getWidth();
      const margin = 16;
      let y = margin;

      // ── Header ──
      const headerH = 30;
      doc.setFillColor(37, 99, 235);
      doc.rect(0, 0, pageW, headerH, "F");
      doc.setTextColor(255, 255, 255);

      // Logo (if set) — place on the right side of the header
      let textAreaRight = pageW - margin;
      if (clinic.logoData) {
        try {
          const logoW = 20;
          const logoH = 20;
          const logoX = pageW - margin - logoW;
          const logoY = (headerH - logoH) / 2;
          // Determine format from data URI or default to JPEG
          const fmt = clinic.logoData.startsWith("data:image/png") ? "PNG"
                    : clinic.logoData.startsWith("data:image/webp") ? "WEBP"
                    : "JPEG";
          doc.addImage(clinic.logoData, fmt, logoX, logoY, logoW, logoH, undefined, "FAST");
          textAreaRight = logoX - 4;
        } catch {
          // Logo failed to render — fall through without it
        }
      }

      const clinicDisplayName = clinic.clinicName?.trim() || "Portia ABA Software";
      doc.setFont("helvetica", "bold");
      doc.setFontSize(15);
      doc.text("VB-MAPP Progress Report", margin, 11);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      doc.text(clinicDisplayName, margin, 19);
      doc.text(learnerName ?? "Learner", margin, 26);
      doc.text(`Generated: ${format(new Date(), "MMMM d, yyyy")}`, textAreaRight, 26, { align: "right" });
      y = headerH + 8;

      // ── Assessment History ──
      doc.setTextColor(30, 30, 30);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(12);
      doc.text("Assessment History", margin, y);
      y += 2;

      autoTable(doc, {
        startY: y,
        margin: { left: margin, right: margin },
        head: [["Date", "Total Score", "Notes"]],
        body: [...details]
          .sort((a, b) => b.assessmentDate.localeCompare(a.assessmentDate))
          .map((a) => [
            format(new Date(a.assessmentDate + "T00:00:00"), "MMM d, yyyy"),
            `${totalScore(a)} / 240`,
            a.notes ?? "—",
          ]),
        headStyles: { fillColor: [37, 99, 235], textColor: 255, fontStyle: "bold", fontSize: 9 },
        bodyStyles: { fontSize: 9 },
        alternateRowStyles: { fillColor: [245, 247, 255] },
        columnStyles: { 0: { cellWidth: 35 }, 1: { cellWidth: 30, halign: "center" } },
      });
      y = (doc as any).lastAutoTable.finalY + 10;

      // ── Domain Score Bar Chart (most recent assessment) ──
      {
        // Reserve ~82mm for the chart block; start a new page if needed
        if (y + 82 > doc.internal.pageSize.getHeight() - 20) {
          doc.addPage();
          y = margin;
        }

        doc.setFont("helvetica", "bold");
        doc.setFontSize(12);
        doc.setTextColor(30, 30, 30);
        doc.text(
          `Domain Score Chart — ${format(new Date(latestDetail.assessmentDate + "T00:00:00"), "MMMM d, yyyy")}`,
          margin, y
        );
        y += 6;

        // Chart geometry
        const yAxisW = 8;                       // mm reserved for Y-axis tick labels
        const plotX = margin + yAxisW;          // left edge of bars
        const plotW = pageW - margin - plotX;   // width of bar area
        const plotH = 48;                       // height of bar area
        const maxVal = 5;

        // Short x-axis labels for each domain (≤8 chars)
        const domainShortLabels: Record<string, string> = {
          mand: "Mand",
          tact: "Tact",
          echoics: "Echoics",
          listener: "Listener",
          vp_mts: "VP/MTS",
          independent_play: "Ind.Play",
          social: "Social",
          motor_imitation: "Motor Im",
          vocal_imitation: "Vocal Im",
          linguistics: "Linguist",
          group: "Group",
          sequencing: "Sequence",
          math: "Math",
          reading: "Reading",
          writing: "Writing",
          lrffc: "LRFFC",
        };

        // Y-axis gridlines and tick labels
        doc.setFont("helvetica", "normal");
        for (let v = 0; v <= maxVal; v++) {
          const gy = y + plotH - (v / maxVal) * plotH;
          doc.setDrawColor(220, 220, 220);
          doc.setLineWidth(0.2);
          doc.line(plotX, gy, plotX + plotW, gy);
          doc.setFontSize(6.5);
          doc.setTextColor(150, 150, 150);
          doc.text(String(v), plotX - 2, gy + 0.8, { align: "right" });
        }

        // Check whether every domain score is zero
        const allScoresZero = VBMAPP_DOMAINS.every((d) => {
          const s = latestDetail.scores?.find((sc) => sc.domain === d.id);
          return (s?.level1 ?? 0) === 0 && (s?.level2 ?? 0) === 0 && (s?.level3 ?? 0) === 0;
        });

        if (allScoresZero) {
          // Show an empty-state note centred in the chart area instead of an empty grid
          doc.setFont("helvetica", "italic");
          doc.setFontSize(9);
          doc.setTextColor(150, 150, 150);
          doc.text(
            "No scores recorded for this assessment",
            plotX + plotW / 2,
            y + plotH / 2 + 3,
            { align: "center" }
          );

          // Draw a light border so the reader knows a chart area was intended
          doc.setDrawColor(220, 220, 220);
          doc.setLineWidth(0.3);
          doc.rect(plotX, y, plotW, plotH);

          y = y + plotH + 8;
        } else {
          // Bars
          const numDomains = VBMAPP_DOMAINS.length; // 16
          const groupW = plotW / numDomains;
          const barW = groupW * 0.20;
          const barGap = groupW * 0.03;
          const groupPad = (groupW - 3 * barW - 2 * barGap) / 2;
          const levelColors: [number, number, number][] = [
            [59, 130, 246],   // L1 blue
            [139, 92, 246],   // L2 purple
            [16, 185, 129],   // L3 green
          ];

          VBMAPP_DOMAINS.forEach((d, gi) => {
            const s = latestDetail.scores?.find((sc) => sc.domain === d.id);
            const vals = [s?.level1 ?? 0, s?.level2 ?? 0, s?.level3 ?? 0];
            const groupX = plotX + gi * groupW + groupPad;

            vals.forEach((val, li) => {
              const [r, g, b] = levelColors[li];
              const bh = (val / maxVal) * plotH;
              const bx = groupX + li * (barW + barGap);
              const by = y + plotH - bh;
              doc.setFillColor(r, g, b);
              if (bh > 0) doc.rect(bx, by, barW, bh, "F");
            });

            // Domain label centred under the group
            const labelX = plotX + gi * groupW + groupW / 2;
            const shortLabel = domainShortLabels[d.id] ?? d.label.slice(0, 8);
            doc.setFontSize(5.5);
            doc.setTextColor(80, 80, 80);
            doc.text(shortLabel, labelX, y + plotH + 4, { align: "center" });
          });

          // X-axis baseline
          doc.setDrawColor(180, 180, 180);
          doc.setLineWidth(0.3);
          doc.line(plotX, y + plotH, plotX + plotW, y + plotH);

          // Legend
          const legendY = y + plotH + 11;
          const levelNames = ["Level 1", "Level 2", "Level 3"];
          levelColors.forEach(([r, g, b], i) => {
            const lx = plotX + i * 40;
            doc.setFillColor(r, g, b);
            doc.rect(lx, legendY - 2.5, 5, 2.5, "F");
            doc.setFontSize(7.5);
            doc.setTextColor(60, 60, 60);
            doc.text(levelNames[i], lx + 6.5, legendY);
          });

          y = legendY + 8;
        }
      }

      // ── Domain Scores (most recent assessment) ──
      doc.setFont("helvetica", "bold");
      doc.setFontSize(12);
      doc.setTextColor(30, 30, 30);
      doc.text(
        `Domain Scores — ${format(new Date(latestDetail.assessmentDate + "T00:00:00"), "MMMM d, yyyy")}`,
        margin, y
      );
      y += 2;

      autoTable(doc, {
        startY: y,
        margin: { left: margin, right: margin },
        head: [["Domain", "Level 1", "Level 2", "Level 3", "Total"]],
        body: VBMAPP_DOMAINS.map((d) => {
          const s = latestDetail.scores?.find((sc) => sc.domain === d.id);
          const l1 = s?.level1 ?? 0;
          const l2 = s?.level2 ?? 0;
          const l3 = s?.level3 ?? 0;
          return [d.label, l1, l2, l3, l1 + l2 + l3];
        }),
        foot: [["Total", "", "", "", totalScore(latestDetail)]],
        headStyles: { fillColor: [37, 99, 235], textColor: 255, fontStyle: "bold", fontSize: 9 },
        footStyles: { fillColor: [230, 236, 255], textColor: [30, 30, 30] as any, fontStyle: "bold", fontSize: 9 },
        bodyStyles: { fontSize: 9 },
        alternateRowStyles: { fillColor: [245, 247, 255] },
        columnStyles: {
          0: { cellWidth: 55 },
          1: { cellWidth: 22, halign: "center" },
          2: { cellWidth: 22, halign: "center" },
          3: { cellWidth: 22, halign: "center" },
          4: { cellWidth: 22, halign: "center", fontStyle: "bold" },
        },
      });
      y = (doc as any).lastAutoTable.finalY + 10;

      // ── Domain Improvement Summary (only when 2+ assessments) ──
      if (summary.length > 0) {
        const first = details[0];
        const last = latestDetail;

        if (y > 220) { doc.addPage(); y = margin; }

        doc.setFont("helvetica", "bold");
        doc.setFontSize(12);
        doc.setTextColor(30, 30, 30);
        doc.text("Domain Improvement Summary", margin, y);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(9);
        doc.setTextColor(100, 100, 100);
        doc.text(
          `${format(new Date(first.assessmentDate + "T00:00:00"), "MMM d, yyyy")} → ${format(new Date(last.assessmentDate + "T00:00:00"), "MMM d, yyyy")}`,
          margin, y + 5
        );
        y += 8;

        autoTable(doc, {
          startY: y,
          margin: { left: margin, right: margin },
          head: [["Domain", "First", "Latest", "Change"]],
          body: summary.map((row) => [
            row.label,
            row.firstTotal,
            row.lastTotal,
            row.delta > 0 ? `+${row.delta}` : String(row.delta),
          ]),
          headStyles: { fillColor: [37, 99, 235], textColor: 255, fontStyle: "bold", fontSize: 9 },
          bodyStyles: { fontSize: 9 },
          alternateRowStyles: { fillColor: [245, 247, 255] },
          columnStyles: {
            0: { cellWidth: 60 },
            1: { cellWidth: 25, halign: "center" },
            2: { cellWidth: 25, halign: "center" },
            3: { cellWidth: 30, halign: "center" },
          },
          didParseCell: (data) => {
            if (data.column.index === 3 && data.section === "body") {
              const val = Number(data.cell.raw);
              if (val > 0) data.cell.styles.textColor = [5, 150, 105] as any;
              else if (val < 0) data.cell.styles.textColor = [220, 38, 38] as any;
              else data.cell.styles.textColor = [100, 100, 100] as any;
            }
          },
        });
      }

      // ── Trend Chart Page (only when 2+ assessments) ──
      if (details.length >= 2) {
        doc.addPage();
        y = margin;

        // Sort summary by absolute delta so we pick the most-changed domains
        const sortedByAbsDelta = [...summary].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
        const topDomains = sortedByAbsDelta.slice(0, 6);
        const highlightedIds = new Set(topDomains.map((d) => d.id));

        const highlightColors: [number, number, number][] = [
          [59,  130, 246],   // blue
          [16,  185, 129],   // green
          [239,  68,  68],   // red
          [245, 158,  11],   // amber
          [139,  92, 246],   // purple
          [ 20, 184, 166],   // teal
        ];

        // ── Section 1: Total Score Trend ──
        doc.setFont("helvetica", "bold");
        doc.setFontSize(12);
        doc.setTextColor(30, 30, 30);
        doc.text("Overall Progress — Total Score Over Time", margin, y);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(9);
        doc.setTextColor(100, 100, 100);
        doc.text(
          `${format(new Date(details[0].assessmentDate + "T00:00:00"), "MMM d, yyyy")} → ${format(new Date(latestDetail.assessmentDate + "T00:00:00"), "MMM d, yyyy")}  ·  ${details.length} assessments`,
          margin, y + 5
        );
        y += 11;

        {
          const chartH = 50;
          const yAxisW = 14;
          const plotX = margin + yAxisW;
          const plotW = pageW - margin - plotX - 8;
          const plotH = chartH;
          const numDates = details.length;
          const maxTotal = 240; // 16 domains × 3 levels × 5 pts

          // Gridlines + Y labels (0, 60, 120, 180, 240)
          for (let v = 0; v <= maxTotal; v += 60) {
            const gy = y + plotH - (v / maxTotal) * plotH;
            doc.setDrawColor(230, 230, 230);
            doc.setLineWidth(0.2);
            doc.line(plotX, gy, plotX + plotW, gy);
            doc.setFontSize(6.5);
            doc.setTextColor(150, 150, 150);
            doc.setFont("helvetica", "normal");
            doc.text(String(v), plotX - 2, gy + 0.8, { align: "right" });
          }

          // X-axis ticks + labels
          details.forEach((a, i) => {
            const px = plotX + (numDates > 1 ? (i / (numDates - 1)) * plotW : plotW / 2);
            doc.setDrawColor(200, 200, 200);
            doc.setLineWidth(0.2);
            doc.line(px, y + plotH, px, y + plotH + 2);
            const lbl = format(new Date(a.assessmentDate + "T00:00:00"), numDates > 7 ? "MM/yy" : "MM/dd/yy");
            doc.setFontSize(5.5);
            doc.setTextColor(100, 100, 100);
            doc.text(lbl, px, y + plotH + 6, { align: "center" });
          });

          // Axes
          doc.setDrawColor(160, 160, 160);
          doc.setLineWidth(0.4);
          doc.line(plotX, y, plotX, y + plotH);
          doc.line(plotX, y + plotH, plotX + plotW, y + plotH);

          // Area fill (light blue)
          const areaPoints = details.map((a, i) => ({
            px: plotX + (numDates > 1 ? (i / (numDates - 1)) * plotW : plotW / 2),
            py: y + plotH - (totalScore(a) / maxTotal) * plotH,
          }));
          doc.setFillColor(219, 234, 254);
          for (let i = 0; i < areaPoints.length - 1; i++) {
            const p1 = areaPoints[i];
            const p2 = areaPoints[i + 1];
            doc.triangle(p1.px, p1.py, p2.px, p2.py, p1.px, y + plotH, "F");
            doc.triangle(p2.px, p2.py, p2.px, y + plotH, p1.px, y + plotH, "F");
          }

          // Line
          doc.setDrawColor(37, 99, 235);
          doc.setLineWidth(0.8);
          for (let i = 1; i < areaPoints.length; i++) {
            doc.line(areaPoints[i - 1].px, areaPoints[i - 1].py, areaPoints[i].px, areaPoints[i].py);
          }

          // Dots + score labels
          areaPoints.forEach(({ px, py }, i) => {
            doc.setFillColor(37, 99, 235);
            doc.circle(px, py, 1.2, "F");
            doc.setFontSize(6);
            doc.setTextColor(37, 99, 235);
            doc.setFont("helvetica", "bold");
            doc.text(String(totalScore(details[i])), px, py - 2.5, { align: "center" });
          });

          y += plotH + 14;
        }

        // ── Section 2: Per-Domain Trend (top 6 by change) ──
        doc.setFont("helvetica", "bold");
        doc.setFontSize(12);
        doc.setTextColor(30, 30, 30);
        doc.text("Domain Trends — Most-Changed Domains", margin, y);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8);
        doc.setTextColor(100, 100, 100);
        doc.text("Showing 6 domains with the greatest change; grey lines = remaining domains.", margin, y + 5);
        y += 11;

        {
          const chartH = 60;
          const yAxisW = 10;
          const plotX = margin + yAxisW;
          const plotW = pageW - margin - plotX - 8;
          const plotH = chartH;
          const numDates = details.length;
          const maxDomainScore = 15; // 5 pts × 3 levels

          // Gridlines + Y labels (0, 5, 10, 15)
          for (let v = 0; v <= maxDomainScore; v += 5) {
            const gy = y + plotH - (v / maxDomainScore) * plotH;
            doc.setDrawColor(230, 230, 230);
            doc.setLineWidth(0.2);
            doc.line(plotX, gy, plotX + plotW, gy);
            doc.setFontSize(6.5);
            doc.setTextColor(150, 150, 150);
            doc.setFont("helvetica", "normal");
            doc.text(String(v), plotX - 2, gy + 0.8, { align: "right" });
          }

          // X-axis ticks + labels
          details.forEach((a, i) => {
            const px = plotX + (numDates > 1 ? (i / (numDates - 1)) * plotW : plotW / 2);
            doc.setDrawColor(200, 200, 200);
            doc.setLineWidth(0.2);
            doc.line(px, y + plotH, px, y + plotH + 2);
            const lbl = format(new Date(a.assessmentDate + "T00:00:00"), numDates > 7 ? "MM/yy" : "MM/dd/yy");
            doc.setFontSize(5.5);
            doc.setTextColor(100, 100, 100);
            doc.text(lbl, px, y + plotH + 6, { align: "center" });
          });

          // Axes
          doc.setDrawColor(160, 160, 160);
          doc.setLineWidth(0.4);
          doc.line(plotX, y, plotX, y + plotH);
          doc.line(plotX, y + plotH, plotX + plotW, y + plotH);

          // Grey background domain lines (non-highlighted)
          VBMAPP_DOMAINS.forEach((domain) => {
            if (highlightedIds.has(domain.id)) return;
            doc.setDrawColor(210, 210, 210);
            doc.setLineWidth(0.25);
            const pts = details.map((a, i) => {
              const s = a.scores?.find((sc) => sc.domain === domain.id);
              const total = (s?.level1 ?? 0) + (s?.level2 ?? 0) + (s?.level3 ?? 0);
              return {
                px: plotX + (numDates > 1 ? (i / (numDates - 1)) * plotW : plotW / 2),
                py: y + plotH - (total / maxDomainScore) * plotH,
              };
            });
            for (let i = 1; i < pts.length; i++) {
              doc.line(pts[i - 1].px, pts[i - 1].py, pts[i].px, pts[i].py);
            }
          });

          // Highlighted domain lines
          topDomains.forEach((row, ci) => {
            const [r, g, b] = highlightColors[ci];
            doc.setDrawColor(r, g, b);
            doc.setLineWidth(0.75);
            const pts = details.map((a, i) => {
              const s = a.scores?.find((sc) => sc.domain === row.id);
              const total = (s?.level1 ?? 0) + (s?.level2 ?? 0) + (s?.level3 ?? 0);
              return {
                px: plotX + (numDates > 1 ? (i / (numDates - 1)) * plotW : plotW / 2),
                py: y + plotH - (total / maxDomainScore) * plotH,
                total,
              };
            });
            for (let i = 1; i < pts.length; i++) {
              doc.line(pts[i - 1].px, pts[i - 1].py, pts[i].px, pts[i].py);
            }
            // Dots
            doc.setFillColor(r, g, b);
            pts.forEach(({ px, py }) => doc.circle(px, py, 0.9, "F"));
          });

          y += plotH + 14;
        }

        // ── Legend ──
        doc.setFont("helvetica", "bold");
        doc.setFontSize(8);
        doc.setTextColor(30, 30, 30);
        doc.text("Legend (sorted by greatest change):", margin, y);
        y += 5;

        let legendX = margin;
        topDomains.forEach((row, ci) => {
          const [r, g, b] = highlightColors[ci];
          doc.setFillColor(r, g, b);
          doc.rect(legendX, y - 2.5, 5, 2.5, "F");
          doc.setFont("helvetica", "normal");
          doc.setFontSize(7);
          doc.setTextColor(60, 60, 60);
          const deltaStr = row.delta > 0 ? `+${row.delta}` : String(row.delta);
          doc.text(`${row.label} (${deltaStr})`, legendX + 6.5, y);
          legendX += 48;
          if (legendX > pageW - margin - 48) {
            legendX = margin;
            y += 7;
          }
        });
      }

      // ── Footer ──
      const pageCount = (doc.internal as any).getNumberOfPages();
      const footerClinicName = clinic.clinicName?.trim() || "Portia ABA Software";
      for (let i = 1; i <= pageCount; i++) {
        doc.setPage(i);
        doc.setFontSize(8);
        doc.setTextColor(160, 160, 160);
        doc.setFont("helvetica", "normal");
        doc.text(`${footerClinicName} — Confidential Clinical Document`, margin, doc.internal.pageSize.getHeight() - 8);
        doc.text(`Page ${i} of ${pageCount}`, pageW - margin, doc.internal.pageSize.getHeight() - 8, { align: "right" });
      }

      const safeName = (learnerName ?? "learner").replace(/\s+/g, "_");
      doc.save(`vbmapp_report_${safeName}_${format(new Date(), "yyyy-MM-dd")}.pdf`);
    } catch (e) {
      console.error("PDF export failed", e);
    } finally {
      setExporting(false);
    }
  };

  if (loading) {
    return <div className="space-y-3">{[1, 2].map((i) => <div key={i} className="h-20 bg-white rounded-xl border animate-pulse" />)}</div>;
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground font-medium">
          {assessments.length} {assessments.length === 1 ? "assessment" : "assessments"}
        </p>
        <div className="flex items-center gap-2">
          {assessments.length >= 2 && (
            <div className="flex items-center bg-slate-100 rounded-xl p-1 gap-1">
              <button
                onClick={() => setViewMode("single")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                  viewMode === "single"
                    ? "bg-white text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <BarChart2 className="w-3.5 h-3.5" />
                Single
              </button>
              <button
                onClick={() => setViewMode("trend")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                  viewMode === "trend"
                    ? "bg-white text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <TrendingUp className="w-3.5 h-3.5" />
                Compare
              </button>
            </div>
          )}
          {assessments.length > 0 && (
            <Button
              variant="outline"
              onClick={exportPDF}
              disabled={exporting}
              className="rounded-xl gap-2 border-border"
            >
              <FileDown className="w-4 h-4" /> {exporting ? "Generating…" : "Export PDF"}
            </Button>
          )}
          <Button onClick={() => setDialogOpen(true)} className="bg-primary hover:bg-primary/90 text-white rounded-xl gap-2">
            <Plus className="w-4 h-4" /> New Assessment
          </Button>
        </div>
      </div>

      {assessments.length === 0 ? (
        <div className="text-center py-16 bg-white rounded-2xl border border-dashed border-border">
          <BarChart2 className="w-10 h-10 text-muted-foreground/40 mx-auto mb-3" />
          <p className="font-medium text-muted-foreground">No VB-MAPP assessments yet</p>
          <p className="text-sm text-muted-foreground/70 mt-1">Record the first assessment to start tracking progress.</p>
          <Button onClick={() => setDialogOpen(true)} className="mt-5 bg-primary text-white rounded-xl gap-2">
            <Plus className="w-4 h-4" /> New Assessment
          </Button>
        </div>
      ) : viewMode === "single" ? (
        /* ── Single-assessment view ── */
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Assessment list */}
          <div className="space-y-2">
            {[...assessments].reverse().map((a) => (
              <div
                key={a.id}
                className={`bg-white rounded-xl border p-4 cursor-pointer transition-all group
                  ${selectedId === a.id ? "border-primary ring-1 ring-primary/20" : "border-border hover:border-primary/30"}`}
                onClick={() => setSelectedId(a.id)}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-sm text-foreground">
                      {format(new Date(a.assessmentDate + "T00:00:00"), "MMM d, yyyy")}
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Total: <span className="font-medium text-foreground">{totalScore(a)}</span>
                      <span className="text-muted-foreground">/240</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      variant="ghost" size="sm"
                      className="h-7 px-2 opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-primary"
                      title="Export this assessment as PDF"
                      onClick={(e) => { e.stopPropagation(); exportSinglePDF(a.id); }}
                      disabled={exportingId === a.id}
                    >
                      <FileDown className="w-3.5 h-3.5" />
                    </Button>
                    <Button
                      variant="ghost" size="sm"
                      className="h-7 px-2 opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive"
                      onClick={(e) => { e.stopPropagation(); setDeleteId(a.id); }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
                {a.notes && <p className="text-xs text-muted-foreground mt-1 line-clamp-1">{a.notes}</p>}
              </div>
            ))}
          </div>

          {/* Bar Chart / detail */}
          <div className="lg:col-span-2 bg-white rounded-2xl border border-border p-5">
            {loadingDetail ? (
              <div className="h-64 animate-pulse bg-slate-100 rounded-xl" />
            ) : selectedAssessment ? (
              <div>
                <div className="mb-4">
                  <p className="font-semibold text-foreground">
                    {format(new Date(selectedAssessment.assessmentDate + "T00:00:00"), "MMMM d, yyyy")}
                  </p>
                  {selectedAssessment.notes && (
                    <p className="text-sm text-muted-foreground mt-1">{selectedAssessment.notes}</p>
                  )}
                </div>
                <ResponsiveContainer width="100%" height={300}>
                  <BarChart data={barChartData} margin={{ top: 4, right: 8, left: -16, bottom: 60 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                    <XAxis dataKey="domain" tick={{ fontSize: 10 }} angle={-45} textAnchor="end" interval={0} />
                    <YAxis domain={[0, 5]} tick={{ fontSize: 11 }} ticks={[0, 1, 2, 3, 4, 5]} />
                    <Tooltip
                      formatter={(val, name) => [val, name]}
                      labelFormatter={(_, payload) => payload?.[0]?.payload?.fullLabel ?? ""}
                    />
                    <Legend verticalAlign="top" height={28} />
                    <Bar dataKey="L1" name="Level 1" fill={LEVEL_COLORS.L1} radius={[3, 3, 0, 0]} />
                    <Bar dataKey="L2" name="Level 2" fill={LEVEL_COLORS.L2} radius={[3, 3, 0, 0]} />
                    <Bar dataKey="L3" name="Level 3" fill={LEVEL_COLORS.L3} radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
                {/* Domain score table */}
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border text-xs text-muted-foreground font-semibold uppercase tracking-wide">
                        <th className="text-left py-2 pr-4">Domain</th>
                        <th className="text-center w-16">Lvl 1</th>
                        <th className="text-center w-16">Lvl 2</th>
                        <th className="text-center w-16">Lvl 3</th>
                        <th className="text-center w-16">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {VBMAPP_DOMAINS.map((d) => {
                        const s = selectedAssessment.scores?.find((sc) => sc.domain === d.id);
                        const l1 = s?.level1 ?? 0; const l2 = s?.level2 ?? 0; const l3 = s?.level3 ?? 0;
                        return (
                          <tr key={d.id} className="border-b border-border/50 hover:bg-slate-50">
                            <td className="py-2 pr-4 font-medium text-foreground">{d.label}</td>
                            <td className="text-center"><span className="inline-block w-8 h-6 rounded bg-blue-100 text-blue-800 text-xs font-bold leading-6">{l1}</span></td>
                            <td className="text-center"><span className="inline-block w-8 h-6 rounded bg-purple-100 text-purple-800 text-xs font-bold leading-6">{l2}</span></td>
                            <td className="text-center"><span className="inline-block w-8 h-6 rounded bg-emerald-100 text-emerald-800 text-xs font-bold leading-6">{l3}</span></td>
                            <td className="text-center font-semibold text-foreground">{l1 + l2 + l3}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-border font-bold text-foreground">
                        <td className="py-2">Total</td>
                        <td colSpan={3} />
                        <td className="text-center text-primary">{totalScore(selectedAssessment)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            ) : (
              <div className="h-64 flex items-center justify-center text-muted-foreground text-sm">
                Select an assessment to view the score chart
              </div>
            )}
          </div>
        </div>
      ) : (
        /* ── Trend / Compare view ── */
        <div className="space-y-5">
          {/* Domain selector */}
          <div className="bg-white rounded-2xl border border-border p-5">
            <div className="flex items-center justify-between mb-5">
              <div>
                <p className="font-semibold text-foreground">Score Trend by Domain</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Score progression across {assessments.length} assessments
                </p>
              </div>
              <select
                value={trendDomain}
                onChange={(e) => setTrendDomain(e.target.value)}
                className="text-sm border border-border rounded-xl px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
              >
                {VBMAPP_DOMAINS.map((d) => (
                  <option key={d.id} value={d.id}>{d.label}</option>
                ))}
              </select>
            </div>

            {loadingAllDetails ? (
              <div className="h-64 animate-pulse bg-slate-100 rounded-xl" />
            ) : lineChartData.length === 0 ? (
              <div className="h-64 flex items-center justify-center text-muted-foreground text-sm">
                No data available
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={300}>
                <LineChart data={lineChartData} margin={{ top: 4, right: 16, left: -16, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                  <XAxis
                    dataKey="shortDate"
                    tick={{ fontSize: 11 }}
                    tickLine={false}
                  />
                  <YAxis domain={[0, 5]} tick={{ fontSize: 11 }} ticks={[0, 1, 2, 3, 4, 5]} />
                  <Tooltip
                    labelFormatter={(_, payload) => payload?.[0]?.payload?.date ?? ""}
                    formatter={(val, name) => [val, name]}
                    contentStyle={{ borderRadius: "12px", border: "1px solid #e5e7eb", fontSize: 12 }}
                  />
                  <Legend verticalAlign="top" height={32} />
                  <Line
                    dataKey="L1" name="Level 1"
                    stroke={LEVEL_COLORS.L1} strokeWidth={2.5}
                    dot={{ r: 4, fill: LEVEL_COLORS.L1, strokeWidth: 0 }}
                    activeDot={{ r: 6 }}
                    type="monotone"
                  />
                  <Line
                    dataKey="L2" name="Level 2"
                    stroke={LEVEL_COLORS.L2} strokeWidth={2.5}
                    dot={{ r: 4, fill: LEVEL_COLORS.L2, strokeWidth: 0 }}
                    activeDot={{ r: 6 }}
                    type="monotone"
                  />
                  <Line
                    dataKey="L3" name="Level 3"
                    stroke={LEVEL_COLORS.L3} strokeWidth={2.5}
                    dot={{ r: 4, fill: LEVEL_COLORS.L3, strokeWidth: 0 }}
                    activeDot={{ r: 6 }}
                    type="monotone"
                  />
                </LineChart>
              </ResponsiveContainer>
            )}
            <p className="text-xs text-muted-foreground text-center mt-2">
              Domain: <span className="font-medium text-foreground">{selectedDomainLabel}</span> — scores per level (0–5)
            </p>
          </div>

          {/* Domain improvement summary */}
          {improvementSummary.length > 0 && (
            <div className="bg-white rounded-2xl border border-border p-5">
              <p className="font-semibold text-foreground mb-1">Domain Improvement Summary</p>
              <p className="text-xs text-muted-foreground mb-4">
                First assessment ({format(new Date(allDetails[0].assessmentDate + "T00:00:00"), "MMM d, yyyy")})
                {" "}→ Most recent ({format(new Date(allDetails[allDetails.length - 1].assessmentDate + "T00:00:00"), "MMM d, yyyy")})
              </p>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-xs text-muted-foreground font-semibold uppercase tracking-wide">
                      <th className="text-left py-2 pr-4">Domain</th>
                      <th className="text-center w-20">First</th>
                      <th className="text-center w-20">Latest</th>
                      <th className="text-center w-24">Change</th>
                    </tr>
                  </thead>
                  <tbody>
                    {improvementSummary.map((row) => (
                      <tr
                        key={row.id}
                        className={`border-b border-border/50 cursor-pointer hover:bg-slate-50 ${row.id === trendDomain ? "bg-primary/5" : ""}`}
                        onClick={() => setTrendDomain(row.id)}
                      >
                        <td className="py-2 pr-4 font-medium text-foreground">{row.label}</td>
                        <td className="text-center text-muted-foreground">{row.firstTotal}</td>
                        <td className="text-center font-medium text-foreground">{row.lastTotal}</td>
                        <td className="text-center">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold ${
                            row.delta > 0
                              ? "bg-emerald-100 text-emerald-700"
                              : row.delta < 0
                              ? "bg-red-100 text-red-700"
                              : "bg-slate-100 text-slate-500"
                          }`}>
                            {row.delta > 0 ? <ArrowUpRight className="w-3 h-3" /> : row.delta < 0 ? <ArrowDownRight className="w-3 h-3" /> : <Minus className="w-3 h-3" />}
                            {row.delta > 0 ? "+" : ""}{row.delta}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-muted-foreground mt-3">Click a row to view that domain's trend above.</p>
            </div>
          )}

          {/* Assessment timeline */}
          <div className="bg-white rounded-2xl border border-border p-5">
            <p className="font-semibold text-foreground mb-3">Assessment Timeline</p>
            <div className="flex flex-wrap gap-2">
              {[...assessments].map((a) => (
                <div key={a.id} className="group relative flex items-center gap-2 bg-slate-50 border border-border rounded-xl px-3 py-2">
                  <div className="w-2 h-2 rounded-full bg-primary/60" />
                  <span className="text-xs font-medium text-foreground">
                    {format(new Date(a.assessmentDate + "T00:00:00"), "MMM d, yyyy")}
                  </span>
                  <span className="text-xs text-muted-foreground">({totalScore(a)}/240)</span>
                  <Button
                    variant="ghost" size="sm"
                    className="h-5 w-5 p-0 opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive"
                    onClick={() => setDeleteId(a.id)}
                  >
                    <Trash2 className="w-3 h-3" />
                  </Button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* New Assessment Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl">
          <DialogHeader>
            <DialogTitle>New VB-MAPP Assessment</DialogTitle>
          </DialogHeader>
          <div className="space-y-5 py-2">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label>Assessment Date *</Label>
                <Input type="date" value={form.assessmentDate}
                  onChange={(e) => setForm((f) => ({ ...f, assessmentDate: e.target.value }))}
                  className="rounded-xl" />
              </div>
              <div className="space-y-1.5">
                <Label>Notes</Label>
                <Input value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                  placeholder="Brief notes…" className="rounded-xl" />
              </div>
            </div>

            <div>
              <p className="text-sm font-semibold text-foreground mb-3">Domain Scores (0–5 per level)</p>
              <div className="rounded-xl border border-border overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50">
                    <tr className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                      <th className="text-left px-4 py-2.5">Domain</th>
                      <th className="text-center px-2 py-2.5 w-20">Level 1</th>
                      <th className="text-center px-2 py-2.5 w-20">Level 2</th>
                      <th className="text-center px-2 py-2.5 w-20">Level 3</th>
                    </tr>
                  </thead>
                  <tbody>
                    {VBMAPP_DOMAINS.map((d, i) => (
                      <tr key={d.id} className={i % 2 === 0 ? "bg-white" : "bg-slate-50/50"}>
                        <td className="px-4 py-2 font-medium text-foreground">{d.label}</td>
                        <td className="px-2 py-2 text-center">
                          <ScoreInput value={scores[d.id]?.level1 ?? 0} onChange={(v) => updateScore(d.id, "level1", v)} />
                        </td>
                        <td className="px-2 py-2 text-center">
                          <ScoreInput value={scores[d.id]?.level2 ?? 0} onChange={(v) => updateScore(d.id, "level2", v)} />
                        </td>
                        <td className="px-2 py-2 text-center">
                          <ScoreInput value={scores[d.id]?.level3 ?? 0} onChange={(v) => updateScore(d.id, "level3", v)} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)} className="rounded-xl">Cancel</Button>
            <Button onClick={handleCreate} disabled={saving || !form.assessmentDate}
              className="bg-primary text-white rounded-xl">
              {saving ? "Saving…" : "Save Assessment"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleteId !== null} onOpenChange={(o) => !o && setDeleteId(null)}>
        <AlertDialogContent className="rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this assessment?</AlertDialogTitle>
            <AlertDialogDescription>All scores for this assessment will be permanently deleted.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-xl">Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-destructive text-white rounded-xl">Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
