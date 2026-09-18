import { useState, useEffect, useCallback } from "react";
import { useLocation } from "wouter";
import { AppLayout } from "@/components/app/AppLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, type Learner } from "@/lib/api";
import { Save, Loader2, Trash2 } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

interface Props { learnerId: string }

export default function EditLearnerPage({ learnerId }: Props) {
  const id = parseInt(learnerId, 10);
  const [, navigate] = useLocation();
  const [learner, setLearner] = useState<Learner | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dobError, setDobError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [form, setForm] = useState({ name: "", dateOfBirth: "", diagnosis: "", notes: "" });

  const load = useCallback(() => {
    api.learners.get(id)
      .then((d) => {
        setLearner(d.learner);
        setForm({
          name: d.learner.name,
          dateOfBirth: d.learner.dateOfBirth ?? "",
          diagnosis: d.learner.diagnosis ?? "",
          notes: d.learner.notes ?? "",
        });
      })
      .catch(() => navigate("/app/learners"))
      .finally(() => setLoading(false));
  }, [id, navigate]);

  useEffect(() => { load(); }, [load]);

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

  const handleSave = async () => {
    if (!form.name.trim()) { setError("Name is required."); return; }
    const dobErr = validateDob(form.dateOfBirth);
    if (dobErr) { setDobError(dobErr); return; }
    setSaving(true); setError(null); setDobError(null);
    try {
      await api.learners.update(id, {
        name: form.name.trim(),
        dateOfBirth: form.dateOfBirth || null,
        diagnosis: form.diagnosis.trim() || null,
        notes: form.notes.trim() || null,
      });
      navigate(`/app/learners/${id}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    await api.learners.delete(id).catch(() => {});
    navigate("/app/learners");
  };

  return (
    <AppLayout title={learner?.name ?? "Edit Learner"} backHref={`/app/learners/${id}`}>
      <div className="max-w-xl mx-auto">
        {loading ? (
          <div className="space-y-4">
            {[1, 2, 3].map((i) => <div key={i} className="h-16 bg-white rounded-xl border animate-pulse" />)}
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-border p-6 md:p-8 space-y-5">
            <div className="space-y-1.5">
              <Label htmlFor="name" className="text-sm font-semibold">Full Name *</Label>
              <Input id="name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} className="rounded-xl" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="dob" className="text-sm font-semibold">Date of Birth</Label>
              <Input id="dob" type="date" value={form.dateOfBirth}
                onChange={(e) => { setForm((f) => ({ ...f, dateOfBirth: e.target.value })); setDobError(null); }}
                className={`rounded-xl max-w-xs${dobError ? " border-destructive" : ""}`} />
              {dobError && <p className="text-xs text-destructive">{dobError}</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="dx" className="text-sm font-semibold">Diagnosis</Label>
              <Input id="dx" value={form.diagnosis} onChange={(e) => setForm((f) => ({ ...f, diagnosis: e.target.value }))} className="rounded-xl" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="notes" className="text-sm font-semibold">Clinical Notes</Label>
              <Textarea id="notes" value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                placeholder="General notes about this learner…" className="rounded-xl min-h-[100px] resize-y text-sm" />
            </div>

            {error && <div className="bg-destructive/10 text-destructive text-sm rounded-xl px-4 py-3">{error}</div>}

            <div className="flex items-center justify-between pt-2 border-t border-border">
              <Button variant="ghost" onClick={() => setConfirmDelete(true)}
                className="text-destructive hover:text-destructive hover:bg-destructive/10 rounded-xl gap-2">
                <Trash2 className="w-4 h-4" /> Delete Learner
              </Button>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => navigate(`/app/learners/${id}`)} className="rounded-xl">Cancel</Button>
                <Button onClick={handleSave} disabled={saving} className="bg-primary text-white rounded-xl gap-2">
                  {saving ? <><Loader2 className="w-4 h-4 animate-spin" /> Saving…</> : <><Save className="w-4 h-4" /> Save</>}
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent className="rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {learner?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete this learner and all their session notes, VB-MAPP assessments, and programs. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-xl">Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-destructive text-white rounded-xl">Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppLayout>
  );
}
