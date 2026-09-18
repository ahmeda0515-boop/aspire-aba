import { useState, useMemo, useCallback } from "react";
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
import { api, type ProgramTemplate, type Learner } from "@/lib/api";
import { useAuth } from "@/lib/useAuth";
import {
  Search, Plus, BookOpen, UserPlus, ChevronRight,
  X, Loader2, CheckCircle2, Pencil, Star, BookMarked,
} from "lucide-react";

/* ─── Curriculum definitions ──────────────────────────────── */
type Curriculum = {
  id: string;
  label: string;
  description: string;
  color: string;       // tailwind bg for sidebar highlight
  badge: string;       // tailwind classes for program badge
  icon: string;        // emoji shorthand
};

const CURRICULA: Curriculum[] = [
  {
    id: "all",
    label: "All Programs",
    description: "Every program across all curricula",
    color: "bg-slate-100",
    badge: "bg-slate-100 text-slate-700",
    icon: "📚",
  },
  {
    id: "VB-MAPP",
    label: "VB-MAPP",
    description: "Verbal Behavior Milestones Assessment & Placement Program",
    color: "bg-blue-50",
    badge: "bg-blue-100 text-blue-800",
    icon: "🗣️",
  },
  {
    id: "EIBI",
    label: "EIBI Foundational",
    description: "Early Intensive Behavioral Intervention — foundational skills",
    color: "bg-emerald-50",
    badge: "bg-emerald-100 text-emerald-800",
    icon: "🌱",
  },
  {
    id: "ABLLS-R",
    label: "ABLLS-R",
    description: "Assessment of Basic Language and Learning Skills — Revised",
    color: "bg-violet-50",
    badge: "bg-violet-100 text-violet-800",
    icon: "📝",
  },
  {
    id: "AFLS",
    label: "AFLS",
    description: "Assessment of Functional Living Skills",
    color: "bg-amber-50",
    badge: "bg-amber-100 text-amber-800",
    icon: "🏠",
  },
  {
    id: "Life Skills",
    label: "Life Skills",
    description: "Behavior intervention, self-regulation, and daily living skills",
    color: "bg-rose-50",
    badge: "bg-rose-100 text-rose-800",
    icon: "💡",
  },
  {
    id: "Custom",
    label: "Clinic Custom",
    description: "Programs created by your clinic team",
    color: "bg-slate-50",
    badge: "bg-slate-100 text-slate-700",
    icon: "🏥",
  },
];

const METHOD_BADGE: Record<string, string> = {
  DTT:     "bg-blue-100 text-blue-700 border-blue-200",
  NET:     "bg-green-100 text-green-700 border-green-200",
  "DTT/NET": "bg-purple-100 text-purple-700 border-purple-200",
  Other:   "bg-slate-100 text-slate-600 border-slate-200",
};

const METHODS = ["DTT", "NET", "DTT/NET", "Other"];

const CATEGORIES = [
  { value: "communication", label: "Communication & Language" },
  { value: "motor",         label: "Motor Skills" },
  { value: "self_care",     label: "Self-Care & Daily Living" },
  { value: "social",        label: "Social & Play" },
  { value: "emotional_regulation", label: "Emotional Regulation" },
  { value: "academic",      label: "Academic & Cognitive" },
  { value: "behavior",      label: "Behavior Intervention" },
  { value: "other",         label: "Other" },
];

