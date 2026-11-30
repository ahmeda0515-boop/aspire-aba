import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import { HeartHandshake, Loader2, Plus, X } from "lucide-react";
import { api, type GuardianAccessGrant, type Learner } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";

function statusText(grant: GuardianAccessGrant): string {
  if (grant.status === "revoked") {
    return grant.revokedAt ? `Removed ${formatDistanceToNow(new Date(grant.revokedAt), { addSuffix: true })}` : "Removed";
  }
  if (!grant.claimed) return "Waiting for first sign-in";
  return grant.lastViewedAt
    ? `Last viewed ${formatDistanceToNow(new Date(grant.lastViewedAt), { addSuffix: true })}`
    : "Signed in";
}

/** BCBA/admin control for who can see this learner in the family portal. */
export function GuardianAccessPanel({ learner }: { learner: Learner }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const queryKey = ["guardian-access", learner.id];
  const { data, isLoading } = useQuery({ queryKey, queryFn: () => api.guardianAccess.list(learner.id) });
  const [adding, setAdding] = useState(false);
  const [showRemoved, setShowRemoved] = useState(false);
  const [confirmGrant, setConfirmGrant] = useState(false);
  const [revoking, setRevoking] = useState<GuardianAccessGrant | null>(null);
  const [form, setForm] = useState({ email: "", guardianName: "", relationship: "" });
  const [formError, setFormError] = useState<string | null>(null);

  const grants = data?.access ?? [];
  const active = grants.filter((grant) => grant.status === "active");
  const removed = grants.filter((grant) => grant.status === "revoked");

  const grantMutation = useMutation({
    mutationFn: () => api.guardianAccess.grant(learner.id, {
      email: form.email.trim(),
      guardianName: form.guardianName.trim() || null,
      relationship: form.relationship.trim() || null,
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey });
      setAdding(false);
      setConfirmGrant(false);
      toast({ title: "Portal access added", description: `${form.email.trim()} can sign in to the family portal.` });
    },
    onError: (error: Error) => { setConfirmGrant(false); setFormError(error.message); },
  });

  const revokeMutation = useMutation({
    mutationFn: (id: number) => api.guardianAccess.revoke(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey });
      setRevoking(null);
      toast({ title: "Portal access removed" });
    },
    onError: (error: Error) => toast({ title: "Could not remove access", description: error.message, variant: "destructive" }),
  });

  const startAdding = () => {
    // Pre-fill from the guardian on the learner profile when nobody has access yet.
    const prefill = active.length === 0;
    setForm({
      email: prefill ? learner.guardianEmail ?? "" : "",
      guardianName: prefill ? learner.guardianName ?? "" : "",
      relationship: prefill ? learner.guardianRelationship ?? "" : "",
    });
    setFormError(null);
    setAdding(true);
  };

  const requestGrant = () => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      setFormError("Enter a valid email address.");
      return;
    }
    setFormError(null);
    setConfirmGrant(true);
  };

  return (
    <div className="mt-4 rounded-xl border border-border bg-slate-50/70 p-3" data-testid="panel-guardian-access">
      <div className="flex items-center justify-between gap-2 mb-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
          <HeartHandshake className="w-3.5 h-3.5" /> Family portal access
        </p>
        {!adding && (
          <Button variant="outline" size="sm" onClick={startAdding} className="h-7 gap-1 rounded-lg text-xs">
            <Plus className="w-3 h-3" /> Give access
          </Button>
        )}
      </div>

      {isLoading ? (
        <div className="h-8 rounded-lg bg-slate-100 animate-pulse" />
      ) : active.length === 0 && !adding ? (
        <p className="text-sm text-muted-foreground">No family members can see {learner.name} in the portal.</p>
      ) : (
        <ul className="space-y-1.5">
          {active.map((grant) => (
            <li key={grant.id} className="flex items-center justify-between gap-2 rounded-lg bg-white border border-border px-2.5 py-1.5">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground truncate">
                  {grant.guardianName ?? grant.email}
                  {grant.relationship && <span className="font-normal text-muted-foreground"> · {grant.relationship}</span>}
                </p>
                <p className="text-xs text-muted-foreground truncate">
                  {grant.guardianName && `${grant.email} · `}{statusText(grant)}
                </p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setRevoking(grant)} className="h-7 text-xs text-destructive hover:text-destructive">
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}

      {adding && (
        <div className="mt-2 rounded-lg bg-white border border-border p-3 space-y-2">
          <div className="grid gap-2 sm:grid-cols-3">
            <div className="space-y-1 sm:col-span-3">
              <Label htmlFor="portal-email" className="text-xs">Email they sign in with *</Label>
              <Input id="portal-email" type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} className="h-8" />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="portal-name" className="text-xs">Name</Label>
              <Input id="portal-name" value={form.guardianName} onChange={(e) => setForm((f) => ({ ...f, guardianName: e.target.value }))} className="h-8" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="portal-relationship" className="text-xs">Relationship</Label>
              <Input id="portal-relationship" value={form.relationship} onChange={(e) => setForm((f) => ({ ...f, relationship: e.target.value }))} className="h-8" />
            </div>
          </div>
          {formError && <p className="text-xs text-destructive">{formError}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setAdding(false)} className="h-8 gap-1"><X className="w-3.5 h-3.5" /> Cancel</Button>
            <Button size="sm" onClick={requestGrant} disabled={grantMutation.isPending} className="h-8">Give access</Button>
          </div>
        </div>
      )}

      {removed.length > 0 && (
        <button type="button" onClick={() => setShowRemoved((v) => !v)} className="mt-2 text-xs text-muted-foreground hover:text-foreground">
          {showRemoved ? "Hide" : "Show"} removed access ({removed.length})
        </button>
      )}
      {showRemoved && (
        <ul className="mt-1 space-y-1">
          {removed.map((grant) => (
            <li key={grant.id} className="text-xs text-muted-foreground">{grant.email} · {statusText(grant)}</li>
          ))}
        </ul>
      )}

      <AlertDialog open={confirmGrant} onOpenChange={setConfirmGrant}>
        <AlertDialogContent className="rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Give {form.email.trim()} portal access?</AlertDialogTitle>
            <AlertDialogDescription>
              Whoever signs in with this verified email will see {learner.name}'s upcoming sessions, goals and progress,
              and approved treatment plan. Check the address with the family first: a typo could share this with a stranger.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-xl">Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => grantMutation.mutate()} className="rounded-xl">
              {grantMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : "Give access"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={revoking != null} onOpenChange={(open) => !open && setRevoking(null)}>
        <AlertDialogContent className="rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Remove portal access?</AlertDialogTitle>
            <AlertDialogDescription>
              {revoking?.guardianName ?? revoking?.email} will no longer see {learner.name} in the family portal. You can give access again later.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-xl">Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => revoking && revokeMutation.mutate(revoking.id)} className="bg-destructive text-white rounded-xl">
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
