import { useState, useEffect, useCallback } from "react";
import { AppLayout } from "@/components/app/AppLayout";
import { api, type TeamMember, type Invitation } from "@/lib/api";
import { useAuth } from "@/lib/useAuth";
import {
  Users, ShieldCheck, UserX, Trash2, UserCheck,
  AlertTriangle, Clock, CheckCircle, X, Loader2, Plus, Mail, BadgeCheck,
  ChevronDown, ChevronRight, UserRound
} from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { ComplianceHistoryDialog } from "@/components/app/ComplianceHistoryDialog";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/hooks/use-toast";

const ROLES = [
  { value: "admin", label: "Admin", color: "bg-amber-100 text-amber-800 border-amber-200" },
  { value: "org_admin", label: "Org Admin", color: "bg-amber-100 text-amber-800 border-amber-200" },
  { value: "bcba",  label: "BCBA",  color: "bg-blue-100 text-blue-800 border-blue-200" },
  { value: "rbt",   label: "RBT",   color: "bg-green-100 text-green-800 border-green-200" },
];

const BT_LEVELS = [
  {
    value: "1",
    label: "Level 1",
    description: "Can observe & direct Level 1 or Level 2 sessions (97155)",
    color: "bg-indigo-100 text-indigo-800 border-indigo-200",
  },
  {
    value: "2",
    label: "Level 2",
    description: "Can observe & direct Level 2 sessions only (97155)",
    color: "bg-purple-100 text-purple-800 border-purple-200",
  },
];

function rolePill(role: string) {
  const r = ROLES.find((x) => x.value === role) ?? ROLES.find((x) => x.value === "bcba");
  return (
    <span className={`text-xs font-semibold border px-2 py-0.5 rounded-full ${r?.color}`}>
      {r?.label ?? role}
    </span>
  );
}

function levelPill(level: string | null) {
  if (!level) return null;
  const l = BT_LEVELS.find((x) => x.value === level);
  if (!l) return null;
  return (
    <span className={`text-xs font-semibold border px-2 py-0.5 rounded-full ${l.color}`}>
      {l.label}
    </span>
  );
}

type ConfirmAction =
  | { kind: "deactivate"; member: TeamMember }
  | { kind: "reactivate"; member: TeamMember }
  | { kind: "remove";     member: TeamMember };