/* ─── Component ───────────────────────────────────────────── */
export default function CurriculumLibraryPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const isPrivileged = user?.role === "bcba" || user?.role === "admin";

  // Curriculum navigation
  const [activeCurriculum, setActiveCurriculum] = useState("all");
  const [search, setSearch] = useState("");

  // Program detail panel
  const [detailProgram, setDetailProgram] = useState<ProgramTemplate | null>(null);

  // Add-to-learner modal
  const [assignProgram, setAssignProgram] = useState<ProgramTemplate | null>(null);
  const [selectedLearnerId, setSelectedLearnerId] = useState<string>("");
  const [assignSuccess, setAssignSuccess] = useState(false);

  // Edit/create dialog
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<ProgramTemplate | null>(null);
  const [editForm, setEditForm] = useState({
    name: "", category: "communication", method: "DTT", description: "", notes: "", curriculum: "Custom", skillArea: "",
  });

  /* ─── Data ─── */
  const { data: templates = [], isLoading } = useQuery<ProgramTemplate[]>({
    queryKey: ["program-templates"],
    queryFn: () => api.programTemplates.list(),
  });

  const { data: learnersData } = useQuery<{ learners: Learner[] }>({
    queryKey: ["learners"],
    queryFn: () => api.learners.list(),
  });
  const learners = learnersData?.learners ?? [];

  const assignMutation = useMutation({
    mutationFn: ({ templateId, learnerId }: { templateId: number; learnerId: number }) =>
      api.programTemplates.assignToLearner(templateId, learnerId),
    onSuccess: () => {
      setAssignSuccess(true);
      setTimeout(() => {
        setAssignProgram(null);
        setAssignSuccess(false);
        setSelectedLearnerId("");
      }, 1800);
    },
  });

  const createMutation = useMutation({
    mutationFn: (data: Partial<ProgramTemplate>) => api.programTemplates.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["program-templates"] });
      setEditDialogOpen(false);
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: number; data: Partial<ProgramTemplate> }) =>
      api.programTemplates.update(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["program-templates"] });
      setEditDialogOpen(false);
      setDetailProgram(null);
    },
  });

  /* ─── Filtered + grouped ─── */
  const filtered = useMemo(() => {
    let list = templates;

    if (activeCurriculum !== "all") {
      if (activeCurriculum === "Custom") {
        list = list.filter((t) => !t.isBuiltIn);
      } else {
        list = list.filter((t) => t.curriculum === activeCurriculum);
      }
    }

    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter(
        (t) =>
          t.name.toLowerCase().includes(q) ||
          (t.description ?? "").toLowerCase().includes(q) ||
          (t.skillArea ?? "").toLowerCase().includes(q) ||
          (t.targetBehavior ?? "").toLowerCase().includes(q)
      );
    }
    return list;
  }, [templates, activeCurriculum, search]);

  const grouped = useMemo(() => {
    const map: Record<string, ProgramTemplate[]> = {};
    for (const t of filtered) {
      const key = t.skillArea ?? t.curriculum ?? "Other";
      (map[key] ??= []).push(t);
    }
    return map;
  }, [filtered]);

  const curriculumCounts = useMemo(() => {
    const counts: Record<string, number> = { all: templates.length };
    for (const t of templates) {
      if (t.curriculum) counts[t.curriculum] = (counts[t.curriculum] ?? 0) + 1;
      if (!t.isBuiltIn) counts["Custom"] = (counts["Custom"] ?? 0) + 1;
    }
    return counts;
  }, [templates]);

  /* ─── Helpers ─── */
  const activeCurriculumDef = CURRICULA.find((c) => c.id === activeCurriculum) ?? CURRICULA[0];

  const openAssign = useCallback((t: ProgramTemplate, e: React.MouseEvent) => {
    e.stopPropagation();
    setAssignProgram(t);
    setSelectedLearnerId("");
    setAssignSuccess(false);
  }, []);

  const openEdit = useCallback((t: ProgramTemplate, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingTemplate(t);
    setEditForm({
      name: t.name,
      category: t.category,
      method: t.method,
      description: t.description,
      notes: t.notes ?? "",
      curriculum: t.curriculum ?? "Custom",
      skillArea: t.skillArea ?? "",
    });
    setEditDialogOpen(true);
  }, []);

  const openNew = () => {
    setEditingTemplate(null);
    setEditForm({ name: "", category: "communication", method: "DTT", description: "", notes: "", curriculum: "Custom", skillArea: "" });
    setEditDialogOpen(true);
  };

  const handleSave = () => {
    if (!editForm.name.trim()) return;
    const payload = {
      name: editForm.name.trim(),
      category: editForm.category,
      method: editForm.method,
      description: editForm.description.trim(),
      notes: editForm.notes.trim() || null,
      curriculum: editForm.curriculum || null,
      skillArea: editForm.skillArea.trim() || null,
    };
    if (editingTemplate) {
      updateMutation.mutate({ id: editingTemplate.id, data: payload });
    } else {
      createMutation.mutate(payload);
    }
  };

  const isPending = createMutation.isPending || updateMutation.isPending;

  /* ─── Skill-area section colors ─── */
  const sectionColors = [
    "border-l-blue-400", "border-l-emerald-400", "border-l-violet-400",
    "border-l-amber-400", "border-l-rose-400", "border-l-teal-400",
    "border-l-orange-400", "border-l-indigo-400",
  ];
  const sectionKeys = Object.keys(grouped);

  return (
    <AppLayout title="Curriculum Library">
      <div className="flex flex-col lg:flex-row gap-0 -mx-4 md:-mx-6 lg:-mx-8 min-h-[calc(100vh-80px)]">

        {/* ── Sidebar ── */}
        <aside className="lg:w-64 xl:w-72 shrink-0 border-b lg:border-b-0 lg:border-r border-border bg-slate-50/80">
          <div className="p-4 lg:p-5 lg:pt-6">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <BookMarked className="w-4 h-4 text-primary" />
                <p className="text-sm font-semibold text-foreground">Curricula</p>
              </div>
              {isPrivileged && (
                <button
                  type="button"
                  onClick={openNew}
                  className="flex items-center gap-1 text-xs text-primary hover:bg-primary/10 px-2 py-1 rounded-lg transition-colors font-medium"
                >
                  <Plus className="w-3.5 h-3.5" /> Add
                </button>
              )}
            </div>

            {/* Mobile: horizontal scroll; Desktop: vertical list */}
            <div className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-x-visible pb-2 lg:pb-0">
              {CURRICULA.map((c) => {
                const count = curriculumCounts[c.id] ?? 0;
                const active = activeCurriculum === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => { setActiveCurriculum(c.id); setSearch(""); }}
                    className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-left transition-all shrink-0 lg:shrink
                      ${active
                        ? "bg-primary text-white shadow-sm"
                        : "hover:bg-white hover:shadow-sm text-foreground"}`}
                  >
                    <span className="text-base leading-none">{c.icon}</span>
                    <div className="flex-1 min-w-0">
                      <p className={`text-sm font-semibold truncate ${active ? "text-white" : ""}`}>{c.label}</p>
                      {count > 0 && (
                        <p className={`text-[10px] mt-0.5 ${active ? "text-white/70" : "text-muted-foreground"}`}>
                          {count} program{count !== 1 ? "s" : ""}
                        </p>
                      )}
                    </div>
                    {active && <ChevronRight className="w-3.5 h-3.5 text-white/70 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        </aside>

        {/* ── Main content ── */}
        <main className="flex-1 min-w-0 p-4 md:p-6 lg:p-8">
          {/* Header + search */}
          <div className="flex flex-col sm:flex-row gap-3 mb-5">
            <div className="flex-1">
              <h2 className="text-lg font-bold text-foreground">{activeCurriculumDef.label}</h2>
              <p className="text-xs text-muted-foreground mt-0.5">{activeCurriculumDef.description}</p>
            </div>
            <div className="relative sm:w-64">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search programs…"
                className="pl-9 rounded-xl"
              />
            </div>
          </div>

          {/* Content */}
          {isLoading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
              {[1,2,3,4,5,6].map((i) => (
                <div key={i} className="h-40 bg-white rounded-2xl border animate-pulse" />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="text-center py-24 bg-white rounded-2xl border border-dashed border-border">
              <BookOpen className="w-12 h-12 text-muted-foreground/30 mx-auto mb-3" />
              <p className="font-semibold text-foreground">No programs found</p>
              <p className="text-sm text-muted-foreground mt-1">
                {search ? "Try a different search term." : "No programs in this curriculum yet."}
              </p>
              {isPrivileged && (
                <Button onClick={openNew} className="mt-4" size="sm">
                  <Plus className="w-4 h-4 mr-1" /> Add Custom Program
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-8">
              {sectionKeys.sort().map((section, si) => (
                <section key={section}>
                  <div className={`flex items-center gap-2.5 mb-3 pl-3 border-l-4 ${sectionColors[si % sectionColors.length]}`}>
                    <h3 className="text-sm font-bold text-foreground">{section}</h3>
                    <span className="text-xs text-muted-foreground">({grouped[section].length})</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                    {grouped[section].map((t) => (
                      <ProgramCard
                        key={t.id}
                        template={t}
                        curriculumBadge={CURRICULA.find((c) => c.id === t.curriculum)?.badge}
                        isPrivileged={isPrivileged}
                        onDetail={() => setDetailProgram(t)}
                        onAssign={(e) => openAssign(t, e)}
                        onEdit={(e) => openEdit(t, e)}
                      />
                    ))}
                  </div>
                </section>
              ))}

              <p className="text-xs text-muted-foreground text-center pt-2">
                {filtered.length} program{filtered.length !== 1 ? "s" : ""}
                {activeCurriculum !== "all" && ` in ${activeCurriculumDef.label}`}
              </p>
            </div>
          )}
        </main>
      </div>

      {/* ── Program Detail Slide Panel ── */}
      {detailProgram && (
        <div className="fixed inset-0 z-40 flex justify-end" onClick={() => setDetailProgram(null)}>
          <div className="absolute inset-0 bg-black/30 backdrop-blur-sm" />
          <div
            className="relative w-full max-w-lg bg-white h-full overflow-y-auto shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 bg-white border-b border-border px-6 py-4 flex items-start justify-between gap-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap mb-1">
                  {detailProgram.curriculum && (
                    <span className={`text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full
                      ${CURRICULA.find((c) => c.id === detailProgram.curriculum)?.badge ?? "bg-slate-100 text-slate-600"}`}>
                      {detailProgram.curriculum}
                    </span>
                  )}
                  {detailProgram.skillArea && (
                    <span className="text-[10px] text-muted-foreground font-medium">{detailProgram.skillArea}</span>
                  )}
                  <span className={`text-[10px] font-bold border px-1.5 py-0.5 rounded ${METHOD_BADGE[detailProgram.method] ?? METHOD_BADGE.Other}`}>
                    {detailProgram.method}
                  </span>
                </div>
                <h2 className="text-base font-bold text-foreground leading-tight">{detailProgram.name}</h2>
              </div>
              <button type="button" onClick={() => setDetailProgram(null)} className="p-1 hover:bg-slate-100 rounded-lg">
                <X className="w-5 h-5 text-muted-foreground" />
              </button>
            </div>

            <div className="px-6 py-5 space-y-5">
              {detailProgram.description && (
                <DetailSection title="Overview" content={detailProgram.description} />
              )}
              {detailProgram.targetBehavior && (
                <DetailSection title="Target Behavior / Goal" content={detailProgram.targetBehavior} />
              )}
              {detailProgram.teachingProcedure && (
                <DetailSection title="Teaching Procedure" content={detailProgram.teachingProcedure} />
              )}
              {detailProgram.materials && (
                <DetailSection title="Materials Needed" content={detailProgram.materials} />
              )}
              {detailProgram.notes && (
                <DetailSection title="Additional Notes" content={detailProgram.notes} />
              )}
            </div>

            <div className="sticky bottom-0 bg-white border-t border-border px-6 py-4 flex gap-2">
              {isPrivileged && (
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5 rounded-xl"
                  onClick={(e) => openEdit(detailProgram, e)}
                >
                  <Pencil className="w-3.5 h-3.5" /> Edit
                </Button>
              )}
              <Button
                size="sm"
                className="flex-1 gap-1.5 rounded-xl"
                onClick={(e) => openAssign(detailProgram, e)}
              >
                <UserPlus className="w-3.5 h-3.5" /> Add to Learner
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* ── Assign to Learner Modal ── */}
      <Dialog open={!!assignProgram} onOpenChange={() => { setAssignProgram(null); setAssignSuccess(false); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Add to Learner</DialogTitle>
          </DialogHeader>

          {assignSuccess ? (
            <div className="py-8 flex flex-col items-center gap-3 text-center">
              <CheckCircle2 className="w-12 h-12 text-green-500" />
              <p className="font-semibold text-foreground">Program Added!</p>
              <p className="text-sm text-muted-foreground">
                <span className="font-medium">{assignProgram?.name}</span> was added to the learner's program list.
              </p>
            </div>
          ) : (
            <>
              <div className="py-2 space-y-4">
                <div className="bg-slate-50 rounded-xl p-3 border border-border">
                  <p className="text-xs text-muted-foreground mb-0.5">Program</p>
                  <p className="text-sm font-semibold text-foreground">{assignProgram?.name}</p>
                  {assignProgram?.curriculum && (
                    <p className="text-xs text-muted-foreground mt-0.5">{assignProgram.curriculum} · {assignProgram.skillArea}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label className="text-sm font-semibold">Select Learner</Label>
                  {learners.length === 0 ? (
                    <p className="text-sm text-muted-foreground italic">No learners found.</p>
                  ) : (
                    <Select value={selectedLearnerId} onValueChange={setSelectedLearnerId}>
                      <SelectTrigger className="rounded-xl">
                        <SelectValue placeholder="Choose a learner…" />
                      </SelectTrigger>
                      <SelectContent>
                        {learners.map((l) => (
                          <SelectItem key={l.id} value={String(l.id)}>{l.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </div>

                {assignMutation.isError && (
                  <p className="text-xs text-destructive bg-destructive/10 px-3 py-2 rounded-lg">
                    Failed to add program. Please try again.
                  </p>
                )}
              </div>
              <DialogFooter className="gap-2">
                <Button variant="outline" onClick={() => setAssignProgram(null)} className="rounded-xl">Cancel</Button>
                <Button
                  disabled={!selectedLearnerId || assignMutation.isPending}
                  className="rounded-xl gap-1.5"
                  onClick={() => {
                    if (!assignProgram || !selectedLearnerId) return;
                    assignMutation.mutate({ templateId: assignProgram.id, learnerId: Number(selectedLearnerId) });
                  }}
                >
                  {assignMutation.isPending
                    ? <><Loader2 className="w-4 h-4 animate-spin" /> Adding…</>
                    : <><UserPlus className="w-4 h-4" /> Add Program</>}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* ── Add / Edit Custom Program Dialog ── */}
      <Dialog open={editDialogOpen} onOpenChange={setEditDialogOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingTemplate ? "Edit Program" : "Add Custom Program"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div>
              <Label>Program Name *</Label>
              <Input
                value={editForm.name}
                onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                placeholder="e.g. Mand for Attention"
                className="mt-1 rounded-xl"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Curriculum / Framework</Label>
                <Select value={editForm.curriculum} onValueChange={(v) => setEditForm({ ...editForm, curriculum: v })}>
                  <SelectTrigger className="mt-1 rounded-xl"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {CURRICULA.filter((c) => c.id !== "all").map((c) => (
                      <SelectItem key={c.id} value={c.id}>{c.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Skill Area</Label>
                <Input
                  value={editForm.skillArea}
                  onChange={(e) => setEditForm({ ...editForm, skillArea: e.target.value })}
                  placeholder="e.g. Mand, Tact…"
                  className="mt-1 rounded-xl"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Category</Label>
                <Select value={editForm.category} onValueChange={(v) => setEditForm({ ...editForm, category: v })}>
                  <SelectTrigger className="mt-1 rounded-xl"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {CATEGORIES.map((c) => (
                      <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Method</Label>
                <Select value={editForm.method} onValueChange={(v) => setEditForm({ ...editForm, method: v })}>
                  <SelectTrigger className="mt-1 rounded-xl"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {METHODS.map((m) => (
                      <SelectItem key={m} value={m}>{m}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div>
              <Label>Program Description</Label>
              <Textarea
                value={editForm.description}
                onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                placeholder="Brief overview of what this program targets…"
                rows={2}
                className="mt-1 rounded-xl"
              />
            </div>
            <div>
              <Label>Notes / Objectives</Label>
              <Textarea
                value={editForm.notes}
                onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                placeholder="Clinical notes, objectives, or clinic-specific instructions…"
                rows={3}
                className="mt-1 rounded-xl"
              />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setEditDialogOpen(false)} className="rounded-xl">Cancel</Button>
            <Button onClick={handleSave} disabled={isPending || !editForm.name.trim()} className="rounded-xl">
              {isPending ? "Saving…" : editingTemplate ? "Save Changes" : "Add to Library"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppLayout>
  );
}

/* ─── Sub-components ─────────────────────────────────────── */
function ProgramCard({
  template: t, curriculumBadge, isPrivileged, onDetail, onAssign, onEdit,
}: {
  template: ProgramTemplate;
  curriculumBadge?: string;
  isPrivileged: boolean;
  onDetail: () => void;
  onAssign: (e: React.MouseEvent) => void;
  onEdit: (e: React.MouseEvent) => void;
}) {
  return (
    <div
      onClick={onDetail}
      className="group relative bg-white rounded-2xl border border-border p-4 cursor-pointer
        hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 transition-all duration-150 flex flex-col gap-3"
    >
      {/* Built-in star */}
      {t.isBuiltIn && (
        <span className="absolute top-3 right-3 text-amber-400 opacity-60 group-hover:opacity-100">
          <Star className="w-3 h-3 fill-amber-400" />
        </span>
      )}

      {/* Badges */}
      <div className="flex items-start gap-1.5 flex-wrap pr-4">
        {t.curriculum && curriculumBadge && (
          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${curriculumBadge}`}>
            {t.curriculum}
          </span>
        )}
        <span className={`text-[10px] font-bold border px-1.5 py-0.5 rounded ${METHOD_BADGE[t.method] ?? METHOD_BADGE.Other}`}>
          {t.method}
        </span>
      </div>

      {/* Name */}
      <p className="text-sm font-semibold text-foreground leading-snug flex-1">{t.name}</p>

      {/* Description snippet */}
      {(t.description || t.targetBehavior) && (
        <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">
          {t.targetBehavior ?? t.description}
        </p>
      )}

      {/* Actions */}
      <div className="flex gap-2 mt-auto pt-1">
        <button
          type="button"
          onClick={onAssign}
          className="flex-1 flex items-center justify-center gap-1 text-xs font-semibold text-primary
            bg-primary/8 hover:bg-primary/15 rounded-xl py-1.5 transition-colors"
        >
          <UserPlus className="w-3.5 h-3.5" /> Add to Learner
        </button>
        {isPrivileged && (
          <button
            type="button"
            onClick={onEdit}
            className="p-1.5 text-muted-foreground hover:text-foreground hover:bg-slate-100 rounded-xl transition-colors"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

function DetailSection({ title, content }: { title: string; content: string }) {
  return (
    <div>
      <p className="text-xs font-bold text-muted-foreground uppercase tracking-wide mb-1.5">{title}</p>
      <p className="text-sm text-foreground leading-relaxed">{content}</p>
    </div>
  );
}
