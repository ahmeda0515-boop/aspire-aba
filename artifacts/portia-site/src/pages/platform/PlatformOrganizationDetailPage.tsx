import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { AppLayout } from "@/components/app/AppLayout";
import { api, type Invitation } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { 
  Building, Edit3, ShieldAlert, Loader2, Save, X, Mail, AlertTriangle, FileText, Trash2
} from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

interface Props {
  orgId: string;
}

export default function PlatformOrganizationDetailPage({ orgId }: Props) {
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  const id = parseInt(orgId, 10);
  
  const [editing, setEditing] = useState(false);
  const [editStatus, setEditStatus] = useState<string>("");
  const [editSeatLimit, setEditSeatLimit] = useState<string>("");
  const [sampleConfirmationName, setSampleConfirmationName] = useState("");
  const [archiveConfirmationName, setArchiveConfirmationName] = useState("");
  const [activeTab, setActiveTab] = useState("overview");

  const { data: org, isLoading: orgLoading } = useQuery({
    queryKey: ["platform", "organizations", id],
    queryFn: () => api.platform.organizations.get(id),
  });

  const { data: invData, isLoading: invLoading } = useQuery({
    queryKey: ["platform", "organizations", id, "invitations"],
    queryFn: () => api.platform.organizations.invitations.list(id),
    enabled: activeTab === "invitations",
  });

  const { data: auditData, isLoading: auditLoading } = useQuery({
    queryKey: ["platform", "organizations", id, "audit"],
    queryFn: () => api.platform.organizations.audit.list(id),
    enabled: activeTab === "audit",
  });

  const updateOrg = useMutation({
    mutationFn: (data: { status?: string; seatLimit?: number }) => api.platform.organizations.update(id, data),
    onSuccess: (data) => {
      queryClient.setQueryData(["platform", "organizations", id], data);
      queryClient.invalidateQueries({ queryKey: ["platform", "organizations", id, "audit"] });
      setEditing(false);
      toast({ title: "Organization updated" });
    },
    onError: (err: any) => {
      toast({ title: "Update failed", description: err.message, variant: "destructive" });
    }
  });

  const resendInv = useMutation({
    mutationFn: (invId: number) => api.platform.organizations.invitations.resend(id, invId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["platform", "organizations", id, "invitations"] });
      queryClient.invalidateQueries({ queryKey: ["platform", "organizations", id, "audit"] });
      toast({ title: "Invitation resent" });
    },
    onError: (err: any) => {
      toast({ title: "Failed to resend", description: err.message, variant: "destructive" });
    }
  });

  const deleteOrganization = useMutation({
    mutationFn: () => api.platform.organizations.delete(id),
    onSuccess: (deleted) => {
      queryClient.removeQueries({ queryKey: ["platform", "organizations", id] });
      queryClient.invalidateQueries({ queryKey: ["platform", "organizations"] });
      toast({ title: "Sample organization deleted", description: `${deleted.deletedOrganizationName} and its pending invitations were removed.` });
      setLocation("/platform/organizations");
    },
    onError: (err: any) => {
      toast({ title: "Organization was not deleted", description: err.message, variant: "destructive" });
    },
  });

  const markAsSample = useMutation({
    mutationFn: () =>
      api.platform.organizations.markSample(id, sampleConfirmationName),
    onSuccess: (updated) => {
      queryClient.setQueryData(["platform", "organizations", id], updated);
      queryClient.invalidateQueries({ queryKey: ["platform", "organizations"] });
      setSampleConfirmationName("");
      toast({
        title: "Organization marked as sample",
        description: "Deletion is now available for this empty sample organization.",
      });
    },
    onError: (err: any) => {
      toast({
        title: "Could not mark as sample",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const archiveOrganization = useMutation({
    mutationFn: () => api.platform.organizations.archive(id, archiveConfirmationName),
    onSuccess: (updated) => {
      queryClient.setQueryData(["platform", "organizations", id], updated);
      queryClient.invalidateQueries({ queryKey: ["platform", "organizations"] });
      setArchiveConfirmationName("");
      toast({ title: "Organization archived" });
    },
    onError: (err: any) => {
      toast({ title: "Could not archive organization", description: err.message, variant: "destructive" });
    }
  });

  const handleEditInit = () => {
    if (!org) return;
    setEditStatus(org.status);
    setEditSeatLimit(org.seatLimit.toString());
    setEditing(true);
  };

  const handleSave = () => {
    const limit = parseInt(editSeatLimit, 10);
    if (isNaN(limit) || limit < 1) {
      toast({ title: "Invalid seat limit", variant: "destructive" });
      return;
    }
    const updates: { status?: string; seatLimit?: number } = {};
    if (editStatus !== org?.status) updates.status = editStatus;
    if (limit !== org?.seatLimit) updates.seatLimit = limit;
    
    if (Object.keys(updates).length > 0) {
      updateOrg.mutate(updates);
    } else {
      setEditing(false);
    }
  };

  if (orgLoading) return <AppLayout title="Loading..." requireTenant={false}><div className="p-8 flex justify-center"><Loader2 className="w-8 h-8 animate-spin text-slate-300" /></div></AppLayout>;
  if (!org) return <AppLayout title="Not Found" requireTenant={false}><div className="p-8 text-center text-destructive">Organization not found</div></AppLayout>;

  const isSuspended = org.status === 'suspended';
  const isArchived = org.status === 'archived';
  const isOverLimit = org.activeSeats >= org.seatLimit;
  const percentUsed = Math.min(100, (org.activeSeats / Math.max(1, org.seatLimit)) * 100);

  return (
    <AppLayout title={org.name} backHref="/platform/organizations" requireTenant={false}>
      <div className="max-w-5xl mx-auto w-full space-y-6">
        
        {/* Header Card */}
        <div className="bg-white rounded-2xl shadow-sm border border-border p-6 flex flex-col md:flex-row gap-6 justify-between items-start md:items-center">
          <div>
            <div className="flex items-center gap-3 mb-1">
              <h2 className="text-2xl font-bold text-foreground">{org.name}</h2>
              <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold uppercase tracking-wide border
                ${isArchived ? 'bg-slate-100 text-slate-700 border-slate-200' :
                  isSuspended ? 'bg-rose-100 text-rose-700 border-rose-200' : 'bg-emerald-100 text-emerald-700 border-emerald-200'}
              `}>
                {org.status}
              </span>
              {org.isSample && (
                <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-amber-700">
                  Sample data
                </span>
              )}
              {org.isOperatingOrganization && (
                <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-blue-700">
                  Aspire Operations
                </span>
              )}
            </div>
            <p className="text-sm text-muted-foreground flex items-center gap-2">
              <Building className="w-4 h-4" /> Org ID: {org.id} &middot; Created {new Date(org.createdAt).toLocaleDateString()}
            </p>
          </div>
          
          <div className="flex-1 w-full md:max-w-xs bg-slate-50 border border-slate-100 p-4 rounded-xl">
            <div className="flex justify-between items-end mb-2">
              <div>
                <p className="text-xs font-medium text-slate-500 uppercase tracking-wide">Seat Usage</p>
                <p className="text-xl font-mono font-semibold text-slate-800">
                  {org.activeSeats} <span className="text-slate-400 text-sm">/ {org.seatLimit}</span>
                </p>
              </div>
              {isOverLimit && <AlertTriangle className="w-5 h-5 text-amber-500" />}
            </div>
            <div className="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden">
              <div 
                className={`h-full rounded-full transition-all ${isOverLimit ? 'bg-amber-500' : 'bg-blue-600'}`}
                style={{ width: `${percentUsed}%` }}
              />
            </div>
          </div>
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
          <TabsList className="bg-white border border-border p-1 w-full md:w-auto h-auto rounded-xl">
            <TabsTrigger value="overview" className="rounded-lg data-[state=active]:bg-primary/10 data-[state=active]:text-primary py-2 px-4"><FileText className="w-4 h-4 mr-2" /> Overview</TabsTrigger>
            <TabsTrigger value="invitations" className="rounded-lg data-[state=active]:bg-primary/10 data-[state=active]:text-primary py-2 px-4"><Mail className="w-4 h-4 mr-2" /> Invitations</TabsTrigger>
            <TabsTrigger value="audit" className="rounded-lg data-[state=active]:bg-primary/10 data-[state=active]:text-primary py-2 px-4"><ShieldAlert className="w-4 h-4 mr-2" /> Audit Log</TabsTrigger>
          </TabsList>

          <div className="mt-6">
            <TabsContent value="overview">
              <div className="bg-white rounded-2xl shadow-sm border border-border p-6">
                <div className="flex justify-between items-center mb-6">
                  <h3 className="text-lg font-semibold text-foreground">Organization Settings</h3>
                  {isArchived ? (
                    <div className="px-3 py-1.5 bg-slate-100 border border-slate-200 text-slate-600 rounded-lg text-sm font-medium">Read Only</div>
                  ) : !editing ? (
                    <Button variant="outline" size="sm" onClick={handleEditInit} className="gap-2">
                      <Edit3 className="w-4 h-4" /> Edit Settings
                    </Button>
                  ) : (
                    <div className="flex gap-2">
                      <Button variant="ghost" size="sm" onClick={() => setEditing(false)} disabled={updateOrg.isPending}>
                        <X className="w-4 h-4 mr-1" /> Cancel
                      </Button>
                      <Button size="sm" onClick={handleSave} disabled={updateOrg.isPending}>
                        {updateOrg.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Save className="w-4 h-4 mr-1" />}
                        Save Changes
                      </Button>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-8 max-w-2xl">
                  <div className="space-y-2">
                    <label className="text-sm font-medium text-slate-500 uppercase tracking-wide">Status</label>
                    {editing ? (
                      <select 
                        value={editStatus} 
                        onChange={e => setEditStatus(e.target.value)}
                        className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-primary/30"
                      >
                        <option value="active">Active</option>
                        <option value="suspended">Suspended</option>
                      </select>
                    ) : (
                      <p className="font-medium text-foreground capitalize">{org.status}</p>
                    )}
                    {editing && <p className="text-xs text-muted-foreground">Suspending blocks all clinical access.</p>}
                  </div>

                  <div className="space-y-2">
                    <label className="text-sm font-medium text-slate-500 uppercase tracking-wide">Seat Limit</label>
                    {editing ? (
                      <input 
                        type="number"
                        min="1"
                        value={editSeatLimit} 
                        onChange={e => setEditSeatLimit(e.target.value)}
                        className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-primary/30"
                      />
                    ) : (
                      <p className="font-medium text-foreground">{org.seatLimit} seats</p>
                    )}
                    {editing && <p className="text-xs text-muted-foreground">Cannot be set below current active usage ({org.activeSeats}).</p>}
                  </div>
                </div>

                {org.isOperatingOrganization ? (
                  <div className="mt-10 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3">
                    <p className="text-sm font-semibold text-blue-900">
                      Protected operating organization
                    </p>
                    <p className="mt-1 text-sm text-blue-800">
                      Aspire&apos;s operating organization contains the platform&apos;s existing tenant records. It cannot be deleted, converted to sample data, or archived.
                    </p>
                  </div>
                ) : (
                <div className="mt-10 border-t border-rose-100 pt-6">
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <h4 className="font-semibold text-rose-700">Delete sample organization</h4>
                      <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
                        This removes an empty sample organization and revokes its pending invitations so those email addresses can be used again. Organizations with learners, members, accepted invitations, or a licensing assignment cannot be deleted.
                      </p>
                    </div>
                    {org.isSample ? (
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button variant="destructive" size="sm" className="gap-2 shrink-0">
                            <Trash2 className="h-4 w-4" /> Delete organization
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Delete {org.name}?</AlertDialogTitle>
                            <AlertDialogDescription>
                              This cannot be undone. Pending invitations will be revoked to release their email addresses. The server will refuse deletion if any clinical, membership, compliance, or licensing data exists.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel disabled={deleteOrganization.isPending}>Cancel</AlertDialogCancel>
                            <AlertDialogAction
                              onClick={() => deleteOrganization.mutate()}
                              disabled={deleteOrganization.isPending}
                              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                            >
                              {deleteOrganization.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Trash2 className="mr-2 h-4 w-4" />}
                              Delete sample organization
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    ) : (
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button variant="outline" size="sm" className="shrink-0 border-amber-300 text-amber-800 hover:bg-amber-50">
                            Mark as sample
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Confirm this is sample data</AlertDialogTitle>
                            <AlertDialogDescription>
                              Only empty sample organizations may be deleted. Type the exact organization name to enable deletion. This action will be recorded in the audit log.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <div className="space-y-2">
                            <label htmlFor="sample-confirmation-name" className="text-sm font-medium">
                              Organization name
                            </label>
                            <input
                              id="sample-confirmation-name"
                              value={sampleConfirmationName}
                              onChange={(event) => setSampleConfirmationName(event.target.value)}
                              placeholder={org.name}
                              autoComplete="off"
                              className="w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                            />
                          </div>
                          <AlertDialogFooter>
                            <AlertDialogCancel
                              disabled={markAsSample.isPending}
                              onClick={() => setSampleConfirmationName("")}
                            >
                              Cancel
                            </AlertDialogCancel>
                            <AlertDialogAction
                              onClick={() => markAsSample.mutate()}
                              disabled={
                                markAsSample.isPending ||
                                sampleConfirmationName !== org.name
                              }
                              className="bg-amber-600 text-white hover:bg-amber-700"
                            >
                              {markAsSample.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                              Mark as sample
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    )}
                  </div>
                </div>
                )}

                {!isArchived && !org.isOperatingOrganization && (
                  <div className="mt-10 border-t border-rose-100 pt-6">
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <h4 className="font-semibold text-rose-700">Archive organization</h4>
                        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
                          Archiving revokes all active access and pending invitations. Clinical records, audits, and user identities are preserved. Former staff can later accept an invitation to another active organization.
                        </p>
                      </div>
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button variant="outline" size="sm" className="shrink-0 border-rose-300 text-rose-800 hover:bg-rose-50">
                            Archive organization
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Archive {org.name}?</AlertDialogTitle>
                            <AlertDialogDescription>
                              This action will revoke active access for all members and cancel pending invitations. Clinical data and user identities will be preserved.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <div className="space-y-2">
                            <label htmlFor="archive-confirmation-name" className="text-sm font-medium">
                              Type the exact organization name to confirm
                            </label>
                            <input
                              id="archive-confirmation-name"
                              value={archiveConfirmationName}
                              onChange={(event) => setArchiveConfirmationName(event.target.value)}
                              placeholder={org.name}
                              autoComplete="off"
                              className="w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                            />
                          </div>
                          <AlertDialogFooter>
                            <AlertDialogCancel
                              disabled={archiveOrganization.isPending}
                              onClick={() => setArchiveConfirmationName("")}
                            >
                              Cancel
                            </AlertDialogCancel>
                            <AlertDialogAction
                              onClick={() => archiveOrganization.mutate()}
                              disabled={
                                archiveOrganization.isPending ||
                                archiveConfirmationName !== org.name
                              }
                              className="bg-rose-600 text-white hover:bg-rose-700"
                            >
                              {archiveOrganization.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                              Archive organization
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </div>
                  </div>
                )}
              </div>
            </TabsContent>

            <TabsContent value="invitations">
              <div className="bg-white rounded-2xl shadow-sm border border-border overflow-hidden">
                <div className="p-4 border-b border-border bg-slate-50/50">
                  <h3 className="text-sm font-semibold text-foreground">All Invitations</h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="bg-slate-50/50 border-b border-border text-slate-500 font-medium">
                      <tr>
                        <th className="px-6 py-3">Email</th>
                        <th className="px-6 py-3">Role</th>
                        <th className="px-6 py-3">Status</th>
                        <th className="px-6 py-3">Date</th>
                        <th className="px-6 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {invLoading ? (
                        <tr><td colSpan={5} className="px-6 py-8 text-center text-muted-foreground"><Loader2 className="w-5 h-5 mx-auto animate-spin" /></td></tr>
                      ) : !invData?.invitations.length ? (
                        <tr><td colSpan={5} className="px-6 py-8 text-center text-muted-foreground">No invitations found.</td></tr>
                      ) : (
                        invData.invitations.map(inv => (
                          <tr key={inv.id}>
                            <td className="px-6 py-3 font-medium">{inv.email}</td>
                            <td className="px-6 py-3 uppercase text-xs font-bold text-slate-600 tracking-wide">{inv.role.replace('_', ' ')}</td>
                            <td className="px-6 py-3">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider
                                ${inv.status === 'accepted' ? 'bg-emerald-100 text-emerald-700' : 
                                  inv.status === 'pending' ? 'bg-amber-100 text-amber-700' : 
                                  'bg-slate-100 text-slate-600'}`
                              }>
                                {inv.status}
                              </span>
                            </td>
                            <td className="px-6 py-3 text-muted-foreground">{new Date(inv.createdAt).toLocaleDateString()}</td>
                            <td className="px-6 py-3 text-right">
                              {!isArchived && inv.status !== 'accepted' && inv.status !== 'pending' && (
                                <Button 
                                  variant="outline" 
                                  size="sm" 
                                  onClick={() => resendInv.mutate(inv.id)}
                                  disabled={resendInv.isPending}
                                  className="h-7 text-xs"
                                >
                                  Resend
                                </Button>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </TabsContent>

            <TabsContent value="audit">
              <div className="bg-white rounded-2xl shadow-sm border border-border p-0 overflow-hidden">
                <div className="p-4 border-b border-border bg-slate-50/50">
                  <h3 className="text-sm font-semibold text-foreground">Audit Log</h3>
                </div>
                {auditLoading ? (
                  <div className="p-8 text-center"><Loader2 className="w-5 h-5 mx-auto animate-spin text-slate-400" /></div>
                ) : !auditData?.events.length ? (
                  <div className="p-8 text-center text-muted-foreground">No audit events found.</div>
                ) : (
                  <ul className="divide-y divide-border">
                    {auditData.events.map(event => (
                      <li key={event.id} className="p-4 flex flex-col md:flex-row gap-4 hover:bg-slate-50/50 transition-colors">
                        <div className="w-40 shrink-0">
                          <p className="text-xs text-muted-foreground">{new Date(event.createdAt).toLocaleString()}</p>
                          <p className="text-sm font-medium text-foreground truncate">{event.actorName}</p>
                        </div>
                        <div className="flex-1">
                          <p className="text-sm font-semibold text-slate-800">{event.eventType.replace(/_/g, ' ')}</p>
                          <div className="mt-1 text-xs text-slate-500 font-mono bg-slate-50 p-2 rounded border border-slate-100">
                            {event.afterState ? JSON.stringify(event.afterState) : 'No detail'}
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </TabsContent>
          </div>
        </Tabs>
      </div>
    </AppLayout>
  );
}
