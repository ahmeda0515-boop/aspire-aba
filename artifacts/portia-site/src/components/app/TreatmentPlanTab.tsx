import { useState, useEffect, useCallback, useRef } from "react";
import { api, type TreatmentPlan, type TreatmentPlanObjective, type TreatmentPlanInput, type TeamMember } from "@/lib/api";
import { useAuth } from "@/lib/useAuth";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { format } from "date-fns";
import { Plus, FileDown, Pencil, Trash2, ChevronDown, ChevronUp, ClipboardList, CheckCircle2, Circle, XCircle, Send, ShieldCheck, History } from "lucide-react";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { canManageClinicalWorkflows } from "@/lib/tenantAccess";

interface Props {
  learnerId: number;
  learnerName: string;
}

const OBJECTIVE_STATUSES = ["active", "mastered", "discontinued"] as const;

const statusLabel = (s: string) =>
  s === "active" ? "Active" : s === "mastered" ? "Mastered" : "Discontinued";

const statusIcon = (s: string) =>
  s === "mastered" ? <CheckCircle2 className="w-4 h-4 text-green-600" /> :
  s === "discontinued" ? <XCircle className="w-4 h-4 text-slate-400" /> :
  <Circle className="w-4 h-4 text-primary" />;

const planStatusBadge = (status: string) => {
  const map: Record<string, string> = {
    draft: "bg-yellow-50 text-yellow-700 border border-yellow-200",
    ready_for_review: "bg-blue-50 text-blue-700 border border-blue-200",
    approved: "bg-green-50 text-green-700 border border-green-200",
    superseded: "bg-slate-100 text-slate-500 border border-slate-200",
  };
  return map[status] ?? map.superseded;
};

const planStatusLabel = (status: string) =>
  status === "ready_for_review" ? "Ready for review" :
  status.charAt(0).toUpperCase() + status.slice(1);

interface FormState {
  effectiveDate: string;
  assignedBcbaId: string;
  reviewDate: string;
  renewalDate: string;
  longTermGoals: string;
  behaviorTargets: string;
  teachingMethods: string;
  reinforcementStrategies: string;
  dataCollectionMethod: string;
  notes: string;
  objectives: Array<{ objective: string; targetBehavior: string; masteryNotes: string; status: string }>;
}

const emptyForm = (): FormState => ({
  effectiveDate: format(new Date(), "yyyy-MM-dd"),
  assignedBcbaId: "",
  reviewDate: "",
  renewalDate: "",
  longTermGoals: "",
  behaviorTargets: "",
  teachingMethods: "",
  reinforcementStrategies: "",
  dataCollectionMethod: "",
  notes: "",
  objectives: [],
});

const planToForm = (p: TreatmentPlan): FormState => ({
  effectiveDate: p.effectiveDate,
  assignedBcbaId: p.assignedBcbaId ?? "",
  reviewDate: p.reviewDate ?? "",
  renewalDate: p.renewalDate ?? "",
  longTermGoals: p.longTermGoals ?? "",
  behaviorTargets: p.behaviorTargets ?? "",
  teachingMethods: p.teachingMethods ?? "",
  reinforcementStrategies: p.reinforcementStrategies ?? "",
  dataCollectionMethod: p.dataCollectionMethod ?? "",
  notes: p.notes ?? "",
  objectives: (p.objectives ?? []).map(o => ({
    objective: o.objective,
    targetBehavior: o.targetBehavior ?? "",
    masteryNotes: o.masteryNotes ?? "",
    status: o.status,
  })),
});