export default function TeamPage() {
  const { user, platformAdmin } = useAuth();
  const queryClient = useQueryClient();
  const isAdmin = user?.role === "admin" || user?.role === "org_admin";
  const isSuperAdmin = platformAdmin;
  const isBcba = user?.role === "bcba";
  const canManageCompliance = isAdmin || isBcba;

  const { data: teamData, isLoading: teamLoading, error: teamError } = useQuery({
    queryKey: ["team"],
    queryFn: () => api.team.list(),
  });

  const { data: invData, isLoading: invLoading } = useQuery({
    queryKey: ["staffInvitations"],
    queryFn: () => api.invitations.staff.list(),
    enabled: isAdmin,
  });

  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmAction | null>(null);
  const [actionPending, setActionPending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Invite dialog
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("bcba");
  const [inviteLevel, setInviteLevel] = useState("");

  const inviteStaff = useMutation({
    mutationFn: (data: { email: string; role: string; btLevel?: string }) =>
      api.invitations.staff.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["staffInvitations"] });
      setInviteOpen(false);
      setInviteEmail("");
      setInviteRole("bcba");
      setInviteLevel("");
      toast({ title: "Invitation sent!" });
    },
    onError: (err: any) => {
      toast({ title: "Failed to send invitation", description: err.message, variant: "destructive" });
    }
  });

  const resendInv = useMutation({
    mutationFn: (id: number) => api.invitations.staff.resend(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["staffInvitations"] });
      toast({ title: "Invitation resent!" });
    },
    onError: (err: any) => {
      toast({ title: "Failed to resend", description: err.message, variant: "destructive" });
    }
  });

  // Inline edit state for compliance details
  const [editingCompliance, setEditingCompliance] = useState<string | null>(null);
  const [complianceForm, setComplianceForm] = useState<{ credentialNumber: string; credentialExpiresOn: string; btLevel: string }>({ credentialNumber: "", credentialExpiresOn: "", btLevel: "" });
  const [complianceError, setComplianceError] = useState<string | null>(null);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [expandedCaseloads, setExpandedCaseloads] = useState<Set<string>>(
    () => new Set(),
  );

  const toggleCaseload = (userId: string) => {
    setExpandedCaseloads((current) => {
      const next = new Set(current);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  };

  const handleRoleChangeSelect = async (userId: string, role: string) => {
    if (!isAdmin) return;
    setUpdatingId(userId);
    setActionError(null);
    try {
      await api.team.setRole(userId, role, null);
      queryClient.invalidateQueries({ queryKey: ["team"] });
    } catch (e: any) {
      setActionError(e?.message || "Failed to update role.");
    } finally {
      setUpdatingId(null);
    }
  };

  const handleApproveAuthorization = async (member: TeamMember) => {
    if (!isAdmin) return;
    setUpdatingId(member.id + "-authorization");
    setActionError(null);
    try {
      await api.team.approveAuthorization(member.id);
      await queryClient.invalidateQueries({ queryKey: ["team"] });
      toast({
        title: "Team member approved",
        description: `${displayName(member)} now has an administrator approval badge.`,
      });
    } catch (e: any) {
      setActionError(e?.message || "Failed to approve team member.");
    } finally {
      setUpdatingId(null);
    }
  };

  const openComplianceEdit = (m: TeamMember) => {
    setEditingCompliance(m.id);
    setComplianceForm({
      credentialNumber: m.credentialNumber ?? "",
      credentialExpiresOn: m.credentialExpiresOn ?? "",
      btLevel: m.btLevel ?? "",
    });
    setComplianceError(null);
  };

  const handleSaveCompliance = async (userId: string) => {
    if (!canManageCompliance) return;
    if (complianceForm.btLevel === "") {
      setComplianceError("Level 1 or Level 2 must be selected for RBTs.");
      return;
    }
    setUpdatingId(userId + "-compliance");
    setComplianceError(null);
    try {
      await api.team.updateCompliance(userId, {
        btLevel: complianceForm.btLevel || null,
        credentialNumber: complianceForm.credentialNumber || null,
        credentialExpiresOn: complianceForm.credentialExpiresOn || null,
      });
      queryClient.invalidateQueries({ queryKey: ["team"] });
      setEditingCompliance(null);
    } catch (e: any) {
      setComplianceError(e?.message || "Failed to update compliance details.");
    } finally {
      setUpdatingId(null);
    }
  };

  const handleConfirm = async () => {
    if (!confirm) return;
    setActionPending(true);
    setActionError(null);
    try {
      if (confirm.kind === "deactivate") {
        await api.team.setStatus(confirm.member.id, "deactivated");
      } else if (confirm.kind === "reactivate") {
        await api.team.setStatus(confirm.member.id, "active");
      } else if (confirm.kind === "remove") {
        await api.team.remove(confirm.member.id);
      }
      queryClient.invalidateQueries({ queryKey: ["team"] });
      setConfirm(null);
    } catch (e: any) {
      setActionError(e?.message ?? "Something went wrong. Please try again.");
    } finally {
      setActionPending(false);
    }
  };

  const displayName = (m: TeamMember) =>
    [m.firstName, m.lastName].filter(Boolean).join(" ")
      || m.email
      || `Team member ${m.id.slice(-6)}`;

  const members = teamData?.members ?? [];
  const invitations = invData?.invitations ?? [];

  const activeAdmins   = members.filter((m) => (m.role === "admin" || m.role === "org_admin") && m.status === "active");
  const activeTherapists = members.filter((m) => m.role !== "admin" && m.role !== "org_admin" && m.status === "active");
  const deactivated    = members.filter((m) => m.status === "deactivated");

  /* ── Active member card ── */
  const MemberCard = ({ m }: { m: TeamMember }) => {
    const name = displayName(m);
    const isRbt = m.role === "rbt";
    const isDeactivated = m.status === "deactivated";
    const updatingRole  = updatingId === m.id;
    const isSelf = m.id === user?.id;
    const canViewCaseload = canManageCompliance && isRbt && !isDeactivated && Array.isArray(m.caseload);
    const caseloadExpanded = expandedCaseloads.has(m.id);

    return (
      <div className={`bg-white rounded-xl border p-4 space-y-3 transition-opacity
        ${isDeactivated ? "opacity-60 border-rose-200 bg-rose-50/40" : "border-border"}`}>
        <div className="flex items-center gap-3">
          {m.profileImageUrl ? (
            <img src={m.profileImageUrl} className="w-11 h-11 rounded-full shrink-0 object-cover" alt={name} />
          ) : (
            <div className={`w-11 h-11 rounded-full flex items-center justify-center shrink-0
              ${isDeactivated ? "bg-rose-100" : "bg-primary/10"}`}>
              <span className={`font-bold text-sm ${isDeactivated ? "text-rose-400" : "text-primary"}`}>
                {name.charAt(0).toUpperCase()}
              </span>
            </div>
          )}

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <p className={`font-semibold truncate ${isDeactivated ? "line-through text-muted-foreground" : "text-foreground"}`}>
                {name}
              </p>
              {!isAdmin && levelPill(m.btLevel)}
              {isDeactivated && (
                <span className="text-[10px] font-bold uppercase tracking-wide text-rose-600 bg-rose-100 border border-rose-200 px-1.5 py-0.5 rounded-full">
                  Deactivated
                </span>
              )}
              {!isDeactivated && m.approvedAt ? (
                <span
                  className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-emerald-700 bg-emerald-100 border border-emerald-200 px-1.5 py-0.5 rounded-full"
                  title="Confirmed by an organization administrator"
                >
                  <BadgeCheck className="w-3 h-3" /> Approved
                </span>
              ) : !isDeactivated ? (
                <span
                  className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-amber-700 bg-amber-100 border border-amber-200 px-1.5 py-0.5 rounded-full"
                  title="Access is active; administrator confirmation is still pending"
                >
                  <Clock className="w-3 h-3" /> Awaiting approval
                </span>
              ) : null}
            </div>
            {m.email && <p className="text-xs text-muted-foreground truncate">{m.email}</p>}
          </div>

          <div className="shrink-0 flex items-center gap-2">
            {isAdmin && !isDeactivated ? (
              <select
                value={m.role}
                disabled={updatingRole}
                onChange={(e) => handleRoleChangeSelect(m.id, e.target.value)}
                className={`text-xs font-medium border rounded-lg px-2 py-1 cursor-pointer focus:outline-none focus:ring-2 focus:ring-primary/30
                  ${ROLES.find((r) => r.value === m.role)?.color ?? ""}
                  ${updatingRole ? "opacity-50" : ""}`}
              >
                {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
            ) : (
              rolePill(m.role)
            )}
          </div>
        </div>

        {isRbt && !isDeactivated && (
          <div className="pl-14 pt-2 border-t border-border/40 mt-1">
            {editingCompliance === m.id ? (
              <div className="space-y-3 bg-slate-50/50 p-3 rounded-xl border border-slate-200/60">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-foreground">Edit Compliance Details</p>
                  <button onClick={() => setEditingCompliance(null)} className="text-xs text-muted-foreground hover:text-foreground">Cancel</button>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">BT Level</label>
                  <select
                    value={complianceForm.btLevel}
                    onChange={(e) => setComplianceForm((f) => ({ ...f, btLevel: e.target.value }))}
                    className="w-full text-xs font-medium border rounded-lg px-2 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-primary/30"
                  >
                    <option value="">Not set</option>
                    {BT_LEVELS.map((lv) => (
                      <option key={lv.value} value={lv.value}>{lv.label} - {lv.description}</option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-muted-foreground">Credential Number</label>
                    <input
                      type="text"
                      placeholder="e.g. RBT-12-34567"
                      value={complianceForm.credentialNumber}
                      onChange={(e) => setComplianceForm((f) => ({ ...f, credentialNumber: e.target.value }))}
                      className="w-full text-xs font-medium border rounded-lg px-2 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-primary/30"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-muted-foreground">Expires On</label>
                    <input
                      type="date"
                      value={complianceForm.credentialExpiresOn}
                      onChange={(e) => setComplianceForm((f) => ({ ...f, credentialExpiresOn: e.target.value }))}
                      className="w-full text-xs font-medium border rounded-lg px-2 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-primary/30"
                    />
                  </div>
                </div>

                {complianceError && (
                  <p className="text-xs text-destructive bg-destructive/10 p-2 rounded-lg">{complianceError}</p>
                )}

                <div className="pt-1 flex justify-end">
                  <Button size="sm" className="h-7 text-xs rounded-lg" disabled={updatingId === m.id + "-compliance"} onClick={() => handleSaveCompliance(m.id)}>
                    {updatingId === m.id + "-compliance" ? "Saving..." : "Save Details"}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Compliance</p>
                  {canManageCompliance && (
                    <button onClick={() => openComplianceEdit(m)} className="text-[10px] text-primary hover:underline font-medium ml-2">Edit</button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs text-muted-foreground">Level:</span>
                    {m.btLevel ? levelPill(m.btLevel) : <span className="text-xs text-muted-foreground/70 italic">Not set</span>}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs text-muted-foreground">Credential:</span>
                    {m.credentialNumber ? (
                      <span className="text-xs font-medium font-mono text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded">{m.credentialNumber}</span>
                    ) : (
                      <span className="text-xs text-muted-foreground/70 italic">None</span>
                    )}
                  </div>
                  {m.credentialExpiresOn && (
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs text-muted-foreground">Expires:</span>
                      <span className="text-xs font-medium text-slate-700">{m.credentialExpiresOn}</span>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {canViewCaseload && (
          <div className="pl-14 pt-2 border-t border-border/50">
            <button
              type="button"
              onClick={() => toggleCaseload(m.id)}
              aria-expanded={caseloadExpanded}
              aria-controls={`caseload-${m.id}`}
              className="w-full flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-slate-50 transition-colors"
            >
              <span className="flex items-center gap-2 text-xs font-semibold text-foreground">
                <UserRound className="w-3.5 h-3.5 text-primary" />
                {m.caseload!.length} assigned learner{m.caseload!.length === 1 ? "" : "s"}
              </span>
              {caseloadExpanded
                ? <ChevronDown className="w-4 h-4 text-muted-foreground" />
                : <ChevronRight className="w-4 h-4 text-muted-foreground" />}
            </button>
            {caseloadExpanded && (
              <div id={`caseload-${m.id}`} className="mt-1 ml-2">
                {m.caseload!.length === 0 ? (
                  <p className="px-2 py-2 text-xs text-muted-foreground">No learners are currently assigned.</p>
                ) : (
                  <ul className="space-y-1 border-l border-border pl-3">
                    {m.caseload!.map((learner) => (
                      <li key={learner.id}>
                        <Link
                          href={`/app/learners/${learner.id}`}
                          className="inline-flex rounded px-2 py-1 text-sm font-medium text-primary hover:bg-primary/5 hover:underline focus:outline-none focus:ring-2 focus:ring-primary/30"
                        >
                          {learner.name}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}

        {isAdmin && !isSelf && (
          <div className="flex items-center gap-2 pl-14 pt-1 border-t border-border/50 mt-1">
            {isDeactivated ? (
              <>
                <button type="button" onClick={() => setConfirm({ kind: "reactivate", member: m })}
                  className="flex items-center gap-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 px-2 py-1 rounded-lg transition-colors">
                  <UserCheck className="w-3.5 h-3.5" /> Reactivate
                </button>
                {isSuperAdmin && (
                  <button type="button" onClick={() => setConfirm({ kind: "remove", member: m })}
                    className="flex items-center gap-1 text-xs font-medium text-destructive hover:bg-destructive/10 px-2 py-1 rounded-lg transition-colors">
                    <Trash2 className="w-3.5 h-3.5" /> Remove permanently
                  </button>
                )}
              </>
            ) : (
              <>
                {!m.approvedAt && (
                  <button
                    type="button"
                    onClick={() => handleApproveAuthorization(m)}
                    disabled={updatingId === m.id + "-authorization"}
                    className="flex items-center gap-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-50 px-2 py-1 rounded-lg transition-colors"
                  >
                    {updatingId === m.id + "-authorization" ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <UserCheck className="w-3.5 h-3.5" />
                    )}
                    Approve
                  </button>
                )}
                <button type="button" onClick={() => setConfirm({ kind: "deactivate", member: m })}
                  className="flex items-center gap-1 text-xs font-medium text-rose-700 hover:bg-rose-50 px-2 py-1 rounded-lg transition-colors">
                  <UserX className="w-3.5 h-3.5" /> Deactivate
                </button>
              </>
            )}
          </div>
        )}
      </div>
    );
  };

  const confirmMeta = confirm
    ? confirm.kind === "deactivate"
      ? {
          title: "Deactivate team member?",
          body: `${displayName(confirm.member)} will be blocked from the platform immediately. Their data is preserved. You can reactivate them at any time.`,
          cta: "Deactivate", ctaClass: "bg-rose-600 hover:bg-rose-700 text-white",
          icon: <UserX className="w-5 h-5 text-rose-600" />,
        }
      : confirm.kind === "reactivate"
      ? {
          title: "Reactivate team member?",
          body: `${displayName(confirm.member)} will regain access to the platform with their previous role and data intact.`,
          cta: "Reactivate", ctaClass: "bg-emerald-600 hover:bg-emerald-700 text-white",
          icon: <UserCheck className="w-5 h-5 text-emerald-600" />,
        }
      : {
          title: "Permanently remove team member?",
          body: `This will delete ${displayName(confirm.member)}'s account. Their session notes and trial data remain on record, but they cannot sign in again and this cannot be undone.`,
          cta: "Remove permanently", ctaClass: "bg-destructive hover:bg-destructive/90 text-destructive-foreground",
          icon: <AlertTriangle className="w-5 h-5 text-destructive" />,
        }
    : null;

  const activeCount = activeAdmins.length + activeTherapists.length;

  return (
    <AppLayout title="Team">
      <div className="max-w-3xl mx-auto space-y-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-2xl font-bold text-foreground">Team</h2>
            <p className="text-muted-foreground text-sm mt-1">
              {activeCount} active member{activeCount !== 1 ? "s" : ""}
              {deactivated.length > 0 && ` · ${deactivated.length} deactivated`}
            </p>
            {!isAdmin && (
              <p className="text-xs bg-amber-50 text-amber-700 border border-amber-200 px-2 py-0.5 rounded-full mt-2 inline-block">
                Role and access changes require Admin access
              </p>
            )}
          </div>
          <div className="flex gap-2">
            {canManageCompliance && (
              <Button variant="outline" className="rounded-xl gap-2" onClick={() => setHistoryOpen(true)}>
                <ShieldCheck className="w-4 h-4" /> Compliance History
              </Button>
            )}
            {isAdmin && (
              <Button onClick={() => setInviteOpen(true)} className="rounded-xl gap-2">
                <Plus className="w-4 h-4" /> Invite Staff
              </Button>
            )}
          </div>
        </div>

        {teamLoading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => <div key={i} className="h-20 bg-white rounded-xl border animate-pulse" />)}
          </div>
        ) : teamError ? (
          <div className="text-center py-14 bg-white rounded-2xl border border-destructive/20 bg-destructive/5">
            <AlertTriangle className="w-10 h-10 text-destructive/40 mx-auto mb-3" />
            <p className="font-medium text-destructive">{(teamError as Error).message}</p>
          </div>
        ) : (
          <>
            {/* Invitations Section */}
            {isAdmin && invitations.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center gap-2 mb-2">
                  <Mail className="w-4 h-4 text-primary" />
                  <h3 className="text-sm font-semibold text-foreground">Invitations</h3>
                  <span className="text-xs bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded-full font-medium">{invitations.length}</span>
                </div>
                <div className="bg-white rounded-xl border border-border overflow-hidden">
                  <ul className="divide-y divide-border">
                    {invitations.map(inv => (
                      <li key={inv.id} className="p-4 flex items-center justify-between gap-4">
                        <div>
                          <p className="font-medium text-sm text-foreground">{inv.email}</p>
                          <div className="flex gap-2 items-center mt-1">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">{inv.role.replace('_', ' ')}</span>
                            <span className={`text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded
                              ${inv.status === 'accepted' ? 'bg-emerald-100 text-emerald-700' :
                                inv.status === 'pending' ? 'bg-amber-100 text-amber-700' : 'bg-rose-100 text-rose-700'}`
                            }>
                              {inv.status}
                            </span>
                          </div>
                        </div>
                        {inv.status !== 'accepted' && inv.status !== 'pending' && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => resendInv.mutate(inv.id)}
                            disabled={resendInv.isPending}
                          >
                            Resend
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            {/* Active Admins */}
            {activeAdmins.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center gap-2 mb-2">
                  <ShieldCheck className="w-4 h-4 text-amber-600" />
                  <h3 className="text-sm font-semibold text-foreground">Administrators</h3>
                  <span className="text-xs bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded-full font-medium">{activeAdmins.length}</span>
                </div>
                {activeAdmins.map((m) => <MemberCard key={m.id} m={m} />)}
              </div>
            )}

            {/* Active Therapists */}
            {activeTherapists.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center gap-2 mb-2">
                  <Users className="w-4 h-4 text-muted-foreground" />
                  <h3 className="text-sm font-semibold text-foreground">Therapists</h3>
                  <span className="text-xs bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded-full font-medium">{activeTherapists.length}</span>
                </div>
                {activeTherapists.map((m) => <MemberCard key={m.id} m={m} />)}
              </div>
            )}

            {/* Deactivated */}
            {isAdmin && deactivated.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center gap-2 mb-2">
                  <UserX className="w-4 h-4 text-rose-500" />
                  <h3 className="text-sm font-semibold text-foreground">Deactivated</h3>
                  <span className="text-xs bg-rose-100 text-rose-700 px-1.5 py-0.5 rounded-full font-medium">{deactivated.length}</span>
                </div>
                {deactivated.map((m) => <MemberCard key={m.id} m={m} />)}
              </div>
            )}
          </>
        )}
      </div>

      {actionError && !confirm && (
        <div className="fixed bottom-6 right-6 max-w-sm bg-destructive text-destructive-foreground p-4 rounded-xl shadow-lg flex items-start gap-3 z-50 animate-in slide-in-from-bottom-5">
          <AlertTriangle className="w-5 h-5 shrink-0" />
          <div className="flex-1">
            <p className="text-sm font-medium">{actionError}</p>
          </div>
          <button onClick={() => setActionError(null)} className="text-white/70 hover:text-white"><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* Invite Dialog */}
      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent className="max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle>Invite Staff</DialogTitle>
          </DialogHeader>
          <form onSubmit={(e) => {
            e.preventDefault();
            inviteStaff.mutate({ email: inviteEmail, role: inviteRole, btLevel: inviteRole === 'rbt' ? inviteLevel : undefined });
          }} className="space-y-4 pt-4">
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Email Address</label>
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={e => setInviteEmail(e.target.value)}
                className="w-full px-3 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/30"
                placeholder="staff@clinic.com"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Role</label>
              <select
                value={inviteRole}
                onChange={e => setInviteRole(e.target.value)}
                className="w-full px-3 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/30 bg-white"
              >
                <option value="bcba">BCBA</option>
                <option value="rbt">RBT</option>
              </select>
            </div>
            {inviteRole === 'rbt' && (
              <div className="space-y-1.5">
                <label className="text-sm font-medium">BT Level (Required)</label>
                <select
                  required
                  value={inviteLevel}
                  onChange={e => setInviteLevel(e.target.value)}
                  className="w-full px-3 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/30 bg-white"
                >
                  <option value="" disabled>Select Level...</option>
                  {BT_LEVELS.map(lv => (
                    <option key={lv.value} value={lv.value}>{lv.label} - {lv.description}</option>
                  ))}
                </select>
              </div>
            )}
            <DialogFooter className="pt-4">
              <Button type="button" variant="ghost" onClick={() => setInviteOpen(false)} disabled={inviteStaff.isPending}>Cancel</Button>
              <Button type="submit" disabled={inviteStaff.isPending}>
                {inviteStaff.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
                Send Invitation
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Confirm Action Dialog */}
      <Dialog open={!!confirm} onOpenChange={() => { setConfirm(null); setActionError(null); }}>
        <DialogContent className="max-w-sm rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {confirmMeta?.icon}
              {confirmMeta?.title}
            </DialogTitle>
          </DialogHeader>
          <div className="py-2 text-sm text-muted-foreground leading-relaxed">
            {confirmMeta?.body}
            {actionError && (
              <div className="mt-4 p-3 bg-destructive/10 text-destructive rounded-lg flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <p>{actionError}</p>
              </div>
            )}
          </div>
          <DialogFooter className="gap-2 sm:justify-end">
            <Button variant="ghost" onClick={() => setConfirm(null)} disabled={actionPending}>Cancel</Button>
            <Button
              className={confirmMeta?.ctaClass}
              onClick={handleConfirm}
              disabled={actionPending}
            >
              {actionPending ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
              {confirmMeta?.cta}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ComplianceHistoryDialog open={historyOpen} onOpenChange={setHistoryOpen} />
    </AppLayout>
  );
}
