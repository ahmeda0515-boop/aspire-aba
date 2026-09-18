import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetLearnerAuthorizationUtilizationQueryKey,
  getListLearnerAuthorizationsQueryKey,
  useCreateLearnerAuthorization,
  useGetLearnerAuthorizationUtilization,
  useListLearnerAuthorizations,
  useUpdateAuthorization,
  type ServiceAuthorization,
} from "@workspace/api-client-react";
import { AlertTriangle, Archive, Loader2, Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const emptyForm = {
  startDate: "", endDate: "", serviceCode: "", approvedUnits: "", unitMinutes: "15",
  payerReference: "", remainingUnitWarningThreshold: "0", expirationDaysWarningThreshold: "0",
};

export function AuthorizationSummary({ learnerId }: { learnerId: number }) {
  const query = useGetLearnerAuthorizationUtilization(learnerId);
  if (query.isLoading) return <div className="h-16 animate-pulse rounded-xl bg-slate-100" data-testid="loading-authorization-summary" />;
  if (query.isError) return <p className="text-sm text-destructive" data-testid="error-authorization-summary">Authorization utilization could not be loaded.</p>;
  const current = query.data?.utilization.filter((item) => item.authorization.status === "active") ?? [];
  if (current.length === 0) return <p className="text-sm text-muted-foreground" data-testid="empty-authorization-summary">No active service authorizations.</p>;
  return (
    <div className="grid gap-2 sm:grid-cols-2" data-testid="authorization-summary">
      {current.map((item) => (
        <div key={item.authorization.id} className="rounded-xl border bg-slate-50 p-3" data-testid={`authorization-summary-${item.authorization.id}`}>
          <div className="flex justify-between gap-2">
            <strong className="text-sm">{item.authorization.serviceCode}</strong>
            {item.alertSeverity !== "none" && <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${item.alertSeverity === "critical" ? "bg-destructive/10 text-destructive" : "bg-amber-50 text-amber-700"}`} data-testid={`authorization-summary-severity-${item.authorization.id}`}><AlertTriangle className="mr-1 inline h-3 w-3" />{item.alertSeverity === "critical" ? "Critical" : "Warning"}</span>}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{item.usedUnits.toFixed(1)} / {item.authorization.approvedUnits} units used · {item.remainingUnits.toFixed(1)} remaining</p>
          <p className="text-xs text-muted-foreground">Expires {item.authorization.endDate}</p>
        </div>
      ))}
    </div>
  );
}

export function AuthorizationsTab({ learnerId, canManage }: { learnerId: number; canManage: boolean }) {
  const queryClient = useQueryClient();
  const list = useListLearnerAuthorizations(learnerId);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ServiceAuthorization | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [error, setError] = useState("");
  const create = useCreateLearnerAuthorization();
  const update = useUpdateAuthorization();

  useEffect(() => {
    if (!open) return;
    setForm(editing ? {
      startDate: editing.startDate, endDate: editing.endDate, serviceCode: editing.serviceCode,
      approvedUnits: String(editing.approvedUnits), unitMinutes: String(editing.unitMinutes),
      payerReference: editing.payerReference ?? "",
      remainingUnitWarningThreshold: String(editing.remainingUnitWarningThreshold),
      expirationDaysWarningThreshold: String(editing.expirationDaysWarningThreshold),
    } : emptyForm);
    setError("");
  }, [open, editing]);

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: getListLearnerAuthorizationsQueryKey(learnerId) }),
      queryClient.invalidateQueries({ queryKey: getGetLearnerAuthorizationUtilizationQueryKey(learnerId) }),
    ]);
  };
  const save = async () => {
    const approvedUnits = Number(form.approvedUnits);
    const unitMinutes = Number(form.unitMinutes);
    const remaining = Number(form.remainingUnitWarningThreshold);
    const expiration = Number(form.expirationDaysWarningThreshold);
    if (!form.startDate || !form.endDate || !form.serviceCode.trim()) return setError("Dates and service code are required.");
    if (form.endDate < form.startDate) return setError("End date must be on or after start date.");
    if (![approvedUnits, unitMinutes].every((value) => Number.isInteger(value) && value > 0)) return setError("Approved units and unit minutes must be positive whole numbers.");
    if (![remaining, expiration].every((value) => Number.isInteger(value) && value >= 0)) return setError("Warning thresholds must be nonnegative whole numbers.");
    const data = {
      startDate: form.startDate, endDate: form.endDate, serviceCode: form.serviceCode.trim(),
      approvedUnits, unitMinutes, payerReference: form.payerReference.trim() || null,
      remainingUnitWarningThreshold: remaining, expirationDaysWarningThreshold: expiration,
    };
    try {
      if (editing) await update.mutateAsync({ authorizationId: editing.id, data });
      else await create.mutateAsync({ learnerId, data });
      await refresh();
      setOpen(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to save authorization.");
    }
  };
  const archive = async (authorization: ServiceAuthorization) => {
    await update.mutateAsync({ authorizationId: authorization.id, data: { status: "archived" } });
    await refresh();
  };
  if (list.isLoading) return <div className="h-40 animate-pulse rounded-2xl bg-white border" data-testid="loading-authorizations" />;
  if (list.isError) return <p className="rounded-xl bg-destructive/5 p-4 text-destructive" data-testid="error-authorizations">Authorizations could not be loaded.</p>;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><p className="text-sm text-muted-foreground">Historical payer authorization periods are retained.</p>{canManage && <Button data-testid="button-new-authorization" onClick={() => { setEditing(null); setOpen(true); }}><Plus className="mr-1 h-4 w-4" />New authorization</Button>}</div>
      {(list.data?.authorizations.length ?? 0) === 0 ? <div className="rounded-2xl border border-dashed bg-white p-10 text-center text-sm text-muted-foreground" data-testid="empty-authorizations">No authorization periods yet.</div> :
        list.data?.authorizations.map((authorization) => <div key={authorization.id} className="rounded-xl border bg-white p-4" data-testid={`authorization-row-${authorization.id}`}>
          <div className="flex items-start justify-between gap-3"><div><strong>{authorization.serviceCode}</strong><p className="text-sm text-muted-foreground">{authorization.startDate} – {authorization.endDate} · {authorization.approvedUnits} units · {authorization.status}</p>{authorization.payerReference && <p className="text-xs text-muted-foreground">Payer ref: {authorization.payerReference}</p>}</div>{canManage && authorization.status === "active" && <div className="flex"><Button variant="ghost" size="sm" data-testid={`button-edit-authorization-${authorization.id}`} onClick={() => { setEditing(authorization); setOpen(true); }}><Pencil className="h-4 w-4" /></Button><Button variant="ghost" size="sm" data-testid={`button-archive-authorization-${authorization.id}`} onClick={() => void archive(authorization)}><Archive className="h-4 w-4" /></Button></div>}</div>
        </div>)}
      <Dialog open={open} onOpenChange={setOpen}><DialogContent><DialogHeader><DialogTitle>{editing ? "Edit authorization" : "New authorization"}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3">{Object.entries(form).map(([key, value]) => <div key={key} className={key === "payerReference" || key === "serviceCode" ? "col-span-2 space-y-1" : "space-y-1"}><Label htmlFor={`authorization-${key}`}>{key.replace(/([A-Z])/g, " $1")}</Label><Input id={`authorization-${key}`} data-testid={`input-authorization-${key}`} type={key.toLowerCase().includes("date") ? "date" : ["serviceCode", "payerReference"].includes(key) ? "text" : "number"} min={key.includes("Threshold") ? 0 : undefined} value={value} onChange={(event) => setForm((current) => ({ ...current, [key]: event.target.value }))} /></div>)}</div>
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}<DialogFooter><Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button data-testid="button-save-authorization" disabled={create.isPending || update.isPending} onClick={() => void save()}>{(create.isPending || update.isPending) && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save</Button></DialogFooter>
      </DialogContent></Dialog>
    </div>
  );
}