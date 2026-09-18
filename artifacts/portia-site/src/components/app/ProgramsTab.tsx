import { useState, useEffect, useCallback } from "react";
import { api, type Program, type ProgramTrial } from "@/lib/api";
import { VBMAPP_DOMAINS, PROMPT_LEVELS, PHASES, PROGRAM_STATUSES } from "@/lib/vbmapp";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Plus, Pencil, Trash2, BookOpen, BarChart2, ChevronDown, ChevronUp, Award, AlertTriangle, CheckCircle2 } from "lucide-react";
import { format } from "date-fns";
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine,
} from "recharts";

interface Props { learnerId: number }

const EMPTY_FORM = {
  name: "", domain: "", targetDescription: "", promptLevel: "",
  masteryCriteria: "", masteryPct: "", masterySessions: "",
  phase: "acquisition", status: "active",
  notes: "", startDate: new Date().toISOString().split("T")[0], masteredDate: "",
};

const EMPTY_TRIAL_FORM = {
  sessionDate: new Date().toISOString().split("T")[0],
  correct: "", incorrect: "", prompted: "", notes: "",
};

function isValidCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

/** Resolve mastery criteria for chart reference line — prefers structured fields, falls back to parsing legacy text */
function resolveMasteryCriteria(p: { masteryPct?: number | null; masterySessions?: number | null; masteryCriteria?: string | null }): { pct: number; sessions: number } | null {
  if (p.masteryPct != null && p.masterySessions != null) return { pct: p.masteryPct, sessions: p.masterySessions };
  if (!p.masteryCriteria) return null;
  const m = p.masteryCriteria.match(/(\d+)\s*%.*?(\d+)\s*(?:consecutive\s*)?sessions?/i);
  if (m) return { pct: parseInt(m[1], 10), sessions: parseInt(m[2], 10) };
  const m2 = p.masteryCriteria.match(/(\d+)\s*(?:\/\d+)?\s*sessions?\s+(?:above|at|>=?)\s*(\d+)\s*%/i);
  if (m2) return { pct: parseInt(m2[2], 10), sessions: parseInt(m2[1], 10) };
  return null;
}

function pctCorrect(t: ProgramTrial): number {
  const total = t.correct + t.incorrect + t.prompted;
  if (total === 0) return 0;
  return Math.round((t.correct / total) * 100);
}

interface TrialChartProps {
  trials: ProgramTrial[];
  masteryPct: number | null;
  masterySessions: number | null;
  masteryCriteria: string | null;
}

function TrialChart({ trials, masteryPct, masterySessions, masteryCriteria }: TrialChartProps) {
  const criteria = resolveMasteryCriteria({ masteryPct, masterySessions, masteryCriteria });
  const data = trials.map((t) => ({
    date: t.sessionDate,
    pct: pctCorrect(t),
    correct: t.correct,
    incorrect: t.incorrect,
    prompted: t.prompted,
    label: format(new Date(t.sessionDate + "T00:00:00"), "MMM d"),
  }));

  if (data.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-8 text-muted-foreground text-sm gap-2">
        <BarChart2 className="w-8 h-8 opacity-30" />
        <p>No data yet — record a session to see the graph</p>
      </div>
    );
  }

  return (
    <div className="mt-3">
      <p className="text-xs font-medium text-muted-foreground mb-2">% Correct per session</p>
      <ResponsiveContainer width="100%" height={160}>
        <LineChart data={data} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
          <XAxis dataKey="label" tick={{ fontSize: 10 }} tickLine={false} axisLine={false} />
          <YAxis domain={[0, 100]} tick={{ fontSize: 10 }} tickLine={false} axisLine={false}
            tickFormatter={(v) => `${v}%`} />
          <Tooltip
            contentStyle={{ fontSize: 12, borderRadius: 8, border: "1px solid #e2e8f0" }}
            formatter={(value: number, _name: string, props: { payload?: { correct: number; incorrect: number; prompted: number } }) => {
              const p = props.payload;
              if (!p) return [`${value}%`, "Correct"];
              return [`${value}% (✓${p.correct} ✗${p.incorrect} P${p.prompted})`, ""];
            }}
            labelFormatter={(label) => `Session: ${label}`}
          />
          {criteria && (
            <ReferenceLine y={criteria.pct} stroke="#10b981" strokeDasharray="4 2"
              label={{ value: `${criteria.pct}% target`, position: "insideTopRight", fontSize: 10, fill: "#10b981" }} />
          )}
          <Line type="monotone" dataKey="pct" stroke="#6366f1" strokeWidth={2}
            dot={{ r: 3, fill: "#6366f1" }} activeDot={{ r: 5 }} />
        </LineChart>
      </ResponsiveContainer>
      <div className="flex gap-4 mt-2 text-xs text-muted-foreground">
        <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" /> Correct</span>
        <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-rose-400 inline-block" /> Incorrect</span>
        <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-400 inline-block" /> Prompted</span>
      </div>
    </div>
  );
}

