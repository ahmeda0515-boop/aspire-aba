import { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { AppLayout } from "@/components/app/AppLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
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
import { api, type ProgramTemplate } from "@/lib/api";
import { useAuth } from "@/lib/useAuth";
import { Plus, Search, BookOpen, Pencil, X } from "lucide-react";

/* ─── Constants ─────────────────────────────────────────── */
const CATEGORIES = [
  { value: "communication",        label: "Communication & Language" },
  { value: "motor",                label: "Motor Skills" },
  { value: "self_care",            label: "Self-Care & Daily Living" },
  { value: "social",               label: "Social & Play" },
  { value: "emotional_regulation", label: "Emotional Regulation" },
  { value: "academic",             label: "Academic & Cognitive" },
  { value: "behavior",             label: "Behavior Intervention (BIP)" },
  { value: "other",                label: "Other" },
];

const METHODS = [
  { value: "DTT",     label: "DTT — Discrete Trial Training" },
  { value: "NET",     label: "NET — Natural Environment Training" },
  { value: "DTT/NET", label: "DTT/NET — Both" },
  { value: "Other",   label: "Other / Not specified" },
];

const METHOD_COLORS: Record<string, string> = {
  DTT:     "bg-blue-100 text-blue-700 border-blue-200",
  NET:     "bg-green-100 text-green-700 border-green-200",
  "DTT/NET": "bg-purple-100 text-purple-700 border-purple-200",
  Other:   "bg-slate-100 text-slate-600 border-slate-200",
};

const CAT_COLORS: Record<string, string> = {
  communication:        "bg-sky-50 border-sky-200",
  motor:                "bg-orange-50 border-orange-200",
  self_care:            "bg-teal-50 border-teal-200",
  social:               "bg-violet-50 border-violet-200",
  emotional_regulation: "bg-pink-50 border-pink-200",
  academic:             "bg-amber-50 border-amber-200",
  behavior:             "bg-red-50 border-red-200",
  other:                "bg-slate-50 border-slate-200",
};

const CAT_DOT: Record<string, string> = {
  communication:        "bg-sky-500",
  motor:                "bg-orange-500",
  self_care:            "bg-teal-500",
  social:               "bg-violet-500",
  emotional_regulation: "bg-pink-500",
  academic:             "bg-amber-500",
  behavior:             "bg-red-500",
  other:                "bg-slate-400",
};

const categoryLabel = (v: string) => CATEGORIES.find((c) => c.value === v)?.label ?? v;

/* ─── Empty form ─────────────────────────────────────────── */
const emptyForm = () => ({
  name: "",
  category: "communication",
  method: "DTT",
  description: "",
  notes: "",
});

/* ─── Component ──────────────────────────────────────────── */
export default function ProgramLibraryPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const isPrivileged = user?.role === "bcba" || user?.role === "admin";

  const [search, setSearch] = useState("");
  const [filterCat, setFilterCat] = useState<string>("all");
  const [filterMethod, setFilterMethod] = useState<string>("all");

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<ProgramTemplate | null>(null);
  const [form, setForm] = useState(emptyForm());

  /* ─── Data ─── */
  const { data: templates = [], isLoading } = useQuery<ProgramTemplate[]>({
    queryKey: ["program-templates"],
    queryFn: () => api.programTemplates.list(),
  });

  const createMutation = useMutation({
    mutationFn: (data: Partial<ProgramTemplate>) => api.programTemplates.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["program-templates"] });
      setDialogOpen(false);
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: number; data: Partial<ProgramTemplate> }) =>
      api.programTemplates.update(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["program-templates"] });
      setDialogOpen(false);
    },
  });

  /* ─── Filtered list ─── */
  const filtered = useMemo(() => {
    let list = templates;
    if (filterCat !== "all") list = list.filter((t) => t.category === filterCat);
    if (filterMethod !== "all") list = list.filter((t) => t.method === filterMethod);
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter(
        (t) =>
          t.name.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          (t.notes ?? "").toLowerCase().includes(q)
      );
    }
    return list;
  }, [templates, filterCat, filterMethod, search]);

  /* ─── Grouped by category ─── */
  const grouped = useMemo(() => {
    const map: Record<string, ProgramTemplate[]> = {};
    for (const t of filtered) {
      (map[t.category] ??= []).push(t);
    }
    return map;
  }, [filtered]);

  /* ─── Handlers ─── */
  const openNew = () => {
    setEditing(null);
    setForm(emptyForm());
    setDialogOpen(true);
  };

  const openEdit = (t: ProgramTemplate) => {
    setEditing(t);
    setForm({
      name: t.name,
      category: t.category,
      method: t.method,
      description: t.description,
      notes: t.notes ?? "",
    });
    setDialogOpen(true);
  };

  const handleSave = () => {
    if (!form.name.trim()) return;
    const payload = { ...form, notes: form.notes.trim() || null };
    if (editing) {
      updateMutation.mutate({ id: editing.id, data: payload });
    } else {
      createMutation.mutate(payload);
    }
  };

  const isPending = createMutation.isPending || updateMutation.isPending;

  /* ─── Render ─── */
  return (
    <AppLayout title="Program Library">
      {/* Header row */}
      <div className="flex flex-col sm:flex-row gap-3 mb-6">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search programs…"
            className="pl-9"
          />
        </div>

        <select
          value={filterCat}
          onChange={(e) => setFilterCat(e.target.value)}
          className="border border-input rounded-md px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-ring"
        >
          <option value="all">All categories</option>
          {CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>{c.label}</option>
          ))}
        </select>

        <select
          value={filterMethod}
          onChange={(e) => setFilterMethod(e.target.value)}
          className="border border-input rounded-md px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-ring"
        >
          <option value="all">All methods</option>
          {METHODS.map((m) => (
            <option key={m.value} value={m.value}>{m.value}</option>
          ))}
        </select>

        {isPrivileged && (
          <Button onClick={openNew} className="shrink-0">
            <Plus className="w-4 h-4 mr-1" /> Add Program
          </Button>
        )}
      </div>

      {/* Stats */}
      <p className="text-sm text-muted-foreground mb-4">
        {filtered.length} of {templates.length} programs
      </p>

      {/* Content */}
      {isLoading ? (
        <div className="text-center py-16 text-muted-foreground">Loading…</div>
      ) : filtered.length === 0 ? (
        <div className="text-center py-16 text-muted-foreground">
          <BookOpen className="w-10 h-10 mx-auto mb-3 opacity-30" />
          <p className="font-medium">No programs found</p>
          <p className="text-sm mt-1">Try adjusting your filters or search.</p>
        </div>
      ) : (
        <div className="space-y-8">
          {CATEGORIES.filter((c) => grouped[c.value]?.length).map((cat) => (
            <section key={cat.value}>
              {/* Category heading */}
              <div className="flex items-center gap-2 mb-3">
                <span className={`w-2.5 h-2.5 rounded-full ${CAT_DOT[cat.value]}`} />
                <h2 className="text-sm font-semibold text-foreground">{cat.label}</h2>
                <span className="text-xs text-muted-foreground">
                  ({grouped[cat.value].length})
                </span>
              </div>

              {/* Cards grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {grouped[cat.value].map((t) => (
                  <button
                    key={t.id}
                    onClick={() => openEdit(t)}
                    className={`text-left rounded-xl border p-4 transition-all hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 ${CAT_COLORS[t.category] ?? "bg-slate-50 border-slate-200"}`}
                  >
                    <div className="flex items-start justify-between gap-2 mb-2">
                      <p className="text-sm font-medium text-foreground leading-tight flex-1">{t.name}</p>
                      <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border shrink-0 ${METHOD_COLORS[t.method] ?? METHOD_COLORS.Other}`}>
                        {t.method}
                      </span>
                    </div>
                    {t.description && (
                      <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">{t.description}</p>
                    )}
                    {t.notes && (
                      <p className="text-xs text-muted-foreground/70 mt-2 italic line-clamp-1">{t.notes}</p>
                    )}
                  </button>
                ))}
              </div>
            </section>
          ))}

          {/* Other category (not in CATEGORIES list order) */}
          {grouped["other"]?.length > 0 && !CATEGORIES.find((c) => c.value === "other") && (
            <section>
              <div className="flex items-center gap-2 mb-3">
                <span className="w-2.5 h-2.5 rounded-full bg-slate-400" />
                <h2 className="text-sm font-semibold text-foreground">Other</h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {grouped["other"].map((t) => (
                  <button
                    key={t.id}
                    onClick={() => openEdit(t)}
                    className="text-left rounded-xl border bg-slate-50 border-slate-200 p-4 transition-all hover:shadow-md"
                  >
                    <p className="text-sm font-medium">{t.name}</p>
                    {t.description && (
                      <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{t.description}</p>
                    )}
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* Add / Edit dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Program" : "Add Program to Library"}</DialogTitle>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div>
              <Label>Program Name *</Label>
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. Manding (NET)"
                className="mt-1"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Category</Label>
                <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
                  <SelectTrigger className="mt-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CATEGORIES.map((c) => (
                      <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label>Method</Label>
                <Select value={form.method} onValueChange={(v) => setForm({ ...form, method: v })}>
                  <SelectTrigger className="mt-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {METHODS.map((m) => (
                      <SelectItem key={m.value} value={m.value}>{m.value}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div>
              <Label>Description</Label>
              <Textarea
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Brief explanation of what this program targets…"
                rows={3}
                className="mt-1"
              />
            </div>

            <div>
              <Label>Additional Notes / Objectives</Label>
              <Textarea
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                placeholder="Client-specific notes, objectives, or special instructions added over time…"
                rows={3}
                className="mt-1"
              />
              <p className="text-xs text-muted-foreground mt-1">
                Use this field to add objectives or notes as needed for specific clients or sessions.
              </p>
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button onClick={handleSave} disabled={isPending || !form.name.trim()}>
              {isPending ? "Saving…" : editing ? "Save Changes" : "Add to Library"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppLayout>
  );
}
