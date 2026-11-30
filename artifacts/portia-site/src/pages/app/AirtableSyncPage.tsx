import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { differenceInCalendarDays, format, formatDistanceToNow } from "date-fns";
import { AlertCircle, AlertTriangle, CheckCircle2, Loader2, RefreshCcw, Table2, UserPlus } from "lucide-react";
import { AppLayout } from "@/components/app/AppLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useAuth } from "@/lib/useAuth";
import { useToast } from "@/hooks/use-toast";
import {
  api,
  type AirtableClientDecision,
  type AirtableSyncPlan,
  type AirtableSyncResult,
  type StaffRosterEntry,
} from "@/lib/api";

const COMMON_CODES = ["97151", "97152", "97153", "97154", "97155", "97156", "97157", "97158"];

const BLOCKED_LABELS: Record<string, string> = {
  incomplete_in_airtable: "Missing dates or units in Airtable",
  client_not_matched: "Match the client first",
  needs_service_code: "Choose a billing code",
};

function formatDate(value: string | null): string {
  return value ? format(new Date(`${value}T00:00:00`), "MMM d, yyyy") : "—";
}

function expiryTone(value: string | null): string {
  if (!value) return "text-muted-foreground";
  const days = differenceInCalendarDays(new Date(`${value}T00:00:00`), new Date());
  if (days < 0) return "text-red-700 font-semibold";
  if (days <= 30) return "text-amber-700 font-semibold";
  return "text-foreground";
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="bg-card border border-border rounded-xl overflow-hidden">
      <div className="px-4 py-3 border-b border-border">
        <h3 className="font-semibold text-sm">{title}</h3>
        {hint && <p className="text-xs text-muted-foreground mt-0.5">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

export default function AirtableSyncPage() {
  const { user } = useAuth();
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const isAdmin = user?.role === "org_admin" || user?.role === "admin";

  useEffect(() => {
    if (user && !isAdmin) navigate("/app", { replace: true });
  }, [user, isAdmin, navigate]);

  const status = useQuery({ queryKey: ["airtable-status"], queryFn: api.airtable.status, enabled: isAdmin });
  const roster = useQuery({ queryKey: ["staff-roster"], queryFn: api.airtable.roster, enabled: isAdmin });

  const [clientDecisions, setClientDecisions] = useState<Record<string, AirtableClientDecision>>({});
  const [createNames, setCreateNames] = useState<Record<string, string>>({});
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<{ plan: AirtableSyncPlan; learners: { id: number; name: string }[] } | null>(null);
  const [result, setResult] = useState<AirtableSyncResult | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [invited, setInvited] = useState<Set<string>>(new Set());

  const decisions = useMemo(() => {
    const clients: Record<string, AirtableClientDecision> = {};
    for (const [id, decision] of Object.entries(clientDecisions)) {
      clients[id] = decision.action === "create" ? { action: "create", name: (createNames[id] ?? "").trim() || decision.name } : decision;
    }
    const authorizationCodes = Object.fromEntries(Object.entries(codes).filter(([, code]) => code.trim()));
    return { clients, authorizationCodes };
  }, [clientDecisions, createNames, codes]);

  const previewMutation = useMutation({
    mutationFn: () => api.airtable.preview(decisions),
    onSuccess: (data) => { setPreview(data); setResult(null); },
    onError: (error: Error) => toast({ title: "Could not read Airtable", description: error.message, variant: "destructive" }),
  });

  const syncMutation = useMutation({
    mutationFn: () => api.airtable.sync(decisions),
    onSuccess: ({ result: summary }) => {
      setResult(summary);
      setConfirming(false);
      setClientDecisions({});
      setCodes({});
      queryClient.invalidateQueries({ queryKey: ["airtable-status"] });
      queryClient.invalidateQueries({ queryKey: ["staff-roster"] });
      previewMutation.mutate();
    },
    onError: (error: Error) => {
      setConfirming(false);
      toast({ title: "Sync failed", description: error.message, variant: "destructive" });
    },
  });

  const inviteMutation = useMutation({
    mutationFn: (staff: AirtableSyncPlan["staff"][number]) => api.invitations.staff.create({
      email: staff.email!,
      role: staff.invitation!.role,
      ...(staff.invitation!.role === "rbt" ? { btLevel: staff.invitation!.btLevel } : {}),
    }),
    onSuccess: (_data, staff) => {
      setInvited((current) => new Set(current).add(staff.airtableId));
      toast({ title: "Invitation sent", description: `${staff.name} was invited to Portia.` });
    },
    onError: (error: Error) => toast({ title: "Could not invite", description: error.message, variant: "destructive" }),
  });

  if (user && !isAdmin) return null;
  const plan = preview?.plan;

  const selectValue = (client: AirtableSyncPlan["clients"][number]): string => {
    const decision = clientDecisions[client.airtableId];
    if (decision) return decision.action === "link" ? `link:${decision.learnerId}` : decision.action;
    const resolution = client.resolution;
    if (resolution.type === "linked") return `link:${resolution.learnerId}`;
    if (resolution.type === "ignored") return "ignore";
    if (resolution.type === "create") return "create";
    return "";
  };

  const setSelect = (client: AirtableSyncPlan["clients"][number], value: string) => {
    setClientDecisions((current) => {
      const next = { ...current };
      if (value.startsWith("link:")) next[client.airtableId] = { action: "link", learnerId: Number(value.slice(5)) };
      else if (value === "create") {
        next[client.airtableId] = { action: "create", name: createNames[client.airtableId] || client.code || "New learner" };
        setCreateNames((names) => ({ ...names, [client.airtableId]: names[client.airtableId] ?? client.code ?? "" }));
      } else if (value === "ignore") next[client.airtableId] = { action: "ignore" };
      else delete next[client.airtableId];
      return next;
    });
  };

  const pendingChanges = Object.keys(clientDecisions).length + Object.keys(decisions.authorizationCodes).length;

  return (
    <AppLayout title="Airtable Sync">
      <div className="flex flex-col gap-4 max-w-6xl mx-auto w-full">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 bg-card p-4 rounded-xl border border-border shadow-sm">
          <div>
            <h2 className="text-xl font-bold text-foreground flex items-center gap-2">
              <Table2 className="w-5 h-5 text-teal-600 dark:text-teal-400" /> Airtable Sync
            </h2>
            <p className="text-sm text-muted-foreground mt-1 max-w-2xl">
              Brings clients, CMDE/ITP dates, staff and credentials, authorizations, and the supervision log from the
              ACCS OPERATIONS base into Portia. Airtable stays the source for these; Portia never changes Airtable and
              the sync never deletes anything in Portia.
            </p>
            {status.data?.lastSyncedAt && (
              <p className="text-xs text-muted-foreground mt-1">
                Last synced {formatDistanceToNow(new Date(status.data.lastSyncedAt), { addSuffix: true })}
              </p>
            )}
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" className="gap-2" disabled={!status.data?.configured || previewMutation.isPending} onClick={() => previewMutation.mutate()}>
              {previewMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCcw className="w-4 h-4" />}
              {plan ? "Refresh preview" : "Check Airtable"}
            </Button>
            <Button size="sm" disabled={!plan || syncMutation.isPending || plan.conflicts.learnersLinkedTwice.length > 0} onClick={() => setConfirming(true)}>
              Sync now
            </Button>
          </div>
        </div>

        {status.data && !status.data.configured && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-900 space-y-1">
            <p className="font-semibold flex items-center gap-2"><AlertTriangle className="w-4 h-4" /> Airtable isn't connected yet</p>
            <p>
              In Airtable, create a personal access token with the <code>data.records:read</code> scope and access to the
              ACCS OPERATIONS base. Add it in Replit → Secrets as <code>AIRTABLE_TOKEN</code>, then restart the app.
            </p>
          </div>
        )}

        {result && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 text-sm text-emerald-900">
            <p className="font-semibold flex items-center gap-2"><CheckCircle2 className="w-4 h-4" /> Sync complete</p>
            <p className="mt-1">
              Learners: {result.learnersUpdated} updated, {result.learnersCreated} created, {result.clientsIgnored} not imported.
              {" "}BT assignments added: {result.assignmentsAdded}. Staff records: {result.staffSynced}.
              {" "}Authorizations: {result.authorizationsCreated} added, {result.authorizationsUpdated} updated.
              {" "}Supervision entries: {result.supervisionCreated} added, {result.supervisionUpdated} updated.
            </p>
            {(result.skipped.clientsUnmatched + result.skipped.authorizations + result.skipped.supervision) > 0 && (
              <p className="mt-1 text-emerald-800">
                Skipped: {result.skipped.clientsUnmatched} unmatched clients, {result.skipped.authorizations} authorizations,
                {" "}{result.skipped.supervision} supervision entries. See below for what each needs.
              </p>
            )}
          </div>
        )}

        {plan && plan.conflicts.learnersLinkedTwice.length > 0 && (
          <div className="flex items-center gap-2 text-sm text-destructive bg-destructive/10 border border-destructive/30 rounded-lg p-3">
            <AlertCircle className="w-4 h-4 shrink-0" /> The same Portia learner is matched to two Airtable clients. Change one before syncing.
          </div>
        )}

        {plan && (
          <>
            <Section
              title={`Clients (${plan.summary.clients.linked + plan.summary.clients.toCreate} of ${plan.summary.clients.total} will sync)`}
              hint="Match each Airtable client code to its Portia learner once; the match is remembered. Suggestions are based on the learner's name, so check them."
            >
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-xs text-muted-foreground">
                    <tr>
                      <th className="text-left font-medium px-3 py-2">Airtable code</th>
                      <th className="text-left font-medium px-3 py-2">Status</th>
                      <th className="text-left font-medium px-3 py-2">Payer</th>
                      <th className="text-left font-medium px-3 py-2">CMDE / ITP</th>
                      <th className="text-left font-medium px-3 py-2 w-72">Portia learner</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plan.clients.map((client) => {
                      const value = selectValue(client);
                      const suggestion = client.resolution.type === "unmatched" ? client.resolution.suggestedLearnerId : null;
                      return (
                        <tr key={client.airtableId} className="border-t border-border align-top">
                          <td className="px-3 py-2 font-mono">{client.code ?? <span className="text-muted-foreground italic">no code</span>}</td>
                          <td className="px-3 py-2 capitalize">{client.status?.replace("_", " ") ?? "—"}</td>
                          <td className="px-3 py-2">{client.payer ?? "—"}</td>
                          <td className="px-3 py-2 text-xs">{formatDate(client.cmdeDate)} / {formatDate(client.itpDate)}</td>
                          <td className="px-3 py-2 space-y-1">
                            <select
                              value={value}
                              onChange={(e) => setSelect(client, e.target.value)}
                              className={`w-full rounded-md border px-2 py-1.5 text-sm bg-background ${value === "" ? "border-amber-400" : "border-border"}`}
                              aria-label={`Portia learner for ${client.code ?? "client"}`}
                            >
                              <option value="">— Not matched yet —</option>
                              {preview!.learners.map((learner) => (
                                <option key={learner.id} value={`link:${learner.id}`}>
                                  {learner.name}{learner.id === suggestion ? " (suggested)" : ""}
                                </option>
                              ))}
                              <option value="create">Create a new learner…</option>
                              <option value="ignore">Don't import</option>
                            </select>
                            {value === "" && suggestion != null && (
                              <button type="button" className="text-xs text-primary hover:underline" onClick={() => setSelect(client, `link:${suggestion}`)}>
                                Use suggestion: {preview!.learners.find((l) => l.id === suggestion)?.name}
                              </button>
                            )}
                            {value === "create" && (
                              <Input
                                value={createNames[client.airtableId] ?? ""}
                                onChange={(e) => setCreateNames((names) => ({ ...names, [client.airtableId]: e.target.value }))}
                                placeholder="Learner's full name"
                                className="h-8"
                              />
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Section>

            <Section
              title={`Authorizations (${plan.summary.authorizations.ready} of ${plan.summary.authorizations.total} ready)`}
              hint="Airtable doesn't record the billing code, so pick it once per authorization. Units used are calculated by Portia from session notes."
            >
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-xs text-muted-foreground">
                    <tr>
                      <th className="text-left font-medium px-3 py-2">Auth #</th>
                      <th className="text-left font-medium px-3 py-2">Client</th>
                      <th className="text-left font-medium px-3 py-2">Dates</th>
                      <th className="text-right font-medium px-3 py-2">Units</th>
                      <th className="text-left font-medium px-3 py-2 w-40">Billing code</th>
                      <th className="text-left font-medium px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plan.authorizations.length === 0 && (
                      <tr><td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">No authorizations in Airtable.</td></tr>
                    )}
                    {plan.authorizations.map((auth) => (
                      <tr key={auth.airtableId} className="border-t border-border">
                        <td className="px-3 py-2">{auth.authNumber ?? "—"}</td>
                        <td className="px-3 py-2 font-mono">{auth.clientCode ?? "—"}</td>
                        <td className="px-3 py-2 text-xs">{formatDate(auth.startDate)} – {formatDate(auth.endDate)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{auth.unitsApproved ?? "—"}</td>
                        <td className="px-3 py-2">
                          <Input
                            list="airtable-billing-codes"
                            value={codes[auth.airtableId] ?? auth.serviceCode ?? ""}
                            onChange={(e) => setCodes((current) => ({ ...current, [auth.airtableId]: e.target.value }))}
                            placeholder="e.g. 97153"
                            className="h-8 font-mono"
                          />
                        </td>
                        <td className="px-3 py-2 text-xs">
                          {auth.blocked
                            ? <span className="text-amber-700">{BLOCKED_LABELS[auth.blocked]}</span>
                            : <span className="text-emerald-700">{auth.existingAuthorizationId ? "Will update" : "Will add"}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <datalist id="airtable-billing-codes">
                  {COMMON_CODES.map((code) => <option key={code} value={code} />)}
                </datalist>
              </div>
            </Section>

            <Section
              title={`Staff (${plan.summary.staff.inPortia} of ${plan.summary.staff.total} have Portia accounts)`}
              hint="Matched to Portia accounts by email. Credentials sync for everyone; assignments and supervision need a Portia account. Invitations are only sent when you click Invite."
            >
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-xs text-muted-foreground">
                    <tr>
                      <th className="text-left font-medium px-3 py-2">Name</th>
                      <th className="text-left font-medium px-3 py-2">Role</th>
                      <th className="text-left font-medium px-3 py-2">Airtable status</th>
                      <th className="text-left font-medium px-3 py-2">Portia</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plan.staff.map((staff) => (
                      <tr key={staff.airtableId} className="border-t border-border">
                        <td className="px-3 py-2">
                          <div className="font-medium">{staff.name}</div>
                          <div className="text-xs text-muted-foreground">{staff.email ?? "No email in Airtable"}</div>
                        </td>
                        <td className="px-3 py-2">{staff.role ?? "—"}</td>
                        <td className="px-3 py-2">{staff.status ?? "—"}</td>
                        <td className="px-3 py-2">
                          {staff.memberUserId ? (
                            <span className="text-emerald-700 text-xs flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> In Portia ({staff.memberRole})</span>
                          ) : invited.has(staff.airtableId) ? (
                            <span className="text-xs text-muted-foreground">Invited</span>
                          ) : staff.invitation ? (
                            <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" disabled={inviteMutation.isPending} onClick={() => inviteMutation.mutate(staff)}>
                              <UserPlus className="w-3 h-3" /> Invite as {staff.invitation.role === "bcba" ? "BCBA" : `RBT level ${staff.invitation.btLevel}`}
                            </Button>
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              {!staff.email ? "Add an email in Airtable" : staff.status === "Inactive" ? "Inactive" : "Invite from the Team page"}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>

            <Section title={`Supervision log (${plan.summary.supervision.ready} of ${plan.summary.supervision.total} entries ready)`}>
              <div className="px-4 py-3 text-sm space-y-1">
                <p>Entries feed the EIDBI 1:16 page. Each entry needs both the supervisor and the staff member to have Portia accounts.</p>
                {plan.summary.supervision.staffNotInPortia > 0 && (
                  <p className="text-amber-700">{plan.summary.supervision.staffNotInPortia} entries wait for staff to join Portia; they'll come in on a later sync.</p>
                )}
                {plan.summary.supervision.incomplete > 0 && (
                  <p className="text-amber-700">{plan.summary.supervision.incomplete} entries are missing a date or hours in Airtable.</p>
                )}
                <p className="text-xs text-muted-foreground">
                  Keep logging supervision in Airtable while you sync it; entries added directly in Portia aren't matched to Airtable and would be counted twice.
                </p>
              </div>
            </Section>
          </>
        )}

        <Section title="Staff credentials (from Airtable)" hint="Red: expired. Amber: expires within 30 days.">
          {roster.isLoading ? (
            <div className="p-4"><div className="h-10 rounded bg-slate-100 animate-pulse" /></div>
          ) : !roster.data?.roster.length ? (
            <p className="px-4 py-6 text-sm text-muted-foreground text-center">Nothing synced yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-xs text-muted-foreground">
                  <tr>
                    <th className="text-left font-medium px-3 py-2">Name</th>
                    <th className="text-left font-medium px-3 py-2">Role</th>
                    <th className="text-left font-medium px-3 py-2">Status</th>
                    <th className="text-left font-medium px-3 py-2">Hired</th>
                    <th className="text-left font-medium px-3 py-2">Background study</th>
                    <th className="text-left font-medium px-3 py-2">CPR</th>
                    <th className="text-left font-medium px-3 py-2">First aid</th>
                    <th className="text-right font-medium px-3 py-2">Training h</th>
                  </tr>
                </thead>
                <tbody>
                  {roster.data.roster.map((entry: StaffRosterEntry) => (
                    <tr key={entry.id} className="border-t border-border">
                      <td className="px-3 py-2 font-medium">{entry.name}</td>
                      <td className="px-3 py-2">{entry.role ?? "—"}</td>
                      <td className="px-3 py-2">{entry.status ?? "—"}</td>
                      <td className="px-3 py-2 text-xs">{formatDate(entry.hireDate)}</td>
                      <td className={`px-3 py-2 text-xs ${entry.backgroundStudyStatus && entry.backgroundStudyStatus !== "Cleared" ? "text-amber-700 font-semibold" : ""}`}>
                        {entry.backgroundStudyStatus ?? "—"}{entry.backgroundStudyDate ? ` · ${formatDate(entry.backgroundStudyDate)}` : ""}
                      </td>
                      <td className={`px-3 py-2 text-xs ${expiryTone(entry.cprExpiresOn)}`}>{formatDate(entry.cprExpiresOn)}</td>
                      <td className={`px-3 py-2 text-xs ${expiryTone(entry.firstAidExpiresOn)}`}>{formatDate(entry.firstAidExpiresOn)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{entry.annualTrainingHours ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      </div>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent className="rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Sync from Airtable now?</AlertDialogTitle>
            <AlertDialogDescription>
              {plan && <>
                {plan.summary.clients.linked} learners will be updated{plan.summary.clients.toCreate > 0 && `, ${plan.summary.clients.toCreate} created`}
                {plan.summary.clients.unmatched > 0 && ` (${plan.summary.clients.unmatched} unmatched clients are skipped)`}.
                {" "}{plan.summary.authorizations.ready} authorizations and {plan.summary.supervision.ready} supervision entries will be added or updated,
                {" "}and staff credentials refreshed. Status, payer, start date, setting, and CMDE/ITP dates on matched learners are replaced with Airtable's.
                {pendingChanges > 0 && " Your matches and billing codes will be saved."}
              </>}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-xl">Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => syncMutation.mutate()} className="rounded-xl">
              {syncMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : "Sync now"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppLayout>
  );
}
