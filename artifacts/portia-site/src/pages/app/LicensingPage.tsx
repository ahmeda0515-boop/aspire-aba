import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  BadgeCheck,
  Building2,
  CheckCircle2,
  History,
  Loader2,
  PencilLine,
  Save,
  ShieldCheck,
  UsersRound,
  X,
} from "lucide-react";
import { AppLayout } from "@/components/app/AppLayout";
import { Button } from "@/components/ui/button";
import { api, type OrgAudit } from "@/lib/api";
import { toast } from "@/hooks/use-toast";

function auditTitle(event: OrgAudit): string {
  if (event.eventType === "private_licensing_seat_limit_changed") {
    return "Licensed seats updated";
  }
  if (event.eventType === "private_licensing_administrator_assigned") {
    return "Licensing administrator assigned";
  }
  return event.eventType.replace(/_/g, " ");
}

function auditDescription(event: OrgAudit): string | null {
  if (event.eventType === "private_licensing_seat_limit_changed") {
    const before = event.beforeState?.seatLimit;
    const after = event.afterState?.seatLimit;
    if (typeof before === "number" && typeof after === "number") {
      return `Changed from ${before} to ${after} licensed seats.`;
    }
  }
  return null;
}

export default function LicensingPage() {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [seatLimitInput, setSeatLimitInput] = useState("");

  const {
    data: workspace,
    isLoading,
    error,
  } = useQuery({
    queryKey: ["licensing", "workspace"],
    queryFn: () => api.licensing.workspace.get(),
    retry: false,
  });

  const { data: auditData, isLoading: auditLoading } = useQuery({
    queryKey: ["licensing", "workspace", "audit"],
    queryFn: () => api.licensing.workspace.audit(),
    enabled: !!workspace,
    retry: false,
  });

  const updateSeatLimit = useMutation({
    mutationFn: (seatLimit: number) =>
      api.licensing.workspace.updateSeatLimit(seatLimit),
    onSuccess: (updated) => {
      queryClient.setQueryData(["licensing", "workspace"], updated);
      queryClient.invalidateQueries({
        queryKey: ["licensing", "workspace", "audit"],
      });
      setEditing(false);
      toast({
        title: "License updated",
        description: `${updated.organizationName} now has ${updated.seatLimit} licensed seats.`,
      });
    },
    onError: (mutationError: Error) => {
      toast({
        title: "Could not update licensed seats",
        description: mutationError.message,
        variant: "destructive",
      });
    },
  });

  const beginEditing = () => {
    if (!workspace) return;
    setSeatLimitInput(String(workspace.seatLimit));
    setEditing(true);
  };

  const saveSeatLimit = () => {
    if (!workspace) return;
    const nextSeatLimit = Number(seatLimitInput);
    if (!Number.isInteger(nextSeatLimit) || nextSeatLimit < 1) {
      toast({
        title: "Enter a whole number of at least 1",
        variant: "destructive",
      });
      return;
    }
    if (nextSeatLimit < workspace.activeSeats) {
      toast({
        title: "Licensed seats cannot be below active seats",
        description: `${workspace.activeSeats} seats are currently active.`,
        variant: "destructive",
      });
      return;
    }
    if (nextSeatLimit === workspace.seatLimit) {
      setEditing(false);
      return;
    }
    updateSeatLimit.mutate(nextSeatLimit);
  };

  if (isLoading) {
    return (
      <AppLayout title="Licensing" requireTenant={false}>
        <div className="flex min-h-[55vh] items-center justify-center">
          <Loader2 className="h-7 w-7 animate-spin text-primary" />
        </div>
      </AppLayout>
    );
  }

  if (error || !workspace) {
    return (
      <AppLayout title="Licensing" requireTenant={false}>
        <div className="mx-auto max-w-xl py-12">
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
            <ShieldCheck className="mx-auto h-10 w-10 text-slate-300" />
            <h2 className="mt-4 text-xl font-semibold text-slate-900">
              Licensing access unavailable
            </h2>
            <p className="mt-2 text-sm leading-6 text-slate-500">
              This private workspace is available only to its designated
              licensing administrator.
            </p>
          </div>
        </div>
      </AppLayout>
    );
  }

  const percentUsed = Math.min(
    100,
    (workspace.activeSeats / Math.max(1, workspace.seatLimit)) * 100,
  );
  const isFull = workspace.availableSeats === 0;

  return (
    <AppLayout title="Licensing" requireTenant={false}>
      <div className="mx-auto w-full max-w-5xl space-y-6">
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 bg-gradient-to-r from-blue-50 to-white p-6 md:p-8">
            <div className="flex flex-col gap-5 md:flex-row md:items-start md:justify-between">
              <div className="flex items-start gap-4">
                <div className="rounded-xl bg-primary p-3 text-white shadow-sm">
                  <BadgeCheck className="h-6 w-6" />
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">
                    Private licensing workspace
                  </p>
                  <h2 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">
                    {workspace.organizationName}
                  </h2>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-slate-500">
                    <Building2 className="h-4 w-4" />
                    <span>Organization #{workspace.organizationId}</span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${
                        workspace.organizationStatus === "active"
                          ? "bg-emerald-100 text-emerald-700"
                          : "bg-amber-100 text-amber-700"
                      }`}
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      {workspace.organizationStatus}
                    </span>
                  </div>
                </div>
              </div>
              {!editing && (
                <Button variant="outline" onClick={beginEditing} className="gap-2">
                  <PencilLine className="h-4 w-4" />
                  Edit licensed seats
                </Button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 divide-y divide-slate-100 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            <div className="p-6">
              <p className="text-sm font-medium text-slate-500">Licensed seats</p>
              <p className="mt-2 text-3xl font-bold text-slate-950">
                {workspace.seatLimit}
              </p>
            </div>
            <div className="p-6">
              <p className="text-sm font-medium text-slate-500">Active seats</p>
              <p className="mt-2 text-3xl font-bold text-slate-950">
                {workspace.activeSeats}
              </p>
            </div>
            <div className="p-6">
              <p className="text-sm font-medium text-slate-500">Available seats</p>
              <p
                className={`mt-2 text-3xl font-bold ${
                  isFull ? "text-amber-600" : "text-emerald-600"
                }`}
              >
                {workspace.availableSeats}
              </p>
            </div>
          </div>

          <div className="border-t border-slate-100 p-6 md:p-8">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium text-slate-700">Seat utilization</span>
              <span className="text-slate-500">
                {Math.round(percentUsed)}% used
              </span>
            </div>
            <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-slate-100">
              <div
                className={`h-full rounded-full transition-all ${
                  isFull ? "bg-amber-500" : "bg-primary"
                }`}
                style={{ width: `${percentUsed}%` }}
              />
            </div>
          </div>
        </section>

        {editing && (
          <section className="rounded-2xl border border-blue-200 bg-blue-50/40 p-6 shadow-sm">
            <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
              <div className="max-w-xl">
                <h3 className="flex items-center gap-2 font-semibold text-slate-950">
                  <UsersRound className="h-5 w-5 text-primary" />
                  Update licensed seats
                </h3>
                <p className="mt-2 text-sm leading-6 text-slate-600">
                  The limit cannot be set below the {workspace.activeSeats} seats
                  currently in use. This change is recorded in the audit history.
                </p>
                <label className="mt-4 block text-sm font-medium text-slate-700">
                  Licensed seats
                  <input
                    type="number"
                    min={Math.max(1, workspace.activeSeats)}
                    step={1}
                    value={seatLimitInput}
                    onChange={(event) => setSeatLimitInput(event.target.value)}
                    className="mt-2 block w-full max-w-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-950 shadow-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20"
                  />
                </label>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="ghost"
                  onClick={() => setEditing(false)}
                  disabled={updateSeatLimit.isPending}
                  className="gap-2"
                >
                  <X className="h-4 w-4" />
                  Cancel
                </Button>
                <Button
                  onClick={saveSeatLimit}
                  disabled={updateSeatLimit.isPending}
                  className="gap-2"
                >
                  {updateSeatLimit.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4" />
                  )}
                  Save change
                </Button>
              </div>
            </div>
          </section>
        )}

        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center gap-3 border-b border-slate-100 px-6 py-5">
            <History className="h-5 w-5 text-primary" />
            <div>
              <h3 className="font-semibold text-slate-950">License audit history</h3>
              <p className="text-sm text-slate-500">
                Recent licensing changes for this organization.
              </p>
            </div>
          </div>

          {auditLoading ? (
            <div className="p-10 text-center">
              <Loader2 className="mx-auto h-5 w-5 animate-spin text-slate-400" />
            </div>
          ) : !auditData?.events.length ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No licensing activity has been recorded yet.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {auditData.events.map((event) => (
                <li key={event.id} className="flex gap-4 px-6 py-5">
                  <div className="mt-0.5 rounded-full bg-blue-50 p-2 text-primary">
                    {event.eventType === "private_licensing_seat_limit_changed" ? (
                      <UsersRound className="h-4 w-4" />
                    ) : (
                      <ShieldCheck className="h-4 w-4" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-col justify-between gap-1 sm:flex-row">
                      <p className="font-medium capitalize text-slate-900">
                        {auditTitle(event)}
                      </p>
                      <time className="shrink-0 text-xs text-slate-400">
                        {new Date(event.createdAt).toLocaleString()}
                      </time>
                    </div>
                    {auditDescription(event) && (
                      <p className="mt-1 text-sm text-slate-600">
                        {auditDescription(event)}
                      </p>
                    )}
                    <p className="mt-1 text-xs text-slate-400">
                      Recorded by {event.actorName}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {isFull && (
          <div className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
            <p>
              All licensed seats are currently in use. Increase the limit before
              activating another organization member.
            </p>
          </div>
        )}
      </div>
    </AppLayout>
  );
}