export function ProgramsTab({ learnerId }: Props) {
  const [programs, setPrograms] = useState<Program[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [deleteId, setDeleteId] = useState<number | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [error, setError] = useState<string | null>(null);
  const [filterStatus, setFilterStatus] = useState<string>("all");

  // Trial data state
  const [trialsMap, setTrialsMap] = useState<Record<number, ProgramTrial[]>>({});
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [trialDialogOpen, setTrialDialogOpen] = useState(false);
  const [trialProgramId, setTrialProgramId] = useState<number | null>(null);
  const [trialEditId, setTrialEditId] = useState<number | null>(null);
  const [trialDeleteId, setTrialDeleteId] = useState<{ programId: number; trialId: number } | null>(null);
  const [trialDeleteError, setTrialDeleteError] = useState<string | null>(null);
  const [trialForm, setTrialForm] = useState({ ...EMPTY_TRIAL_FORM });
  const [trialSaving, setTrialSaving] = useState(false);
  const [trialError, setTrialError] = useState<string | null>(null);
  const [trialSuccessMessage, setTrialSuccessMessage] = useState<string | null>(null);
  const [trialLoading, setTrialLoading] = useState<Record<number, boolean>>({});
  const [trialLoadError, setTrialLoadError] = useState<Record<number, string | null>>({});

  const load = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    api.programs.list(learnerId)
      .then((d) => setPrograms(d.programs))
      .catch((e) => setLoadError((e as Error).message || "Failed to load programs"))
      .finally(() => setLoading(false));
  }, [learnerId]);

  useEffect(() => { load(); }, [load]);

  const loadTrials = useCallback(async (programId: number) => {
    setTrialLoading((prev) => ({ ...prev, [programId]: true }));
    setTrialLoadError((prev) => ({ ...prev, [programId]: null }));
    try {
      const { trials } = await api.programs.trials.list(learnerId, programId);
      setTrialsMap((prev) => ({ ...prev, [programId]: trials }));
    } catch (e) {
      setTrialsMap((prev) => ({ ...prev, [programId]: [] }));
      setTrialLoadError((prev) => ({ ...prev, [programId]: (e as Error).message || "Failed to load trial history." }));
    } finally {
      setTrialLoading((prev) => ({ ...prev, [programId]: false }));
    }
  }, [learnerId]);

  const toggleExpand = async (programId: number) => {
    if (expandedId === programId) {
      setExpandedId(null);
      return;
    }
    setExpandedId(programId);
    if (!trialsMap[programId]) {
      await loadTrials(programId);
    }
  };

  const openAdd = () => { setEditId(null); setForm({ ...EMPTY_FORM }); setError(null); setDialogOpen(true); };

  const openEdit = (p: Program) => {
    setEditId(p.id);
    setForm({
      name: p.name, domain: p.domain ?? "", targetDescription: p.targetDescription ?? "",
      promptLevel: p.promptLevel ?? "", masteryCriteria: p.masteryCriteria ?? "",
      masteryPct: p.masteryPct != null ? String(p.masteryPct) : "",
      masterySessions: p.masterySessions != null ? String(p.masterySessions) : "",
      phase: p.phase ?? "acquisition", status: p.status,
      notes: p.notes ?? "", startDate: p.startDate ?? "", masteredDate: p.masteredDate ?? "",
    });
    setError(null);
    setDialogOpen(true);
  };

  const handleSave = async () => {
    if (!form.name.trim()) { setError("Program name is required."); return; }
    setSaving(true); setError(null); setSuccessMessage(null);
    try {
      const masteryPctVal = form.masteryPct !== "" ? parseInt(form.masteryPct, 10) : undefined;
      const masterySessionsVal = form.masterySessions !== "" ? parseInt(form.masterySessions, 10) : undefined;
      if (masteryPctVal !== undefined && (isNaN(masteryPctVal) || masteryPctVal < 1 || masteryPctVal > 100)) {
        setError("Mastery threshold must be between 1 and 100."); setSaving(false); return;
      }
      if (masterySessionsVal !== undefined && (isNaN(masterySessionsVal) || masterySessionsVal < 1)) {
        setError("Sessions required must be at least 1."); setSaving(false); return;
      }
      if ((masteryPctVal !== undefined) !== (masterySessionsVal !== undefined)) {
        setError("Both threshold and sessions are required for automatic mastery detection."); setSaving(false); return;
      }
      const payload = {
        name: form.name.trim(),
        domain: form.domain || null,
        targetDescription: form.targetDescription || null,
        promptLevel: form.promptLevel || null,
        masteryCriteria: form.masteryCriteria || null,
        masteryPct: masteryPctVal ?? null,
        masterySessions: masterySessionsVal ?? null,
        phase: form.phase || null,
        status: form.status,
        notes: form.notes || null,
        startDate: form.startDate || null,
        masteredDate: form.masteredDate || null,
      };

      let savedProgram: Program;
      if (editId) {
        const res = await api.programs.update(learnerId, editId, payload);
        savedProgram = res.program;
        setPrograms((prev) => prev.map((p) => p.id === editId ? savedProgram : p));
      } else {
        const res = await api.programs.create(learnerId, payload);
        savedProgram = res.program;
        setPrograms((prev) => [savedProgram, ...prev]);
      }

      setSuccessMessage("Program saved successfully.");

      // Ensure the saved item is visible under the current filter
      if (filterStatus !== "all" && form.status !== filterStatus) {
        setFilterStatus("all");
      }

      setDialogOpen(false);

    } catch (e) {
      setError((e as Error).message || "Failed to save program.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteId) return;
    setDeleteError(null);
    try {
      await api.programs.delete(learnerId, deleteId);
      setDeleteId(null);
      setPrograms((prev) => prev.filter((p) => p.id !== deleteId));
    } catch (e) {
      setDeleteError((e as Error).message || "Failed to delete program.");
    }
  };

  // Trial handlers
  const openRecordData = (programId: number) => {
    setTrialProgramId(programId);
    setTrialEditId(null);
    setTrialForm({ ...EMPTY_TRIAL_FORM });
    setTrialError(null);
    setTrialDialogOpen(true);
  };

  const openEditTrial = (programId: number, trial: ProgramTrial) => {
    setTrialProgramId(programId);
    setTrialEditId(trial.id);
    setTrialForm({
      sessionDate: trial.sessionDate,
      correct: String(trial.correct),
      incorrect: String(trial.incorrect),
      prompted: String(trial.prompted),
      notes: trial.notes ?? "",
    });
    setTrialError(null);
    setTrialDialogOpen(true);
  };

  const handleSaveTrial = async () => {
    if (!trialProgramId) return;
    if (!trialForm.sessionDate) { setTrialError("Session date is required."); return; }

    if (!isValidCalendarDate(trialForm.sessionDate)) {
      setTrialError("Please enter a valid calendar date.");
      return;
    }

    const correct = Number(trialForm.correct || "0");
    const incorrect = Number(trialForm.incorrect || "0");
    const prompted = Number(trialForm.prompted || "0");

    if (!Number.isSafeInteger(correct) || !Number.isSafeInteger(incorrect) || !Number.isSafeInteger(prompted)) {
      setTrialError("Trial counts must be whole numbers.");
      return;
    }
    if (correct < 0 || incorrect < 0 || prompted < 0) {
      setTrialError("Trial counts cannot be negative.");
      return;
    }
    if (correct + incorrect + prompted === 0) {
      setTrialError("At least one trial count must be > 0.");
      return;
    }
    setTrialSaving(true); setTrialError(null); setTrialSuccessMessage(null);
    try {
      const payload = { sessionDate: trialForm.sessionDate, correct, incorrect, prompted, notes: trialForm.notes || undefined };
      let updatedProgram: Program | undefined;
      if (trialEditId) {
        const res = await api.programs.trials.update(learnerId, trialProgramId, trialEditId, payload);
        updatedProgram = res.program;
      } else {
        const res = await api.programs.trials.create(learnerId, trialProgramId, payload);
        updatedProgram = res.program;
      }
      setTrialSuccessMessage("Trial saved successfully.");

      // Update program in list if mastery was auto-flagged
      if (updatedProgram) {
        setPrograms((prev) => prev.map((p) => p.id === updatedProgram!.id ? updatedProgram! : p));
      }

      await loadTrials(trialProgramId);

      setTrialDialogOpen(false);

    } catch (e) {
      setTrialError((e as Error).message || "Failed to save trial data.");
    } finally {
      setTrialSaving(false);
    }
  };

  const handleDeleteTrial = async () => {
    if (!trialDeleteId) return;
    setTrialDeleteError(null);
    try {
      await api.programs.trials.delete(learnerId, trialDeleteId.programId, trialDeleteId.trialId);
      await loadTrials(trialDeleteId.programId);
      setTrialDeleteId(null);
    } catch (e) {
      setTrialDeleteError((e as Error).message || "Failed to delete trial data.");
    }
  };

  const statusConfig = (status: string) =>
    PROGRAM_STATUSES.find((s) => s.value === status) ?? PROGRAM_STATUSES[0];

  const filtered = filterStatus === "all" ? programs : programs.filter((p) => p.status === filterStatus);

  if (loading) {
    return <div className="space-y-3">{[1, 2, 3].map((i) => <div key={i} className="h-16 bg-white rounded-xl border animate-pulse" />)}</div>;
  }

  if (loadError) {
    return (
      <div className="text-center py-14 bg-white rounded-2xl border border-destructive/20 bg-destructive/5">
        <AlertTriangle className="w-10 h-10 text-destructive/40 mx-auto mb-3" />
        <p className="font-medium text-destructive">{loadError}</p>
        <Button onClick={load} variant="outline" className="mt-5 rounded-xl gap-2 bg-white">
          Retry Loading
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          {[{ value: "all", label: "All" }, ...PROGRAM_STATUSES].map((s) => (
            <button
              key={s.value}
              onClick={() => setFilterStatus(s.value)}
              className={`px-3 py-1 rounded-full text-xs font-medium transition-colors
                ${filterStatus === s.value ? "bg-primary text-white" : "bg-white border border-border text-muted-foreground hover:border-primary/40"}`}
            >
              {s.label}
              {s.value !== "all" && (
                <span className="ml-1 text-xs opacity-70">
                  {programs.filter((p) => p.status === s.value).length}
                </span>
              )}
            </button>
          ))}
        </div>
        <Button onClick={openAdd} className="bg-primary hover:bg-primary/90 text-white rounded-xl gap-2">
          <Plus className="w-4 h-4" /> Add Program
        </Button>
      </div>

      {filtered.length === 0 ? (
        <div className="text-center py-14 bg-white rounded-2xl border border-dashed border-border">
          <BookOpen className="w-10 h-10 text-muted-foreground/40 mx-auto mb-3" />
          <p className="font-medium text-muted-foreground">
            {programs.length === 0 ? "No programs yet" : "No programs match this filter"}
          </p>
          {programs.length === 0 && (
            <Button onClick={openAdd} className="mt-5 bg-primary text-white rounded-xl gap-2">
              <Plus className="w-4 h-4" /> Add Program
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map((p) => {
            const sc = statusConfig(p.status);
            const isExpanded = expandedId === p.id;
            const trials = trialsMap[p.id] ?? [];
            const loadingTrials = trialLoading[p.id];
            const lastTrial = trials[trials.length - 1];
            const lastPct = lastTrial ? pctCorrect(lastTrial) : null;

            return (
              <div key={p.id} className="bg-white rounded-xl border border-border overflow-hidden hover:border-primary/20 transition-all">
                <div className="p-4">
                  <div className="flex items-start gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-foreground">{p.name}</span>
                        <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${sc.color}`}>
                          {sc.label}
                        </span>
                        {p.status === "mastered" && (
                          <Award className="w-3.5 h-3.5 text-emerald-500" />
                        )}
                        {p.domain && (
                          <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-medium">
                            {p.domain}
                          </span>
                        )}
                        {lastPct !== null && (
                          <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${lastPct >= 80 ? "bg-emerald-50 text-emerald-700" : lastPct >= 60 ? "bg-amber-50 text-amber-700" : "bg-rose-50 text-rose-700"}`}>
                            Last: {lastPct}%
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-x-5 gap-y-1 mt-1.5 text-xs text-muted-foreground">
                        {p.phase && <span>Phase: <span className="font-medium capitalize">{p.phase}</span></span>}
                        {p.promptLevel && (
                          <span>Prompt: <span className="font-medium">
                            {PROMPT_LEVELS.find((pl) => pl.value === p.promptLevel)?.label ?? p.promptLevel}
                          </span></span>
                        )}
                        {p.startDate && <span>Started: {format(new Date(p.startDate + "T00:00:00"), "MMM d, yyyy")}</span>}
                        {p.masteredDate && <span className="text-emerald-600">Mastered: {format(new Date(p.masteredDate + "T00:00:00"), "MMM d, yyyy")}</span>}
                        {trials.length > 0 && <span>{trials.length} session{trials.length !== 1 ? "s" : ""} recorded</span>}
                      </div>
                      {(p.masteryPct != null || p.masterySessions != null || p.masteryCriteria) && (
                        <p className="text-xs text-muted-foreground mt-1.5 line-clamp-1">
                          <span className="font-medium">Mastery:</span>{" "}
                          {p.masteryPct != null && p.masterySessions != null
                            ? `${p.masteryPct}% correct for ${p.masterySessions} session${p.masterySessions !== 1 ? "s" : ""}`
                            : p.masteryCriteria}
                        </p>
                      )}
                      {p.targetDescription && (
                        <p className="text-xs text-slate-600 mt-1 line-clamp-2">{p.targetDescription}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        variant="ghost" size="sm"
                        className="h-7 px-2.5 text-xs font-medium text-primary hover:bg-primary/10 rounded-lg gap-1"
                        onClick={() => openRecordData(p.id)}
                      >
                        <BarChart2 className="w-3.5 h-3.5" /> Record Data
                      </Button>
                      <Button
                        variant="ghost" size="sm"
                        className="h-7 px-2 text-muted-foreground hover:text-primary"
                        onClick={() => toggleExpand(p.id)}
                        title={isExpanded ? "Collapse" : "Show data"}
                      >
                        {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </Button>
                      <Button variant="ghost" size="sm" className="h-7 px-2 text-muted-foreground hover:text-primary" onClick={() => openEdit(p)}>
                        <Pencil className="w-3.5 h-3.5" />
                      </Button>
                      <Button variant="ghost" size="sm" className="h-7 px-2 text-muted-foreground hover:text-destructive" onClick={() => setDeleteId(p.id)}>
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>
                </div>

                {/* Expanded data panel */}
                {isExpanded && (
                  <div className="border-t border-border bg-slate-50/60 px-4 pb-4 pt-3">
                    {loadingTrials ? (
                      <div className="h-32 flex items-center justify-center text-sm text-muted-foreground">Loading…</div>
                    ) : trialLoadError[p.id] ? (
                      <div className="h-32 flex flex-col items-center justify-center text-sm gap-2">
                        <span className="text-destructive font-medium">{trialLoadError[p.id]}</span>
                        <Button variant="outline" size="sm" onClick={() => loadTrials(p.id)} className="h-7 text-xs">Retry</Button>
                      </div>
                    ) : (
                      <>
                        <TrialChart trials={trials} masteryPct={p.masteryPct ?? null} masterySessions={p.masterySessions ?? null} masteryCriteria={p.masteryCriteria ?? null} />
                        {trials.length > 0 && (
                          <div className="mt-4">
                            <p className="text-xs font-medium text-muted-foreground mb-2">Session history</p>
                            <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                              {[...trials].reverse().map((t) => {
                                const total = t.correct + t.incorrect + t.prompted;
                                const pct = total > 0 ? Math.round((t.correct / total) * 100) : 0;
                                return (
                                  <div key={t.id} className="flex items-center gap-3 text-xs bg-white rounded-lg px-3 py-2 border border-border group/trial">
                                    <span className="font-medium text-foreground w-20 shrink-0">
                                      {format(new Date(t.sessionDate + "T00:00:00"), "MMM d, yyyy")}
                                    </span>
                                    <span className="text-emerald-600 shrink-0">✓ {t.correct}</span>
                                    <span className="text-rose-500 shrink-0">✗ {t.incorrect}</span>
                                    <span className="text-amber-500 shrink-0">P {t.prompted}</span>
                                    <span className={`font-semibold shrink-0 ${pct >= 80 ? "text-emerald-600" : pct >= 60 ? "text-amber-600" : "text-rose-600"}`}>
                                      {pct}%
                                    </span>
                                    {t.notes && <span className="text-muted-foreground truncate">{t.notes}</span>}
                                    <div className="ml-auto flex gap-1 opacity-0 group-hover/trial:opacity-100 transition-opacity">
                                      <button
                                        className="text-muted-foreground hover:text-primary transition-colors"
                                        onClick={() => openEditTrial(p.id, t)}
                                      >
                                        <Pencil className="w-3 h-3" />
                                      </button>
                                      <button
                                        className="text-muted-foreground hover:text-destructive transition-colors"
                                        onClick={() => setTrialDeleteId({ programId: p.id, trialId: t.id })}
                                      >
                                        <Trash2 className="w-3 h-3" />
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Add/Edit Program Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl">
          <DialogHeader>
            <DialogTitle>{editId ? "Edit Program" : "Add Program"}</DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 py-2">
            <div className="sm:col-span-2 space-y-1.5">
              <Label>Program Name *</Label>
              <Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="e.g. Manding for preferred items" className="rounded-xl" />
            </div>

            <div className="space-y-1.5">
              <Label>Domain / Skill Area</Label>
              <select value={form.domain} onChange={(e) => setForm((f) => ({ ...f, domain: e.target.value }))}
                className="w-full h-10 px-3 border border-border rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/30">
                <option value="">Select domain…</option>
                {VBMAPP_DOMAINS.map((d) => <option key={d.id} value={d.label}>{d.label}</option>)}
              </select>
            </div>

            <div className="space-y-1.5">
              <Label>Status</Label>
              <select value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}
                className="w-full h-10 px-3 border border-border rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/30">
                {PROGRAM_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </div>

            <div className="space-y-1.5">
              <Label>Phase</Label>
              <select value={form.phase} onChange={(e) => setForm((f) => ({ ...f, phase: e.target.value }))}
                className="w-full h-10 px-3 border border-border rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/30">
                {PHASES.map((ph) => <option key={ph.value} value={ph.value}>{ph.label}</option>)}
              </select>
            </div>

            <div className="space-y-1.5">
              <Label>Prompt Level</Label>
              <select value={form.promptLevel} onChange={(e) => setForm((f) => ({ ...f, promptLevel: e.target.value }))}
                className="w-full h-10 px-3 border border-border rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/30">
                <option value="">Select level…</option>
                {PROMPT_LEVELS.map((pl) => <option key={pl.value} value={pl.value}>{pl.label}</option>)}
              </select>
            </div>

            <div className="space-y-1.5">
              <Label>Start Date</Label>
              <Input type="date" value={form.startDate} onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value }))} className="rounded-xl" />
            </div>

            <div className="space-y-1.5">
              <Label>Mastered Date</Label>
              <Input type="date" value={form.masteredDate} onChange={(e) => setForm((f) => ({ ...f, masteredDate: e.target.value }))} className="rounded-xl" />
            </div>

            <div className="space-y-1.5">
              <Label>Mastery Threshold (%)</Label>
              <Input
                type="number" min="1" max="100"
                value={form.masteryPct}
                onChange={(e) => setForm((f) => ({ ...f, masteryPct: e.target.value }))}
                placeholder="e.g. 80"
                className="rounded-xl"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Sessions Required</Label>
              <Input
                type="number" min="1"
                value={form.masterySessions}
                onChange={(e) => setForm((f) => ({ ...f, masterySessions: e.target.value }))}
                placeholder="e.g. 3"
                className="rounded-xl"
              />
              <p className="text-xs text-muted-foreground">
                Auto-mastery fires when the last N sessions all meet the threshold.
              </p>
            </div>

            <div className="sm:col-span-2 space-y-1.5">
              <Label>Mastery Criteria Notes <span className="text-muted-foreground font-normal">(optional free text)</span></Label>
              <Input value={form.masteryCriteria} onChange={(e) => setForm((f) => ({ ...f, masteryCriteria: e.target.value }))}
                placeholder="e.g. 80% correct over 3 consecutive sessions" className="rounded-xl" />
              <p className="text-xs text-muted-foreground">
                Legacy free-text field kept for reference. Use the number fields above for automatic detection.
              </p>
            </div>

            <div className="sm:col-span-2 space-y-1.5">
              <Label>Target Description</Label>
              <Textarea value={form.targetDescription} onChange={(e) => setForm((f) => ({ ...f, targetDescription: e.target.value }))}
                placeholder="Describe the target behavior, SD, and expected response…"
                className="rounded-xl min-h-[80px] resize-y text-sm" />
            </div>

            <div className="sm:col-span-2 space-y-1.5">
              <Label>Notes</Label>
              <Textarea value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                placeholder="Additional programming notes…"
                className="rounded-xl min-h-[60px] resize-y text-sm" />
            </div>

            {error && (
              <div className="sm:col-span-2 flex items-start gap-2 bg-destructive/10 border border-destructive/20 rounded-xl p-3">
                <AlertTriangle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
                <p className="text-xs text-destructive font-medium">{error}</p>
              </div>
            )}
            {successMessage && (
              <div className="sm:col-span-2 flex items-start gap-2 bg-emerald-50 border border-emerald-200 rounded-xl p-3">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <p className="text-xs text-emerald-700 font-medium">{successMessage}</p>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)} className="rounded-xl">Cancel</Button>
            <Button onClick={handleSave} disabled={saving} className="bg-primary text-white rounded-xl">
              {saving ? "Saving…" : editId ? "Save Changes" : "Add Program"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Record Data Dialog */}
      <Dialog open={trialDialogOpen} onOpenChange={setTrialDialogOpen}>
        <DialogContent className="sm:max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle>{trialEditId ? "Edit Session Data" : "Record Session Data"}</DialogTitle>
          </DialogHeader>
          {trialProgramId && (
            <p className="text-sm text-muted-foreground -mt-2">
              {programs.find((p) => p.id === trialProgramId)?.name}
            </p>
          )}
          <div className="grid grid-cols-1 gap-4 py-2">
            <div className="space-y-1.5">
              <Label>Session Date *</Label>
              <Input type="date" value={trialForm.sessionDate}
                onChange={(e) => setTrialForm((f) => ({ ...f, sessionDate: e.target.value }))}
                className="rounded-xl" />
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label className="text-emerald-700">Correct</Label>
                <Input type="number" min="0" value={trialForm.correct}
                  onChange={(e) => setTrialForm((f) => ({ ...f, correct: e.target.value }))}
                  placeholder="0" className="rounded-xl" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-rose-600">Incorrect</Label>
                <Input type="number" min="0" value={trialForm.incorrect}
                  onChange={(e) => setTrialForm((f) => ({ ...f, incorrect: e.target.value }))}
                  placeholder="0" className="rounded-xl" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-amber-600">Prompted</Label>
                <Input type="number" min="0" value={trialForm.prompted}
                  onChange={(e) => setTrialForm((f) => ({ ...f, prompted: e.target.value }))}
                  placeholder="0" className="rounded-xl" />
              </div>
            </div>

            {(trialForm.correct || trialForm.incorrect || trialForm.prompted) && (() => {
              const c = parseInt(trialForm.correct || "0", 10);
              const i = parseInt(trialForm.incorrect || "0", 10);
              const pr = parseInt(trialForm.prompted || "0", 10);
              const total = c + i + pr;
              if (isNaN(total) || total === 0) return null;
              const pct = Math.round((c / total) * 100);
              return (
                <div className={`text-sm font-semibold rounded-xl px-4 py-2 text-center ${pct >= 80 ? "bg-emerald-50 text-emerald-700" : pct >= 60 ? "bg-amber-50 text-amber-700" : "bg-rose-50 text-rose-700"}`}>
                  {pct}% correct ({c}/{total} trials)
                </div>
              );
            })()}

            <div className="space-y-1.5">
              <Label>Notes <span className="text-muted-foreground font-normal">(optional)</span></Label>
              <Textarea value={trialForm.notes}
                onChange={(e) => setTrialForm((f) => ({ ...f, notes: e.target.value }))}
                placeholder="Session notes, conditions, prompts used…"
                className="rounded-xl min-h-[60px] resize-y text-sm" />
            </div>

            {trialError && <p className="text-sm text-destructive">{trialError}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTrialDialogOpen(false)} className="rounded-xl">Cancel</Button>
            <Button onClick={handleSaveTrial} disabled={trialSaving} className="bg-primary text-white rounded-xl">
              {trialSaving ? "Saving…" : trialEditId ? "Save Changes" : "Record Session"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Program */}
      <AlertDialog open={deleteId !== null} onOpenChange={(o) => !o && setDeleteId(null)}>
        <AlertDialogContent className="rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this program?</AlertDialogTitle>
            <AlertDialogDescription>This action cannot be undone. All session data will be deleted too.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-xl">Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-destructive text-white rounded-xl">Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete Trial */}
      <AlertDialog open={trialDeleteId !== null} onOpenChange={(o) => !o && setTrialDeleteId(null)}>
        <AlertDialogContent className="rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this session?</AlertDialogTitle>
            <AlertDialogDescription>This trial data will be permanently removed.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-xl">Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDeleteTrial} className="bg-destructive text-white rounded-xl">Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
