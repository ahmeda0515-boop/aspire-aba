import { useState, useEffect, useCallback } from "react";
import { useLocation } from "wouter";
import { AppLayout } from "@/components/app/AppLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, type Client } from "@/lib/api";
import { Save, Loader2, Trash2 } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel,
  AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

interface Props { clientId: string }

export default function EditClientPage({ clientId }: Props) {
  const id = parseInt(clientId, 10);
  const [, navigate] = useLocation();
  const [client, setClient] = useState<Client | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [form, setForm] = useState({ name: "", dateOfBirth: "", diagnosis: "", notes: "" });

  const load = useCallback(() => {
    api.clients.get(id)
      .then((d) => {
        setClient(d.client);
        setForm({
          name: d.client.name,
          dateOfBirth: d.client.dateOfBirth ?? "",
          diagnosis: d.client.diagnosis ?? "",
          notes: d.client.notes ?? "",
        });
      })
      .catch(() => navigate("/app"))
      .finally(() => setLoading(false));
  }, [id, navigate]);

  useEffect(() => { load(); }, [load]);

  const handleSave = async () => {
    if (!form.name.trim()) { setError("Name is required."); return; }
    setSaving(true);
    setError(null);
    try {
      await api.clients.update(id, {
        name: form.name.trim(),
        dateOfBirth: form.dateOfBirth || null,
        diagnosis: form.diagnosis.trim() || null,
        notes: form.notes.trim() || null,
      });
      navigate(`/app/clients/${id}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    await api.clients.delete(id).catch(() => {});
    navigate("/app");
  };

  return (
    <AppLayout title={client?.name ?? "Edit Client"} backHref={`/app/clients/${id}`}>
      <div className="max-w-xl mx-auto">
        {loading ? (
          <div className="space-y-4">
            {[1, 2, 3].map((i) => <div key={i} className="h-16 bg-white rounded-xl border animate-pulse" />)}
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-border p-6 md:p-8 space-y-5">
            <div className="space-y-1.5">
              <Label htmlFor="name" className="text-sm font-semibold">Full Name *</Label>
              <Input
                id="name"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                className="rounded-xl"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="dob" className="text-sm font-semibold">Date of Birth</Label>
              <Input
                id="dob"
                type="date"
                value={form.dateOfBirth}
                onChange={(e) => setForm((f) => ({ ...f, dateOfBirth: e.target.value }))}
                className="rounded-xl max-w-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="dx" className="text-sm font-semibold">Diagnosis</Label>
              <Input
                id="dx"
                value={form.diagnosis}
                onChange={(e) => setForm((f) => ({ ...f, diagnosis: e.target.value }))}
                className="rounded-xl"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="notes" className="text-sm font-semibold">Clinical Notes</Label>
              <Textarea
                id="notes"
                value={form.notes}
                onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                placeholder="General notes about this client…"
                className="rounded-xl min-h-[100px] resize-y text-sm"
              />
            </div>

            {error && <div className="bg-destructive/10 text-destructive text-sm rounded-xl px-4 py-3">{error}</div>}

            <div className="flex items-center justify-between pt-2 border-t border-border">
              <Button
                variant="ghost"
                onClick={() => setConfirmDelete(true)}
                className="text-destructive hover:text-destructive hover:bg-destructive/10 rounded-xl gap-2"
              >
                <Trash2 className="w-4 h-4" /> Delete Client
              </Button>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => navigate(`/app/clients/${id}`)} className="rounded-xl">
                  Cancel
                </Button>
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
            <AlertDialogTitle>Delete {client?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete this client and all their session notes. This cannot be undone.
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
