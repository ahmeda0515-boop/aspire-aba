import { useState, useEffect, useCallback } from "react";
import { Link } from "wouter";
import { AppLayout } from "@/components/app/AppLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { api, type Client } from "@/lib/api";
import { Plus, ChevronRight, User } from "lucide-react";
import { format } from "date-fns";

export default function ClientsPage() {
  const [clients, setClients] = useState<Client[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ name: "", dateOfBirth: "", diagnosis: "" });
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api.clients.list()
      .then((d) => setClients(d.clients))
      .catch(() => setClients([]))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleCreate = async () => {
    if (!form.name.trim()) { setError("Name is required."); return; }
    setSaving(true);
    setError(null);
    try {
      await api.clients.create({
        name: form.name.trim(),
        ...(form.dateOfBirth && { dateOfBirth: form.dateOfBirth }),
        ...(form.diagnosis && { diagnosis: form.diagnosis.trim() }),
      });
      setForm({ name: "", dateOfBirth: "", diagnosis: "" });
      setDialogOpen(false);
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppLayout title="Clients">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-2xl font-bold text-foreground">Your Clients</h2>
            <p className="text-muted-foreground text-sm mt-1">
              {clients.length} {clients.length === 1 ? "learner" : "learners"}
            </p>
          </div>
          <Button
            onClick={() => setDialogOpen(true)}
            className="bg-primary hover:bg-primary/90 text-white rounded-xl gap-2"
          >
            <Plus className="w-4 h-4" /> Add Client
          </Button>
        </div>

        {loading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-20 bg-white rounded-xl border border-border animate-pulse" />
            ))}
          </div>
        ) : clients.length === 0 ? (
          <div className="text-center py-20 bg-white rounded-2xl border border-dashed border-border">
            <User className="w-12 h-12 text-muted-foreground/40 mx-auto mb-4" />
            <p className="text-muted-foreground font-medium">No clients yet</p>
            <p className="text-sm text-muted-foreground/70 mt-1">Add your first client to start taking notes.</p>
            <Button onClick={() => setDialogOpen(true)} className="mt-6 bg-primary text-white rounded-xl gap-2">
              <Plus className="w-4 h-4" /> Add Client
            </Button>
          </div>
        ) : (
          <div className="space-y-2">
            {clients.map((c) => (
              <Link key={c.id} href={`/app/clients/${c.id}`}>
                <div className="bg-white rounded-xl border border-border p-4 flex items-center gap-4 hover:border-primary/30 hover:shadow-sm transition-all cursor-pointer group">
                  <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                    <span className="text-primary font-bold text-sm">
                      {c.name.charAt(0).toUpperCase()}
                    </span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-foreground truncate">{c.name}</p>
                    <div className="flex items-center gap-3 text-xs text-muted-foreground mt-0.5">
                      {c.dateOfBirth && (
                        <span>DOB: {format(new Date(c.dateOfBirth + "T00:00:00"), "MMM d, yyyy")}</span>
                      )}
                      {c.diagnosis && <span className="truncate">Dx: {c.diagnosis}</span>}
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:text-primary transition-colors shrink-0" />
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle>Add New Client</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="name">Full Name *</Label>
              <Input
                id="name"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Learner's name"
                className="rounded-xl"
                onKeyDown={(e) => { if (e.key === "Enter") handleCreate(); }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="dob">Date of Birth</Label>
              <Input
                id="dob"
                type="date"
                value={form.dateOfBirth}
                onChange={(e) => setForm((f) => ({ ...f, dateOfBirth: e.target.value }))}
                className="rounded-xl"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="dx">Diagnosis</Label>
              <Input
                id="dx"
                value={form.diagnosis}
                onChange={(e) => setForm((f) => ({ ...f, diagnosis: e.target.value }))}
                placeholder="e.g. Autism Spectrum Disorder"
                className="rounded-xl"
              />
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)} className="rounded-xl">Cancel</Button>
            <Button onClick={handleCreate} disabled={saving} className="bg-primary text-white rounded-xl">
              {saving ? "Adding…" : "Add Client"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppLayout>
  );
}
