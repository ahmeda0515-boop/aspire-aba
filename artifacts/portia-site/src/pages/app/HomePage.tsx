import React, { useState, useEffect, useCallback } from "react";
import { Link, useLocation } from "wouter";
import { AppLayout } from "@/components/app/AppLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useAuth } from "@/lib/useAuth";
import { useToast } from "@/hooks/use-toast";
import {
  GraduationCap, Users, ShieldCheck, Plus, ChevronRight, Loader2,
  Smartphone, QrCode, AlertTriangle, Clock, Copy, Check, Link as LinkIcon,
  TrendingUp, BookOpen, Award, Target, Zap, Search, X,
} from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DashboardAuthorizationUtilization } from "@/components/app/DashboardAuthorizationUtilization";
import { DashboardLearnerCompliance } from "@/components/app/DashboardLearnerCompliance";

import {
  LineChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis,
  CartesianGrid, ReferenceLine,
} from "recharts";
import { format, parseISO, formatDistanceToNow } from "date-fns";
import { canManageClinicalWorkflows } from "@/lib/tenantAccess";

// ── Tiny sparkline used on learner cards ─────────────────────────────────────
import { api, type Learner, type TeamMember, type DashboardData, type LearnerDashboardItem, type AllProgramItem, type EidbiTherapistSummary, type TreatmentPlanReminder } from "@/lib/api";
function VbmappSparkline({ trend }: { trend: { date: string; total: number }[] }) {
  if (trend.length < 2) {
    return (
      <div className="flex items-center gap-1 text-xs text-muted-foreground/60">
        <TrendingUp className="w-3 h-3" />
        <span>{trend.length === 1 ? `Score: ${trend[0].total}` : "No data"}</span>
      </div>
    );
  }
  return (
    <ResponsiveContainer width="100%" height={36}>
      <LineChart data={trend} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
        <Line
          type="monotone"
          dataKey="total"
          stroke="#6366f1"
          strokeWidth={1.5}
          dot={false}
          isAnimationActive={false}
        />
        <Tooltip
          contentStyle={{ fontSize: 11, padding: "2px 8px", borderRadius: 6 }}
          formatter={(v: number) => [v, "VB-MAPP"]}
          labelFormatter={(l: string) => {
            try { return format(parseISO(l), "MMM d, yyyy"); } catch { return l; }
          }}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

// ── Note-freshness badge ──────────────────────────────────────────────────────
function NoteBadge({ days }: { days: number | null }) {
  if (days === null)
    return <span className="text-[10px] font-semibold uppercase tracking-wide bg-red-50 text-red-600 border border-red-200 rounded-full px-2 py-0.5">Never logged</span>;
  if (days <= 3)
    return <span className="text-[10px] font-semibold uppercase tracking-wide bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-full px-2 py-0.5">{days}d ago</span>;
  if (days <= 7)
    return <span className="text-[10px] font-semibold uppercase tracking-wide bg-amber-50 text-amber-700 border border-amber-200 rounded-full px-2 py-0.5">{days}d ago</span>;
  return <span className="text-[10px] font-semibold uppercase tracking-wide bg-red-50 text-red-600 border border-red-200 rounded-full px-2 py-0.5">{days}d ago</span>;
}

// ── Program progress bar ──────────────────────────────────────────────────────
function ProgramBar({ data }: { data: LearnerDashboardItem["programs"] }) {
  const { total, mastered, active, onHold } = data;
  if (total === 0) return <span className="text-xs text-muted-foreground/60">No programs</span>;
  const mastPct = Math.round((mastered / total) * 100);
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[10px] text-muted-foreground">
        <span>{mastered}/{total} mastered</span>
        <span>{mastPct}%</span>
      </div>
      <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden flex">
        <div className="bg-emerald-500 transition-all" style={{ width: `${mastPct}%` }} />
        {active > 0 && (
          <div className="bg-primary/30 transition-all" style={{ width: `${Math.round((active / total) * 100)}%` }} />
        )}
      </div>
      <div className="flex gap-2 text-[10px] text-muted-foreground">
        <span className="flex items-center gap-0.5"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block" />{mastered} mastered</span>
        <span className="flex items-center gap-0.5"><span className="w-1.5 h-1.5 rounded-full bg-primary/40 inline-block" />{active} active</span>
        {onHold > 0 && <span className="flex items-center gap-0.5"><span className="w-1.5 h-1.5 rounded-full bg-slate-300 inline-block" />{onHold} on hold</span>}
      </div>
    </div>
  );
}

// ── Learner progress card ─────────────────────────────────────────────────────
function LearnerCard({ item }: { item: LearnerDashboardItem }) {
  return (
    <Link href={`/app/learners/${item.id}`}>
      <div className="bg-white rounded-2xl border border-border p-4 hover:border-primary/30 hover:shadow-sm transition-all cursor-pointer space-y-3">
        {/* Header */}
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
            <span className="text-primary font-bold text-sm">{item.name.charAt(0).toUpperCase()}</span>
          </div>
          <div className="flex-1 min-w-0">
            <p className="font-semibold text-foreground text-sm truncate">{item.name}</p>
            {item.diagnosis && <p className="text-xs text-muted-foreground truncate">{item.diagnosis}</p>}
          </div>
          <NoteBadge days={item.daysSinceLastNote} />
        </div>

        {/* Program bar */}
        {item.programs.total > 0 && <ProgramBar data={item.programs} />}

        {/* VB-MAPP sparkline */}
        {item.vbmappTrend.length > 0 && (
          <div>
            <p className="text-[10px] text-muted-foreground uppercase tracking-wide mb-0.5 flex items-center gap-1">
              <TrendingUp className="w-2.5 h-2.5" /> VB-MAPP trend
            </p>
            <VbmappSparkline trend={item.vbmappTrend} />
          </div>
        )}
      </div>
    </Link>
  );
}

// ── Programs close to mastery section ─────────────────────────────────────────
function ProgramsCloseToMastery({
  programs,
  loading,
  members,
  onProgramMastered,
}: {
  programs: AllProgramItem[];
  loading: boolean;
  members: TeamMember[];
  onProgramMastered: () => void;
}) {
  const [learnerQ, setLearnerQ] = useState("");
  const [domainFilter, setDomainFilter] = useState("__all__");
  const [therapistFilter, setTherapistFilter] = useState("__all__");

  // Derive unique domain and therapist options from the full list
  const domains = Array.from(
    new Set(programs.map((p) => p.domain).filter(Boolean) as string[])
  ).sort();

  // Build therapist options from assigned therapists across all programs
  const therapistOptions = Array.from(
    new Set(programs.flatMap((p) => p.assignedTherapistIds))
  )
    .map((id) => {
      const m = members.find((m) => m.id === id);
      const name = m
        ? m.firstName
          ? `${m.firstName}${m.lastName ? " " + m.lastName : ""}`
          : m.email ?? id
        : id;
      return { id, name };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  // Apply filters
  const filtered = programs.filter((p) => {
    if (learnerQ && !p.learnerName.toLowerCase().includes(learnerQ.toLowerCase())) return false;
    if (domainFilter !== "__all__" && p.domain !== domainFilter) return false;
    if (therapistFilter !== "__all__" && !p.assignedTherapistIds.includes(therapistFilter)) return false;
    return true;
  });

  const closeToMastery = filtered.filter((p) => p.isCloseToMastery);
  const topPrograms = filtered.filter((p) => !p.isCloseToMastery && p.latestTrialPct !== null).slice(0, 10);
  const totalShown = closeToMastery.length + topPrograms.length;
  const isFiltered = !!learnerQ || domainFilter !== "__all__" || therapistFilter !== "__all__";

  const clearFilters = () => {
    setLearnerQ("");
    setDomainFilter("__all__");
    setTherapistFilter("__all__");
  };

  return (
    <div>
      <h3 className="text-base font-semibold mb-3 flex items-center gap-2">
        <Target className="w-4 h-4 text-muted-foreground" />
        Programs — Cross-Learner View
        {closeToMastery.length > 0 && (
          <span className="text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-2 py-0.5 ml-1 flex items-center gap-1">
            <Zap className="w-3 h-3" />
            {closeToMastery.length} close to mastery
          </span>
        )}
      </h3>

      {/* Filter controls */}
      {!loading && programs.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-3">
          {/* Learner name search */}
          <div className="relative flex-1 min-w-[160px] max-w-xs">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
            <Input
              placeholder="Filter by learner…"
              value={learnerQ}
              onChange={(e) => setLearnerQ(e.target.value)}
              className="pl-8 h-8 text-sm rounded-lg"
            />
            {learnerQ && (
              <button
                onClick={() => setLearnerQ("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Domain filter */}
          {domains.length > 0 && (
            <Select value={domainFilter} onValueChange={setDomainFilter}>
              <SelectTrigger className="h-8 text-sm rounded-lg w-auto min-w-[130px]">
                <SelectValue placeholder="All domains" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">All domains</SelectItem>
                {domains.map((d) => (
                  <SelectItem key={d} value={d}>{d}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          {/* Therapist filter */}
          {therapistOptions.length > 1 && (
            <Select value={therapistFilter} onValueChange={setTherapistFilter}>
              <SelectTrigger className="h-8 text-sm rounded-lg w-auto min-w-[150px]">
                <SelectValue placeholder="All therapists" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">All therapists</SelectItem>
                {therapistOptions.map((t) => (
                  <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          {isFiltered && (
            <button
              onClick={clearFilters}
              className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1 px-2"
            >
              <X className="w-3 h-3" /> Clear
            </button>
          )}
        </div>
      )}

      {loading ? (
        <div className="bg-white rounded-2xl border border-border divide-y divide-border overflow-hidden">
          {[1, 2, 3].map((i) => (
            <div key={i} className="flex items-center gap-4 px-5 py-3 animate-pulse">
              <div className="h-3 w-40 bg-slate-100 rounded" />
              <div className="h-3 w-24 bg-slate-100 rounded" />
              <div className="h-3 w-16 bg-slate-100 rounded ml-auto" />
            </div>
          ))}
        </div>
      ) : totalShown === 0 ? (
        <div className="text-center py-10 bg-white rounded-2xl border border-dashed border-border">
          <Target className="w-8 h-8 text-muted-foreground/30 mx-auto mb-2" />
          <p className="text-muted-foreground text-sm">
            {isFiltered ? "No programs match the current filters." : "No active programs with trial data yet."}
          </p>
          {isFiltered && (
            <button onClick={clearFilters} className="mt-2 text-xs text-primary hover:underline">
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-border overflow-hidden">
          {/* Header row */}
          <div className="grid grid-cols-[1fr_auto_auto_auto_auto] gap-4 px-5 py-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground border-b border-border bg-slate-50/50">
            <span>Program · Learner</span>
            <span className="text-right w-24">Latest %</span>
            <span className="text-right w-24">Criteria</span>
            <span className="text-right w-16">Progress</span>
            <span className="w-28" />
          </div>

          {/* Close-to-mastery rows (highlighted) */}
          {closeToMastery.map((p) => (
            <ProgramRow key={p.id} program={p} highlight onMastered={onProgramMastered} />
          ))}

          {/* Remaining top performers */}
          {topPrograms.map((p) => (
            <ProgramRow key={p.id} program={p} highlight={false} onMastered={onProgramMastered} />
          ))}

          {filtered.length > totalShown && (
            <div className="px-5 py-3 text-center text-xs text-muted-foreground border-t border-border">
              +{filtered.length - totalShown} more active programs — open each learner to see full details
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ProgramRow({
  program: p,
  highlight,
  onMastered,
}: {
  program: AllProgramItem;
  highlight: boolean;
  onMastered?: () => void;
}) {
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const [mastering, setMastering] = useState(false);

  const hasCriteria = p.masteryPct !== null && p.masterySessions !== null;
  const progressPct = hasCriteria && p.masterySessions! > 0
    ? Math.min(100, Math.round((p.sessionsMetSoFar / p.masterySessions!) * 100))
    : null;

  const handleMarkMastered = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setMastering(true);
    try {
      const today = new Date().toISOString().split("T")[0];
      await api.programs.update(p.learnerId, p.id, { status: "mastered", masteredDate: today });
      toast({
        title: "Program mastered! 🎉",
        description: `${p.name} marked as mastered for ${p.learnerName}.`,
      });
      onMastered?.();
    } catch (err) {
      toast({
        title: "Failed to update program",
        description: (err as Error).message,
        variant: "destructive",
      });
    } finally {
      setMastering(false);
    }
  };

  return (
    <div
      className={`grid grid-cols-[1fr_auto_auto_auto_auto] gap-4 items-center px-5 py-3 border-b border-border last:border-0 transition-colors ${
        highlight ? "bg-amber-50/60 hover:bg-amber-50" : "hover:bg-slate-50"
      }`}
    >
      {/* Name + learner — clicking this area navigates to the learner detail */}
      <button
        type="button"
        onClick={() => navigate(`/app/learners/${p.learnerId}`)}
        className="min-w-0 text-left cursor-pointer"
      >
        <div className="flex items-center gap-1.5 flex-wrap">
          {highlight && <Zap className="w-3 h-3 text-amber-500 shrink-0" />}
          <span className="text-sm font-semibold text-foreground truncate">{p.name}</span>
          {p.domain && (
            <span className="text-[10px] font-medium bg-slate-100 text-slate-500 rounded px-1.5 py-0.5 shrink-0">
              {p.domain}
            </span>
          )}
        </div>
        <p className="text-xs text-muted-foreground truncate">{p.learnerName}</p>
      </button>

      {/* Latest trial % */}
      <div className="text-right w-24">
        {p.latestTrialPct !== null ? (
          <span
            className={`text-sm font-bold ${
              p.latestTrialPct >= 80
                ? "text-emerald-600"
                : p.latestTrialPct >= 60
                ? "text-amber-600"
                : "text-red-500"
            }`}
          >
            {p.latestTrialPct}%
          </span>
        ) : (
          <span className="text-xs text-muted-foreground/50">—</span>
        )}
      </div>

      {/* Mastery criteria */}
      <div className="text-right w-24">
        {hasCriteria ? (
          <span className="text-xs text-muted-foreground">
            {p.masteryPct}% × {p.masterySessions}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground/40">—</span>
        )}
      </div>

      {/* Sessions progress bar + label */}
      <div className="w-16 text-right">
        {hasCriteria && progressPct !== null ? (
          <div className="space-y-0.5">
            <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  highlight ? "bg-amber-400" : "bg-emerald-500"
                }`}
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <p className="text-[10px] text-muted-foreground text-right">
              {p.sessionsMetSoFar}/{p.masterySessions}
            </p>
          </div>
        ) : (
          <span className="text-xs text-muted-foreground/40">—</span>
        )}
      </div>

      {/* Mark mastered action — shown on every active program row */}
      <div className="w-28 flex justify-end">
        {onMastered ? (
          <button
            type="button"
            onClick={handleMarkMastered}
            disabled={mastering}
            className="flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
          >
            {mastering ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Award className="w-3 h-3" />
            )}
            {mastering ? "Saving…" : "Mark mastered"}
          </button>
        ) : (
          <span />
        )}
      </div>
    </div>
  );
}

function currentMonthRange(): { start: string; end: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  return { start: `${y}-${m}-01`, end: `${y}-${m}-${last}` };
}
export default function HomePage() {
  const { user } = useAuth();
  const role = user?.role ?? "bcba";
  const isRbt = role === "rbt";
  const canManage = canManageClinicalWorkflows(role);

  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [allPrograms, setAllPrograms] = useState<AllProgramItem[]>([]);
  const [programsLoading, setProgramsLoading] = useState(false);

  // EIDBI compliance alerts (BCBAs/admins only)
  const [complianceAlerts, setComplianceAlerts] = useState<EidbiTherapistSummary[]>([]);
  const [planReminders, setPlanReminders] = useState<TreatmentPlanReminder[]>([]);
  const [dismissedAlerts, setDismissedAlerts] = useState<Set<string>>(new Set());

  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ name: "", dateOfBirth: "", diagnosis: "" });
  const [selectedTherapists, setSelectedTherapists] = useState<string[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [dobError, setDobError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([api.dashboard.get(), api.team.list()])
      .then(([d, t]) => { setDashboard(d); setMembers(t.members); })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const loadPrograms = useCallback(() => {
    if (isRbt) return;
    setProgramsLoading(true);
    api.programs.listAll()
      .then((r) => setAllPrograms(r.programs))
      .catch(() => {})
      .finally(() => setProgramsLoading(false));
  }, [isRbt]);

  const loadComplianceAlerts = useCallback(() => {
    if (!canManage) return;
    const { start, end } = currentMonthRange();
    api.eidbi.summary({ start, end })
      .then((res) => {
        // Alert on any practitioner with direct hours who is not yet compliant
        const atRisk = res.summary.filter(
          (s) => s.requiredSupHours > 0 && !s.compliant
        );
        setComplianceAlerts(atRisk);
      })
      .catch(() => {});
  }, [canManage]);

  const loadPlanReminders = useCallback(() => {
    if (!canManage) return;
    api.treatmentPlans.reminders()
      .then((res) => setPlanReminders(res.reminders))
      .catch(() => {});
  }, [canManage]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadPrograms(); }, [loadPrograms]);
  useEffect(() => { loadComplianceAlerts(); }, [loadComplianceAlerts]);
  useEffect(() => { loadPlanReminders(); }, [loadPlanReminders]);

  const copyInvite = async () => {
    const url = `${window.location.origin}/login`;
    await navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const validateDob = (dob: string): string | null => {
    if (!dob) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) return "Date must be in YYYY-MM-DD format.";
    const [year, month, day] = dob.split("-").map(Number);
    const d = new Date(year, month - 1, day);
    if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
      return "Please enter a valid date.";
    }
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (d > today) return "Date of birth cannot be in the future.";
    const limit = new Date(today);
    limit.setFullYear(limit.getFullYear() - 30);
    if (d < limit) return "Date of birth cannot be more than 30 years ago.";
    return null;
  };

  const openDialog = () => {
    setForm({ name: "", dateOfBirth: "", diagnosis: "" });
    setSelectedTherapists([]);
    setFormError(null);
    setDobError(null);
    setDialogOpen(true);
  };

  const handleCreate = async () => {
    if (!form.name.trim()) { setFormError("Name is required."); return; }
    const dobErr = validateDob(form.dateOfBirth);
    if (dobErr) { setDobError(dobErr); return; }
    setSaving(true); setFormError(null); setDobError(null);
    try {
      const { learner } = await api.learners.create({
        name: form.name.trim(),
        ...(form.dateOfBirth && { dateOfBirth: form.dateOfBirth }),
        ...(form.diagnosis && { diagnosis: form.diagnosis.trim() }),
      });
      if (selectedTherapists.length > 0) await api.assignments.set(learner.id, selectedTherapists);
      setDialogOpen(false);
      load();
    } catch (e) { setFormError((e as Error).message); }
    finally { setSaving(false); }
  };

  const toggleTherapist = (id: string) =>
    setSelectedTherapists((p) => p.includes(id) ? p.filter((x) => x !== id) : [...p, id]);

  const dismissAlert = (id: string) =>
    setDismissedAlerts((prev) => new Set([...prev, id]));

  const displayName = (m: TeamMember) =>
    m.firstName ? `${m.firstName}${m.lastName ? " " + m.lastName : ""}` : m.email ?? "Therapist";

  const learners = dashboard?.learners ?? [];
  const missedNotes = dashboard?.missedNotes ?? [];
  const teamSize = dashboard?.teamSize ?? 0;
  const adminCount = members.filter((m) => m.role === "admin").length;
  const masteredTotal = learners.reduce((s, l) => s + l.programs.mastered, 0);

  return (
    <AppLayout title="Home">
      <div className="max-w-5xl mx-auto space-y-8">

        {/* ── Stat cards ─────────────────────────────────────────────────── */}
        <div className={`grid grid-cols-2 gap-4 ${isRbt ? "sm:grid-cols-2" : "sm:grid-cols-4"}`}>
          <div className="bg-white rounded-2xl border border-border p-5 flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <div className="w-9 h-9 rounded-xl bg-primary/10 flex items-center justify-center">
                <GraduationCap className="w-4 h-4 text-primary" />
              </div>
              <span className="text-2xl font-bold">{loading ? "–" : learners.length}</span>
            </div>
            <p className="font-semibold text-sm">Learners</p>
            <p className="text-xs text-muted-foreground">{isRbt ? "Assigned to you" : "On caseload"}</p>
          </div>

          {!isRbt && (
            <div className="bg-white rounded-2xl border border-border p-5 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <div className="w-9 h-9 rounded-xl bg-blue-50 flex items-center justify-center">
                  <Users className="w-4 h-4 text-blue-600" />
                </div>
                <span className="text-2xl font-bold">{loading ? "–" : teamSize}</span>
              </div>
              <p className="font-semibold text-sm">Team Members</p>
              <p className="text-xs text-muted-foreground">Active therapists</p>
            </div>
          )}

          <div className="bg-white rounded-2xl border border-border p-5 flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <div className="w-9 h-9 rounded-xl bg-emerald-50 flex items-center justify-center">
                <Award className="w-4 h-4 text-emerald-600" />
              </div>
              <span className="text-2xl font-bold">{loading ? "–" : masteredTotal}</span>
            </div>
            <p className="font-semibold text-sm">Programs Mastered</p>
            <p className="text-xs text-muted-foreground">Across all learners</p>
          </div>

          {!isRbt && (
            <div className="bg-white rounded-2xl border border-border p-5 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <div className="w-9 h-9 rounded-xl bg-red-50 flex items-center justify-center">
                  <AlertTriangle className="w-4 h-4 text-red-500" />
                </div>
                <span className="text-2xl font-bold">{loading ? "–" : missedNotes.length}</span>
              </div>
              <p className="font-semibold text-sm">Missed Notes</p>
              <p className="text-xs text-muted-foreground">No note in 7+ days</p>
            </div>
          )}
        </div>

        {/* ── Actions bar ─────────────────────────────────────────────────── */}
        <div className="flex flex-wrap items-center gap-3">
          {canManage && (
            <Button onClick={openDialog} className="bg-primary hover:bg-primary/90 text-white rounded-xl gap-2">
              <Plus className="w-4 h-4" /> New Learner
            </Button>
          )}
          <Button onClick={copyInvite} variant="outline" className="rounded-xl gap-2">
            {copied ? <><Check className="w-4 h-4 text-emerald-600" /> Copied!</> : <><LinkIcon className="w-4 h-4" /> Copy Invite Link</>}
          </Button>
          <Link href="/app/learners">
            <Button variant="ghost" className="rounded-xl gap-2 text-primary hover:text-primary/80">
              View all learners →
            </Button>
          </Link>
        </div>

        {/* ── EIDBI compliance alerts ──────────────────────────────────────── */}
        {canManage && complianceAlerts.length > 0 && (
          <ComplianceAlertBanner
            alerts={complianceAlerts}
            dismissed={dismissedAlerts}
            onDismiss={dismissAlert}
          />
        )}

        <DashboardAuthorizationUtilization />

        {canManage && planReminders.length > 0 && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 overflow-hidden">
            <div className="px-5 py-3 border-b border-amber-200 flex items-center gap-2 text-amber-900">
              <Clock className="w-4 h-4" />
              <h3 className="font-semibold text-sm">Treatment plan reminders</h3>
              <span className="text-xs rounded-full bg-amber-100 border border-amber-200 px-2 py-0.5">{planReminders.length}</span>
            </div>
            <div className="divide-y divide-amber-200">
              {planReminders.map((reminder) => {
                const overdue = reminder.daysUntilDue < 0;
                return (
                  <Link key={`${reminder.planId}-${reminder.reminderType}`} href={`/app/learners/${reminder.learnerId}`}>
                    <div className="px-5 py-3 flex items-center justify-between gap-4 hover:bg-amber-100/60 cursor-pointer">
                      <div>
                        <p className="text-sm font-medium text-amber-950">
                          {reminder.learnerName} · Plan v{reminder.version}
                        </p>
                        <div className="text-xs text-amber-800 flex flex-wrap gap-x-3">
                          <span>
                            {reminder.reminderType === "review" ? "Review" : "Renewal"}{" "}
                            {format(new Date(`${reminder.dueDate}T00:00:00`), "MMM d, yyyy")}
                          </span>
                          {reminder.assignedBcbaName && <span>· {reminder.assignedBcbaName}</span>}
                        </div>
                      </div>
                      <span className={`text-xs font-semibold shrink-0 ${overdue ? "text-red-700" : "text-amber-800"}`}>
                        {overdue
                          ? `${Math.abs(reminder.daysUntilDue)} day${Math.abs(reminder.daysUntilDue) === 1 ? "" : "s"} overdue`
                          : reminder.daysUntilDue === 0
                            ? "Due today"
                            : `In ${reminder.daysUntilDue} day${reminder.daysUntilDue === 1 ? "" : "s"}`}
                      </span>
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        )}

        {canManage && <DashboardLearnerCompliance />}

        {/* ── Learner progress grid ────────────────────────────────────────── */}
        <div>
          <h3 className="text-base font-semibold mb-3 flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-muted-foreground" />
            {isRbt ? "Your Learners — Progress" : "All Learners — Progress"}
          </h3>
          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {[1, 2, 3].map((i) => <div key={i} className="h-40 bg-white rounded-2xl border animate-pulse" />)}
            </div>
          ) : learners.length === 0 ? (
            <div className="text-center py-12 bg-white rounded-2xl border border-dashed border-border">
              <GraduationCap className="w-10 h-10 text-muted-foreground/30 mx-auto mb-3" />
              <p className="text-muted-foreground text-sm">
                {isRbt ? "No learners assigned to you yet." : "No learners yet — add your first one above."}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {learners.map((l) => <LearnerCard key={l.id} item={l} />)}
            </div>
          )}
        </div>

        {/* ── Programs close to mastery ───────────────────────────────────── */}
        {!isRbt && (
          <ProgramsCloseToMastery
            programs={allPrograms}
            loading={programsLoading}
            members={members}
            onProgramMastered={loadPrograms}
          />
        )}

        {/* ── Missed notes ─────────────────────────────────────────────────── */}
        {!isRbt && !loading && missedNotes.length > 0 && (
          <div>
            <h3 className="text-base font-semibold mb-3 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-red-500" />
              Missed Session Notes
              <span className="text-xs font-medium text-red-600 bg-red-50 border border-red-200 rounded-full px-2 py-0.5 ml-1">
                {missedNotes.length}
              </span>
            </h3>
            <div className="bg-white rounded-2xl border border-border divide-y divide-border overflow-hidden">
              {missedNotes.slice(0, 15).map((m, i) => (
                <div key={i} className="flex items-center gap-4 px-5 py-3">
                  {/* Therapist avatar */}
                  <div className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center shrink-0">
                    <span className="text-xs font-bold text-slate-500">{m.therapist.name.charAt(0).toUpperCase()}</span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-foreground">{m.therapist.name}</span>
                      <span className="text-xs text-muted-foreground uppercase tracking-wide">{m.therapist.role}</span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      No note for <Link href={`/app/learners/${m.learner.id}`}><span className="text-primary hover:underline cursor-pointer">{m.learner.name}</span></Link>
                    </p>
                  </div>
                  <div className="shrink-0">
                    {m.lastNoteDate === null ? (
                      <span className="text-[10px] font-semibold uppercase tracking-wide bg-red-50 text-red-600 border border-red-200 rounded-full px-2 py-0.5">Never</span>
                    ) : (
                      <span className="text-[10px] font-semibold uppercase tracking-wide bg-amber-50 text-amber-700 border border-amber-200 rounded-full px-2 py-0.5">
                        {m.daysSinceLastNote}d ago
                      </span>
                    )}
                  </div>
                </div>
              ))}
              {missedNotes.length > 15 && (
                <div className="px-5 py-3 text-center text-xs text-muted-foreground">
                  +{missedNotes.length - 15} more — view individual learner pages for details
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── QR + Invite ──────────────────────────────────────────────────── */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          {/* Mobile App */}
          <div className="bg-white rounded-2xl border border-border p-5 flex items-center gap-5">
            <div className="w-[116px] h-[116px] rounded-xl border border-dashed border-border bg-slate-50 flex items-center justify-center shrink-0">
              <QrCode className="w-8 h-8 text-muted-foreground/30" />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-muted-foreground" />
                <p className="text-sm font-semibold">Mobile App</p>
              </div>
              <p className="text-xs text-muted-foreground leading-snug">
                Download Aspire Pro on iOS or Android. Sign in with your clinic credentials to access session notes on the go.
              </p>
            </div>
          </div>

          {/* Invite link */}
          <div className="bg-white rounded-2xl border border-border p-5 flex items-center gap-5">
            <div className="w-[116px] h-[116px] rounded-xl bg-primary/5 border border-primary/20 flex items-center justify-center shrink-0">
              <LinkIcon className="w-8 h-8 text-primary/40" />
            </div>
            <div className="space-y-3">
              <div>
                <p className="text-sm font-semibold">Invite a Team Member</p>
                <p className="text-xs text-muted-foreground leading-snug mt-1">
                  Share the sign-in link with therapists so they can join your team. They'll be added as BCBA by default.
                </p>
              </div>
              <Button
                onClick={copyInvite}
                variant="outline"
                size="sm"
                className="rounded-xl gap-2 w-full"
              >
                {copied
                  ? <><Check className="w-3.5 h-3.5 text-emerald-600" /> Link Copied!</>
                  : <><Copy className="w-3.5 h-3.5" /> Copy Sign-In Link</>}
              </Button>
            </div>
          </div>
        </div>

      </div>

      {/* ── Add Learner dialog ─────────────────────────────────────────────── */}
      {canManage && (
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogContent className="sm:max-w-md rounded-2xl">
            <DialogHeader><DialogTitle>New Learner</DialogTitle></DialogHeader>
            <div className="space-y-4 py-2">
              <div className="space-y-1.5">
                <Label>Full Name *</Label>
                <Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="Learner's name" className="rounded-xl"
                  onKeyDown={(e) => { if (e.key === "Enter") handleCreate(); }} />
              </div>
              <div className="space-y-1.5">
                <Label>Date of Birth</Label>
                <Input type="date" value={form.dateOfBirth}
                  onChange={(e) => { setForm((f) => ({ ...f, dateOfBirth: e.target.value })); setDobError(null); }}
                  className={`rounded-xl${dobError ? " border-destructive" : ""}`} />
                {dobError && <p className="text-xs text-destructive">{dobError}</p>}
              </div>
              <div className="space-y-1.5">
                <Label>Diagnosis</Label>
                <Input value={form.diagnosis}
                  onChange={(e) => setForm((f) => ({ ...f, diagnosis: e.target.value }))}
                  placeholder="e.g. Autism Spectrum Disorder" className="rounded-xl" />
              </div>
              {members.length > 0 && (
                <div className="space-y-1.5">
                  <Label>Assign Therapists</Label>
                  <div className="rounded-xl border border-border divide-y divide-border max-h-48 overflow-y-auto">
                    {members.map((m) => {
                      const name = displayName(m);
                      const selected = selectedTherapists.includes(m.id);
                      return (
                        <button key={m.id} type="button" onClick={() => toggleTherapist(m.id)}
                          className={`w-full flex items-center gap-3 px-3 py-2.5 text-left transition-colors ${selected ? "bg-primary/5" : "hover:bg-slate-50"}`}>
                          <div className={`w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 ${selected ? "bg-primary border-primary" : "border-border"}`}>
                            {selected && <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>}
                          </div>
                          {m.profileImageUrl
                            ? <img src={m.profileImageUrl} className="w-7 h-7 rounded-full object-cover shrink-0" alt={name} />
                            : <div className="w-7 h-7 rounded-full bg-primary/10 flex items-center justify-center shrink-0"><span className="text-primary font-bold text-xs">{name.charAt(0).toUpperCase()}</span></div>}
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium text-foreground truncate">{name}</p>
                            <p className="text-xs text-muted-foreground uppercase tracking-wide">{m.role}</p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  {selectedTherapists.length > 0 && (
                    <p className="text-xs text-muted-foreground">{selectedTherapists.length} therapist{selectedTherapists.length > 1 ? "s" : ""} selected</p>
                  )}
                </div>
              )}
              {formError && <p className="text-sm text-destructive">{formError}</p>}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDialogOpen(false)} className="rounded-xl">Cancel</Button>
              <Button onClick={handleCreate} disabled={saving} className="bg-primary text-white rounded-xl gap-2">
                {saving ? <><Loader2 className="w-4 h-4 animate-spin" /> Adding…</> : "Add Learner"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </AppLayout>
  );
}

function practitionerDisplayName(t: EidbiTherapistSummary["therapist"]): string {
  return t.firstName ? `${t.firstName}${t.lastName ? " " + t.lastName : ""}` : (t.email ?? "Practitioner");
}

function ComplianceAlertBanner({
  alerts,
  dismissed,
  onDismiss,
}: {
  alerts: EidbiTherapistSummary[];
  dismissed: Set<string>;
  onDismiss: (id: string) => void;
}) {
  const visible = alerts.filter((a) => !dismissed.has(a.therapist.id));
  if (visible.length === 0) return null;

  return (
    <div className="space-y-2">
      <h3 className="text-base font-semibold flex items-center gap-2">
        <AlertTriangle className="w-4 h-4 text-amber-500" />
        Supervision Compliance Alerts
        <span className="text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-2 py-0.5 ml-1">
          {visible.length} practitioner{visible.length !== 1 ? "s" : ""} at risk
        </span>
      </h3>
      <div className="space-y-2">
        {visible.map((a) => {
          const pct = a.requiredSupHours > 0
            ? Math.min(100, Math.round((a.supHours / a.requiredSupHours) * 100))
            : 100;
          const name = practitionerDisplayName(a.therapist);
          return (
            <div
              key={a.therapist.id}
              className="bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3 flex items-center gap-4"
            >
              {/* Icon */}
              <div className="w-9 h-9 rounded-full bg-amber-100 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4 text-amber-600" />
              </div>

              {/* Body */}
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-amber-900">
                  {name} is {a.shortfallHours.toFixed(1)}h short on supervision this month
                </p>
                <div className="mt-1.5 flex items-center gap-2">
                  <div className="flex-1 h-1.5 bg-amber-200 rounded-full overflow-hidden max-w-[140px]">
                    <div
                      className="h-full bg-amber-500 rounded-full transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="text-xs text-amber-700 shrink-0">
                    {a.supHours.toFixed(1)}h of {a.requiredSupHours.toFixed(1)}h required ({pct}%)
                  </span>
                </div>
              </div>

              {/* Actions */}
              <div className="flex items-center gap-2 shrink-0">
                <Link href="/app/eidbi">
                  <button
                    type="button"
                    className="text-xs font-semibold text-amber-800 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-lg px-3 py-1.5 transition-colors"
                  >
                    View EIDBI →
                  </button>
                </Link>
                <button
                  type="button"
                  onClick={() => onDismiss(a.therapist.id)}
                  className="text-amber-500 hover:text-amber-700 hover:bg-amber-100 rounded-lg p-1.5 transition-colors"
                  title="Dismiss for this session"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