function PlanForm({
  form,
  onChange,
  bcbas,
}: {
  form: FormState;
  onChange: (f: FormState) => void;
  bcbas: TeamMember[];
}) {
  const set = (key: keyof FormState, value: string) => onChange({ ...form, [key]: value });

  const addObjective = () =>
    onChange({ ...form, objectives: [...form.objectives, { objective: "", targetBehavior: "", masteryNotes: "", status: "active" }] });

  const removeObjective = (i: number) =>
    onChange({ ...form, objectives: form.objectives.filter((_, idx) => idx !== i) });

  const setObjective = (i: number, key: string, value: string) =>
    onChange({
      ...form,
      objectives: form.objectives.map((o, idx) => idx === i ? { ...o, [key]: value } : o),
    });

  const inputCls = "w-full border border-border rounded-xl px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary";
  const labelCls = "block text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1";
  const textareaCls = `${inputCls} min-h-[80px] resize-y`;

  return (
    <div className="space-y-4 overflow-y-auto max-h-[70vh] pr-1">
      <div>
        <label className={labelCls}>Effective Date *</label>
        <input type="date" className={inputCls} value={form.effectiveDate} onChange={e => set("effectiveDate", e.target.value)} />
      </div>
      <div>
        <label className={labelCls}>Assigned BCBA *</label>
        <select className={inputCls} value={form.assignedBcbaId} onChange={e => set("assignedBcbaId", e.target.value)}>
          <option value="">Select a BCBA…</option>
          {bcbas.map(member => (
            <option key={member.id} value={member.id}>
              {member.firstName ? `${member.firstName}${member.lastName ? ` ${member.lastName}` : ""}` : member.email}
            </option>
          ))}
        </select>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={labelCls}>Review Date *</label>
          <input type="date" className={inputCls} value={form.reviewDate} onChange={e => set("reviewDate", e.target.value)} />
        </div>
        <div>
          <label className={labelCls}>Renewal Date *</label>
          <input type="date" className={inputCls} value={form.renewalDate} onChange={e => set("renewalDate", e.target.value)} />
        </div>
      </div>
      <div>
        <label className={labelCls}>Long-Term Goals</label>
        <textarea className={textareaCls} value={form.longTermGoals} onChange={e => set("longTermGoals", e.target.value)} placeholder="Describe long-term goals…" />
      </div>
      <div>
        <label className={labelCls}>Behavior Targets</label>
        <textarea className={textareaCls} value={form.behaviorTargets} onChange={e => set("behaviorTargets", e.target.value)} placeholder="Target behaviors to reduce or increase…" />
      </div>
      <div>
        <label className={labelCls}>Teaching Methods</label>
        <textarea className={textareaCls} value={form.teachingMethods} onChange={e => set("teachingMethods", e.target.value)} placeholder="DTT, NET, PECS, etc." />
      </div>
      <div>
        <label className={labelCls}>Reinforcement Strategies</label>
        <textarea className={textareaCls} value={form.reinforcementStrategies} onChange={e => set("reinforcementStrategies", e.target.value)} placeholder="Preferred reinforcers and schedules…" />
      </div>
      <div>
        <label className={labelCls}>Data Collection Method</label>
        <textarea className={textareaCls} value={form.dataCollectionMethod} onChange={e => set("dataCollectionMethod", e.target.value)} placeholder="Frequency, duration, percent correct, etc." />
      </div>
      <div>
        <label className={labelCls}>Additional Notes</label>
        <textarea className={inputCls} value={form.notes} onChange={e => set("notes", e.target.value)} placeholder="Any additional clinical notes…" />
      </div>

      {/* Short-term objectives */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <label className={labelCls}>Short-Term Objectives</label>
          <button type="button" onClick={addObjective} className="text-xs text-primary hover:text-primary/80 flex items-center gap-1 font-medium">
            <Plus className="w-3 h-3" /> Add
          </button>
        </div>
        {form.objectives.length === 0 ? (
          <p className="text-xs text-muted-foreground italic">No objectives added yet.</p>
        ) : (
          <div className="space-y-3">
            {form.objectives.map((o, i) => (
              <div key={i} className="rounded-xl border border-border p-3 space-y-2 bg-slate-50">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-muted-foreground">Objective {i + 1}</span>
                  <button type="button" onClick={() => removeObjective(i)} className="text-muted-foreground hover:text-destructive">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <input className={inputCls} value={o.objective} onChange={e => setObjective(i, "objective", e.target.value)} placeholder="Objective description *" />
                <input className={inputCls} value={o.targetBehavior} onChange={e => setObjective(i, "targetBehavior", e.target.value)} placeholder="Target behavior (optional)" />
                <input className={inputCls} value={o.masteryNotes} onChange={e => setObjective(i, "masteryNotes", e.target.value)} placeholder="Mastery criteria (optional)" />
                <select className={inputCls} value={o.status} onChange={e => setObjective(i, "status", e.target.value)}>
                  {OBJECTIVE_STATUSES.map(s => <option key={s} value={s}>{statusLabel(s)}</option>)}
                </select>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function ObjectiveRow({
  obj,
  canManage,
  learnerId,
  planId,
  onUpdate,
  onDelete,
}: {
  obj: TreatmentPlanObjective;
  canManage: boolean;
  learnerId: number;
  planId: number;
  onUpdate: (updated: TreatmentPlanObjective) => void;
  onDelete: (id: number) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ objective: obj.objective, targetBehavior: obj.targetBehavior ?? "", masteryNotes: obj.masteryNotes ?? "", status: obj.status });
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      const { objective: updated } = await api.treatmentPlans.objectives.update(learnerId, planId, obj.id, {
        objective: form.objective,
        targetBehavior: form.targetBehavior || null,
        masteryNotes: form.masteryNotes || null,
        status: form.status,
      });
      onUpdate(updated);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  const inputCls = "w-full border border-border rounded-lg px-2.5 py-1.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary";

  if (editing) {
    return (
      <div className="rounded-xl border border-primary/30 p-3 space-y-2 bg-primary/5">
        <input className={inputCls} value={form.objective} onChange={e => setForm(f => ({ ...f, objective: e.target.value }))} placeholder="Objective *" />
        <input className={inputCls} value={form.targetBehavior} onChange={e => setForm(f => ({ ...f, targetBehavior: e.target.value }))} placeholder="Target behavior" />
        <input className={inputCls} value={form.masteryNotes} onChange={e => setForm(f => ({ ...f, masteryNotes: e.target.value }))} placeholder="Mastery criteria" />
        <select className={inputCls} value={form.status} onChange={e => setForm(f => ({ ...f, status: e.target.value }))}>
          {OBJECTIVE_STATUSES.map(s => <option key={s} value={s}>{statusLabel(s)}</option>)}
        </select>
        <div className="flex gap-2 justify-end">
          <Button variant="outline" size="sm" className="rounded-lg" onClick={() => setEditing(false)}>Cancel</Button>
          <Button size="sm" className="rounded-lg bg-primary text-white" onClick={save} disabled={saving || !form.objective.trim()}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-start gap-3 py-2.5 group">
      <span className="mt-0.5 shrink-0">{statusIcon(obj.status)}</span>
      <div className="flex-1 min-w-0">
        <p className={`text-sm font-medium leading-snug ${obj.status === "discontinued" ? "line-through text-muted-foreground" : "text-foreground"}`}>{obj.objective}</p>
        {obj.targetBehavior && <p className="text-xs text-muted-foreground mt-0.5">Target: {obj.targetBehavior}</p>}
        {obj.masteryNotes && <p className="text-xs text-muted-foreground">Mastery: {obj.masteryNotes}</p>}
        <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground/70">{statusLabel(obj.status)}</span>
      </div>
      {canManage && (
        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
          <button onClick={() => setEditing(true)} className="p-1 rounded text-muted-foreground hover:text-primary">
            <Pencil className="w-3.5 h-3.5" />
          </button>
          <button onClick={() => onDelete(obj.id)} className="p-1 rounded text-muted-foreground hover:text-destructive">
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

export function TreatmentPlanTab({ learnerId, learnerName }: Props) {
  const { user } = useAuth();
  const canManage = canManageClinicalWorkflows(user?.role);

  const [plans, setPlans] = useState<TreatmentPlan[]>([]);
  const [activePlan, setActivePlan] = useState<TreatmentPlan | null>(null);
  const selectedPlanIdRef = useRef<number | null>(null);
  const [bcbas, setBcbas] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedVersions, setExpandedVersions] = useState(false);

  // Dialog state
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<TreatmentPlan | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm());
  const [saving, setSaving] = useState(false);

  // Objective inline add
  const [addingObjective, setAddingObjective] = useState(false);
  const [newObjForm, setNewObjForm] = useState({ objective: "", targetBehavior: "", masteryNotes: "", status: "active" });
  const [savingObj, setSavingObj] = useState(false);

  // Delete plan
  const [deletePlanId, setDeletePlanId] = useState<number | null>(null);

  // Delete objective
  const [deleteObjId, setDeleteObjId] = useState<number | null>(null);

  // Export
  const [exporting, setExporting] = useState(false);
  const [transitioning, setTransitioning] = useState(false);
  const [signatureOpen, setSignatureOpen] = useState(false);
  const [signature, setSignature] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [{ plans: all }, team] = await Promise.all([
        api.treatmentPlans.list(learnerId),
        api.team.list(),
      ]);
      setPlans(all);
      setBcbas(team.members.filter(member => member.role === "bcba"));
      const selected = all.find(p => p.id === selectedPlanIdRef.current)
        ?? all.find(p => p.status === "draft")
        ?? all.find(p => p.status === "ready_for_review")
        ?? all.find(p => p.status === "approved")
        ?? all[0];
      if (selected) {
        const { plan: full } = await api.treatmentPlans.get(learnerId, selected.id);
        selectedPlanIdRef.current = full.id;
        setActivePlan(full);
      } else {
        selectedPlanIdRef.current = null;
        setActivePlan(null);
      }
    } finally {
      setLoading(false);
    }
  }, [learnerId]);

  useEffect(() => { load(); }, [load]);

  const openCreate = () => {
    setEditingPlan(null);
    setForm(emptyForm());
    setDialogOpen(true);
  };

  const openEdit = async (plan: TreatmentPlan) => {
    const { plan: full } = await api.treatmentPlans.get(learnerId, plan.id);
    setEditingPlan(full);
    setForm(planToForm(full));
    setDialogOpen(true);
  };

  const savePlan = async () => {
    if (!form.effectiveDate || !form.assignedBcbaId || !form.reviewDate || !form.renewalDate) return;
    setSaving(true);
    try {
      const payload: TreatmentPlanInput = {
        effectiveDate: form.effectiveDate,
        assignedBcbaId: form.assignedBcbaId,
        reviewDate: form.reviewDate,
        renewalDate: form.renewalDate,
        longTermGoals: form.longTermGoals || null,
        behaviorTargets: form.behaviorTargets || null,
        teachingMethods: form.teachingMethods || null,
        reinforcementStrategies: form.reinforcementStrategies || null,
        dataCollectionMethod: form.dataCollectionMethod || null,
        notes: form.notes || null,
        objectives: form.objectives
          .filter(o => o.objective.trim())
          .map((o, i) => ({
            objective: o.objective,
            targetBehavior: o.targetBehavior || null,
            masteryNotes: o.masteryNotes || null,
            status: o.status,
            sortOrder: i,
          })),
      };

      if (editingPlan) {
        await api.treatmentPlans.update(learnerId, editingPlan.id, payload);
      } else {
        const { plan } = await api.treatmentPlans.create(learnerId, { ...payload, status: "draft" });
        selectedPlanIdRef.current = plan.id;
      }

      setDialogOpen(false);
      load();
    } finally {
      setSaving(false);
    }
  };

  const selectVersion = async (plan: TreatmentPlan) => {
    setLoading(true);
    try {
      const { plan: full } = await api.treatmentPlans.get(learnerId, plan.id);
      selectedPlanIdRef.current = full.id;
      setActivePlan(full);
    } finally {
      setLoading(false);
    }
  };

  const submitForReview = async () => {
    if (!activePlan) return;
    setTransitioning(true);
    try {
      const { plan } = await api.treatmentPlans.submit(learnerId, activePlan.id);
      setActivePlan(plan);
      await load();
    } finally {
      setTransitioning(false);
    }
  };

  const approvePlan = async () => {
    if (!activePlan || !signature.trim()) return;
    setTransitioning(true);
    try {
      const { plan } = await api.treatmentPlans.approve(learnerId, activePlan.id, signature.trim());
      setActivePlan(plan);
      setSignature("");
      setSignatureOpen(false);
      await load();
    } finally {
      setTransitioning(false);
    }
  };

  const confirmDelete = async () => {
    if (deletePlanId === null) return;
    await api.treatmentPlans.delete(learnerId, deletePlanId).catch(() => {});
    setDeletePlanId(null);
    load();
  };

  const addObjectiveInline = async () => {
    if (!activePlan || !newObjForm.objective.trim()) return;
    setSavingObj(true);
    try {
      const { objective } = await api.treatmentPlans.objectives.add(learnerId, activePlan.id, {
        objective: newObjForm.objective,
        targetBehavior: newObjForm.targetBehavior || null,
        masteryNotes: newObjForm.masteryNotes || null,
        status: newObjForm.status,
        sortOrder: (activePlan.objectives?.length ?? 0),
      });
      setActivePlan(prev => prev ? { ...prev, objectives: [...(prev.objectives ?? []), objective] } : prev);
      setNewObjForm({ objective: "", targetBehavior: "", masteryNotes: "", status: "active" });
      setAddingObjective(false);
    } finally {
      setSavingObj(false);
    }
  };

  const handleObjectiveUpdate = (updated: TreatmentPlanObjective) => {
    setActivePlan(prev =>
      prev ? { ...prev, objectives: (prev.objectives ?? []).map(o => o.id === updated.id ? updated : o) } : prev
    );
  };

  const handleObjectiveDelete = async (objId: number) => {
    if (!activePlan) return;
    setDeleteObjId(objId);
  };

  const confirmDeleteObjective = async () => {
    if (deleteObjId === null || !activePlan) return;
    await api.treatmentPlans.objectives.delete(learnerId, activePlan.id, deleteObjId).catch(() => {});
    setActivePlan(prev =>
      prev ? { ...prev, objectives: (prev.objectives ?? []).filter(o => o.id !== deleteObjId) } : prev
    );
    setDeleteObjId(null);
  };

  const exportPDF = async () => {
    if (!activePlan) return;
    setExporting(true);
    try {
      const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      const pageW = doc.internal.pageSize.getWidth();
      const margin = 16;
      let y = margin;

      // Header
      doc.setFontSize(18);
      doc.setTextColor(30, 41, 59);
      doc.text("Treatment Plan", margin, y);
      y += 8;

      doc.setFontSize(12);
      doc.setTextColor(100, 116, 139);
      doc.text(`Learner: ${learnerName}`, margin, y);
      y += 6;
      doc.text(`Version ${activePlan.version}  |  Effective: ${format(new Date(activePlan.effectiveDate + "T00:00:00"), "MMMM d, yyyy")}`, margin, y);
      y += 6;
      doc.text(`Status: ${planStatusLabel(activePlan.status)}  |  Assigned BCBA: ${activePlan.assignedBcbaName ?? "Not assigned"}`, margin, y);
      y += 6;
      if (activePlan.reviewDate || activePlan.renewalDate) {
        doc.text(`Review: ${activePlan.reviewDate ?? "—"}  |  Renewal: ${activePlan.renewalDate ?? "—"}`, margin, y);
        y += 6;
      }
      if (activePlan.approvedAt) {
        doc.text(`Approved by ${activePlan.approvedByName ?? "BCBA"} on ${format(new Date(activePlan.approvedAt), "MMMM d, yyyy")}`, margin, y);
        y += 6;
        doc.text(`Electronic signature: ${activePlan.signature ?? "Recorded electronically"}`, margin, y);
        y += 6;
      }
      doc.text(`Generated: ${format(new Date(), "MMMM d, yyyy")}`, margin, y);
      y += 4;

      // Divider
      doc.setDrawColor(226, 232, 240);
      doc.line(margin, y, pageW - margin, y);
      y += 8;

      const section = (title: string, content: string | null | undefined) => {
        if (!content) return;
        if (y > 260) { doc.addPage(); y = margin; }
        doc.setFontSize(10);
        doc.setTextColor(71, 85, 105);
        doc.setFont("helvetica", "bold");
        doc.text(title.toUpperCase(), margin, y);
        y += 5;
        doc.setFont("helvetica", "normal");
        doc.setFontSize(10);
        doc.setTextColor(30, 41, 59);
        const lines = doc.splitTextToSize(content, pageW - margin * 2);
        doc.text(lines, margin, y);
        y += lines.length * 5 + 6;
      };

      section("Long-Term Goals", activePlan.longTermGoals);
      section("Behavior Targets", activePlan.behaviorTargets);
      section("Teaching Methods", activePlan.teachingMethods);
      section("Reinforcement Strategies", activePlan.reinforcementStrategies);
      section("Data Collection Method", activePlan.dataCollectionMethod);
      section("Additional Notes", activePlan.notes);

      // Objectives table
      const objectives = activePlan.objectives ?? [];
      if (objectives.length > 0) {
        if (y > 240) { doc.addPage(); y = margin; }
        doc.setFontSize(10);
        doc.setFont("helvetica", "bold");
        doc.setTextColor(71, 85, 105);
        doc.text("SHORT-TERM OBJECTIVES", margin, y);
        y += 5;

        autoTable(doc, {
          startY: y,
          margin: { left: margin, right: margin },
          head: [["Objective", "Target Behavior", "Mastery Criteria", "Status"]],
          body: objectives.map(o => [
            o.objective,
            o.targetBehavior ?? "",
            o.masteryNotes ?? "",
            statusLabel(o.status),
          ]),
          styles: { fontSize: 9, cellPadding: 3 },
          headStyles: { fillColor: [99, 102, 241], textColor: 255 },
          alternateRowStyles: { fillColor: [248, 250, 252] },
        });
      }

      const safeName = learnerName.replace(/[^a-z0-9]/gi, "_").toLowerCase();
      doc.save(`treatment_plan_${safeName}_v${activePlan.version}.pdf`);
    } finally {
      setExporting(false);
    }
  };

  const historicalPlans = plans.filter(p => p.id !== activePlan?.id);
  const isDraft = activePlan?.status === "draft";
  const isAssignedBcba = !!activePlan && activePlan.assignedBcbaId === user?.id;

  if (loading) {
    return (
      <div className="space-y-3">
        {[1, 2].map(i => <div key={i} className="h-28 bg-white rounded-xl border animate-pulse" />)}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Active plan header */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="font-semibold text-foreground">Treatment Plan</h3>
          {activePlan && (
            <p className="text-xs text-muted-foreground mt-0.5">
              Version {activePlan.version} · Effective {format(new Date(activePlan.effectiveDate + "T00:00:00"), "MMM d, yyyy")}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {activePlan && (
            <Button
              variant="outline" size="sm" className="rounded-xl gap-1.5"
              onClick={exportPDF} disabled={exporting}
            >
              <FileDown className="w-4 h-4" />
              {exporting ? "Generating…" : "Export PDF"}
            </Button>
          )}
          {canManage && (
            <Button className="bg-primary text-white rounded-xl gap-1.5" size="sm" onClick={openCreate}>
              <Plus className="w-4 h-4" /> New Version
            </Button>
          )}
        </div>
      </div>

      {/* No plan state */}
      {!activePlan && (
        <div className="text-center py-16 bg-white rounded-2xl border border-dashed border-border">
          <ClipboardList className="w-10 h-10 text-muted-foreground/40 mx-auto mb-3" />
          <p className="font-medium text-muted-foreground">No treatment plan yet</p>
          <p className="text-sm text-muted-foreground/70 mt-1">BCBAs can create a plan to document goals and strategies.</p>
          {canManage && (
            <Button className="mt-5 bg-primary text-white rounded-xl gap-2" onClick={openCreate}>
              <Plus className="w-4 h-4" /> Create Treatment Plan
            </Button>
          )}
        </div>
      )}

      {/* Active plan card */}
      {activePlan && (
        <div className="bg-white rounded-2xl border border-border divide-y divide-border">
          {/* Plan header */}
          <div className="flex items-center justify-between p-5">
            <div className="flex items-center gap-2">
              <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${planStatusBadge(activePlan.status)}`}>
                {planStatusLabel(activePlan.status)}
              </span>
              <span className="text-sm text-muted-foreground">Version {activePlan.version}</span>
            </div>
            <div className="flex items-center gap-2">
              {canManage && isDraft && (
                <Button size="sm" variant="outline" className="h-8 rounded-lg gap-1.5" onClick={submitForReview} disabled={transitioning}>
                  <Send className="w-3.5 h-3.5" /> Submit for review
                </Button>
              )}
              {activePlan.status === "ready_for_review" && isAssignedBcba && (
                <Button size="sm" className="h-8 rounded-lg gap-1.5 bg-emerald-600 text-white hover:bg-emerald-700" onClick={() => setSignatureOpen(true)}>
                  <ShieldCheck className="w-3.5 h-3.5" /> Approve
                </Button>
              )}
            {canManage && isDraft && (
              <div className="flex items-center gap-1">
                <Button variant="ghost" size="sm" className="h-8 px-2 rounded-lg text-muted-foreground hover:text-primary" onClick={() => openEdit(activePlan)}>
                  <Pencil className="w-3.5 h-3.5" />
                </Button>
                <Button variant="ghost" size="sm" className="h-8 px-2 rounded-lg text-muted-foreground hover:text-destructive" onClick={() => setDeletePlanId(activePlan.id)}>
                  <Trash2 className="w-3.5 h-3.5" />
                </Button>
              </div>
            )}
            </div>
          </div>

          <div className="grid gap-3 px-5 py-4 text-sm sm:grid-cols-3">
            <div><p className="text-xs font-semibold text-muted-foreground uppercase">Assigned BCBA</p><p>{activePlan.assignedBcbaName ?? "—"}</p></div>
            <div><p className="text-xs font-semibold text-muted-foreground uppercase">Review date</p><p>{activePlan.reviewDate ? format(new Date(`${activePlan.reviewDate}T00:00:00`), "MMM d, yyyy") : "—"}</p></div>
            <div><p className="text-xs font-semibold text-muted-foreground uppercase">Renewal date</p><p>{activePlan.renewalDate ? format(new Date(`${activePlan.renewalDate}T00:00:00`), "MMM d, yyyy") : "—"}</p></div>
            {activePlan.approvedAt && (
              <div className="sm:col-span-3 rounded-xl bg-emerald-50 border border-emerald-200 p-3">
                <p className="font-medium text-emerald-800">Approved by {activePlan.approvedByName ?? "BCBA"} on {format(new Date(activePlan.approvedAt), "MMM d, yyyy")}</p>
                <p className="text-xs text-emerald-700 mt-1">Electronic signature: {activePlan.signature ?? "Recorded"}</p>
              </div>
            )}
          </div>

          {/* Fields */}
          {[
            { label: "Long-Term Goals", value: activePlan.longTermGoals },
            { label: "Behavior Targets", value: activePlan.behaviorTargets },
            { label: "Teaching Methods", value: activePlan.teachingMethods },
            { label: "Reinforcement Strategies", value: activePlan.reinforcementStrategies },
            { label: "Data Collection Method", value: activePlan.dataCollectionMethod },
            { label: "Notes", value: activePlan.notes },
          ].filter(f => f.value).map(f => (
            <div key={f.label} className="px-5 py-4">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1">{f.label}</p>
              <p className="text-sm text-foreground whitespace-pre-wrap leading-relaxed">{f.value}</p>
            </div>
          ))}

          {/* Objectives */}
          <div className="px-5 py-4">
            <div className="flex items-center justify-between mb-3">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                Short-Term Objectives ({activePlan.objectives?.length ?? 0})
              </p>
              {canManage && isDraft && !addingObjective && (
                <button onClick={() => setAddingObjective(true)} className="text-xs text-primary hover:text-primary/80 flex items-center gap-1 font-medium">
                  <Plus className="w-3 h-3" /> Add
                </button>
              )}
            </div>

            {(activePlan.objectives?.length ?? 0) === 0 && !addingObjective && (
              <p className="text-sm text-muted-foreground italic">No short-term objectives recorded.</p>
            )}

            <div className="divide-y divide-border">
              {(activePlan.objectives ?? []).map(obj => (
                <ObjectiveRow
                  key={obj.id}
                  obj={obj}
                  canManage={canManage && isDraft}
                  learnerId={learnerId}
                  planId={activePlan.id}
                  onUpdate={handleObjectiveUpdate}
                  onDelete={handleObjectiveDelete}
                />
              ))}
            </div>

            {/* Inline add objective form */}
            {addingObjective && (
              <div className="mt-3 rounded-xl border border-primary/30 p-3 space-y-2 bg-primary/5">
                <input
                  className="w-full border border-border rounded-lg px-2.5 py-1.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/30"
                  value={newObjForm.objective}
                  onChange={e => setNewObjForm(f => ({ ...f, objective: e.target.value }))}
                  placeholder="Objective *"
                  autoFocus
                />
                <input
                  className="w-full border border-border rounded-lg px-2.5 py-1.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/30"
                  value={newObjForm.targetBehavior}
                  onChange={e => setNewObjForm(f => ({ ...f, targetBehavior: e.target.value }))}
                  placeholder="Target behavior (optional)"
                />
                <input
                  className="w-full border border-border rounded-lg px-2.5 py-1.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/30"
                  value={newObjForm.masteryNotes}
                  onChange={e => setNewObjForm(f => ({ ...f, masteryNotes: e.target.value }))}
                  placeholder="Mastery criteria (optional)"
                />
                <div className="flex gap-2 justify-end">
                  <Button variant="outline" size="sm" className="rounded-lg" onClick={() => { setAddingObjective(false); setNewObjForm({ objective: "", targetBehavior: "", masteryNotes: "", status: "active" }); }}>
                    Cancel
                  </Button>
                  <Button size="sm" className="rounded-lg bg-primary text-white" onClick={addObjectiveInline} disabled={savingObj || !newObjForm.objective.trim()}>
                    {savingObj ? "Saving…" : "Add"}
                  </Button>
                </div>
              </div>
            )}
          </div>

          {(activePlan.events?.length ?? 0) > 0 && (
            <div className="px-5 py-4">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3 flex items-center gap-1.5">
                <History className="w-3.5 h-3.5" /> Event history
              </p>
              <div className="space-y-2">
                {activePlan.events!.map(event => (
                  <div key={event.id} className="flex items-start justify-between gap-4 text-xs">
                    <div>
                      <span className="font-medium text-foreground">{event.eventType.replace(/_/g, " ")}</span>
                      {event.actorName && <span className="text-muted-foreground"> by {event.actorName}</span>}
                    </div>
                    <time className="text-muted-foreground shrink-0">{format(new Date(event.createdAt), "MMM d, yyyy, h:mm a")}</time>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Full version history */}
      {historicalPlans.length > 0 && (
        <div>
          <button
            onClick={() => setExpandedVersions(v => !v)}
            className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground font-medium"
          >
            {expandedVersions ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            {historicalPlans.length} other version{historicalPlans.length !== 1 ? "s" : ""} — full history
          </button>

          {expandedVersions && (
            <div className="mt-3 space-y-2">
              {historicalPlans.map(p => (
                <button type="button" key={p.id} onClick={() => selectVersion(p)} className="w-full text-left bg-white rounded-xl border border-border p-4 hover:border-primary/40">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${planStatusBadge(p.status)}`}>
                           {planStatusLabel(p.status)}
                        </span>
                        <span className="text-sm font-medium text-foreground">Version {p.version}</span>
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Effective {format(new Date(p.effectiveDate + "T00:00:00"), "MMM d, yyyy")}
                        {" · Created "}{format(new Date(p.createdAt), "MMM d, yyyy")}
                      </p>
                    </div>
                    <span className="text-xs text-primary">View full version →</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Create/Edit plan dialog */}
      <Dialog open={dialogOpen} onOpenChange={o => !saving && setDialogOpen(o)}>
        <DialogContent className="sm:max-w-xl rounded-2xl">
          <DialogHeader>
            <DialogTitle>{editingPlan ? `Edit Treatment Plan (v${editingPlan.version})` : "New Treatment Plan"}</DialogTitle>
          </DialogHeader>
          <PlanForm form={form} onChange={setForm} bcbas={bcbas} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)} className="rounded-xl" disabled={saving}>Cancel</Button>
            <Button onClick={savePlan} disabled={saving || !form.effectiveDate || !form.assignedBcbaId || !form.reviewDate || !form.renewalDate} className="bg-primary text-white rounded-xl">
              {saving ? "Saving…" : editingPlan ? "Save Changes" : "Create Draft"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={signatureOpen} onOpenChange={o => !transitioning && setSignatureOpen(o)}>
        <DialogContent className="sm:max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle>Approve treatment plan</DialogTitle>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <label className="text-sm font-medium">Electronic signature *</label>
            <input
              value={signature}
              onChange={e => setSignature(e.target.value)}
              placeholder="Type your full legal name"
              className="w-full border border-border rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
              autoFocus
            />
            <p className="text-xs text-muted-foreground">By approving, you attest that you reviewed this version and adopt the typed name as your electronic signature.</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSignatureOpen(false)} disabled={transitioning} className="rounded-xl">Cancel</Button>
            <Button onClick={approvePlan} disabled={transitioning || !signature.trim()} className="rounded-xl bg-emerald-600 text-white hover:bg-emerald-700">
              {transitioning ? "Approving…" : "Sign & approve"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Discard draft confirm */}
      <AlertDialog open={deletePlanId !== null} onOpenChange={o => !o && setDeletePlanId(null)}>
        <AlertDialogContent className="rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Discard this draft?</AlertDialogTitle>
            <AlertDialogDescription>
              The draft will be closed and kept in treatment-plan history for audit purposes. It cannot be edited afterward.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-xl">Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete} className="bg-destructive text-white rounded-xl">Discard draft</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete objective confirm */}
      <AlertDialog open={deleteObjId !== null} onOpenChange={o => !o && setDeleteObjId(null)}>
        <AlertDialogContent className="rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this objective?</AlertDialogTitle>
            <AlertDialogDescription>This action cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-xl">Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDeleteObjective} className="bg-destructive text-white rounded-xl">Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
