import { useState, useEffect, useCallback } from "react";
import { Link } from "wouter";
import { AppLayout } from "@/components/app/AppLayout";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LearnerCreateForm } from "@/components/app/LearnerCreateForm";
import { api, type Learner } from "@/lib/api";
import { useAuth } from "@/lib/useAuth";
import { format } from "date-fns";
import { Plus, ChevronRight, GraduationCap, Loader2, UploadCloud } from "lucide-react";

export default function LearnersPage() {
  const { user } = useAuth();
  const canManage =
    user?.role === "admin" ||
    user?.role === "org_admin" ||
    user?.role === "bcba";
  const [learners, setLearners] = useState<Learner[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);

  const load = useCallback(() => {
    api.learners.list()
      .then((data) => setLearners(data.learners))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  const openDialog = () => {
    setDialogOpen(true);
  };

  return (
    <AppLayout title="Learners">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-2xl font-bold text-foreground">Learners</h2>
            <p className="text-muted-foreground text-sm mt-1">
              {learners.length} {learners.length === 1 ? "learner" : "learners"}
            </p>
          </div>
          {canManage && (
            <div className="flex items-center gap-3">
              <Link href="/app/learners/itp-import">
                <Button variant="outline" className="rounded-xl gap-2 bg-white" data-testid="link-import-itp">
                  <UploadCloud className="w-4 h-4" /> Import ITP
                </Button>
              </Link>
              <Button onClick={openDialog} className="bg-primary hover:bg-primary/90 text-white rounded-xl gap-2">
                <Plus className="w-4 h-4" /> Add Learner
              </Button>
            </div>
          )}
        </div>

        {loading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => <div key={i} className="h-20 bg-white rounded-xl border border-border animate-pulse" />)}
          </div>
        ) : learners.length === 0 ? (
          <div className="text-center py-20 bg-white rounded-2xl border border-dashed border-border">
            <GraduationCap className="w-12 h-12 text-muted-foreground/40 mx-auto mb-4" />
            <p className="text-muted-foreground font-medium">No learners yet</p>
            <p className="text-sm text-muted-foreground/70 mt-1">Add your first learner to get started.</p>
            {canManage && (
              <Button onClick={openDialog} className="mt-6 bg-primary text-white rounded-xl gap-2">
                <Plus className="w-4 h-4" /> Add Learner
              </Button>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            {learners.map((l) => (
              <Link key={l.id} href={`/app/learners/${l.id}`}>
                <div className="bg-white rounded-xl border border-border p-4 flex items-center gap-4 hover:border-primary/30 hover:shadow-sm transition-all cursor-pointer group">
                  <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                    <span className="text-primary font-bold text-sm">{l.name.charAt(0).toUpperCase()}</span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-foreground truncate">{l.name}</p>
                    <div className="flex items-center gap-3 text-xs text-muted-foreground mt-0.5">
                      {l.dateOfBirth && <span>DOB: {format(new Date(l.dateOfBirth + "T00:00:00"), "MMM d, yyyy")}</span>}
                      {l.diagnosis && <span className="truncate">Dx: {l.diagnosis}</span>}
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
          <DialogHeader><DialogTitle>Add New Learner</DialogTitle></DialogHeader>
          <div className="py-2">
            <LearnerCreateForm
              onCreated={() => {
                setDialogOpen(false);
                load();
              }}
              onCancel={() => setDialogOpen(false)}
            />
          </div>
        </DialogContent>
      </Dialog>
    </AppLayout>
  );
}
