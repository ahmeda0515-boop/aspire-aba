import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { AppLayout } from "@/components/app/AppLayout";
import { api, type Organization } from "@/lib/api";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Building, Plus, Activity, Search, AlertTriangle, Loader2 } from "lucide-react";
import { toast } from "@/hooks/use-toast";

export default function PlatformOrganizationsPage() {
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  
  // Create form state
  const [name, setName] = useState("");
  const [seatLimit, setSeatLimit] = useState("10");
  const [firstAdminEmail, setFirstAdminEmail] = useState("");

  const { data, isLoading, error } = useQuery({
    queryKey: ["platform", "organizations"],
    queryFn: () => api.platform.organizations.list(),
  });

  const createOrg = useMutation({
    mutationFn: (data: { name: string; seatLimit: number; firstAdminEmail: string }) => 
      api.platform.organizations.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["platform", "organizations"] });
      setCreateOpen(false);
      setName("");
      setSeatLimit("10");
      setFirstAdminEmail("");
      toast({ title: "Organization created successfully" });
    },
    onError: (err: Error) => {
      toast({ title: "Error creating organization", description: err.message, variant: "destructive" });
    }
  });

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    createOrg.mutate({
      name,
      seatLimit: parseInt(seatLimit, 10),
      firstAdminEmail,
    });
  };

  const orgs = data?.organizations ?? [];
  const filteredOrgs = orgs.filter(o => o.name.toLowerCase().includes(searchTerm.toLowerCase()));

  return (
    <AppLayout title="Platform Administration" requireTenant={false}>
      <div className="max-w-5xl mx-auto w-full space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-2xl font-bold text-foreground flex items-center gap-2">
              <Building className="w-6 h-6 text-primary" />
              Organizations
            </h2>
            <p className="text-muted-foreground mt-1">Manage tenant organizations, licenses, and access.</p>
          </div>
          <Button onClick={() => setCreateOpen(true)} className="gap-2">
            <Plus className="w-4 h-4" /> New Organization
          </Button>
        </div>

        <div className="bg-white rounded-2xl shadow-sm border border-border overflow-hidden">
          <div className="p-4 border-b border-border bg-slate-50/50 flex flex-col sm:flex-row items-center gap-4 justify-between">
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                placeholder="Search organizations..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-4 py-2 bg-white border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>
            <div className="text-sm text-muted-foreground font-medium">
              {filteredOrgs.length} {filteredOrgs.length === 1 ? 'organization' : 'organizations'}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-border text-slate-500 font-medium">
                <tr>
                  <th className="px-6 py-3">Organization</th>
                  <th className="px-6 py-3">Status</th>
                  <th className="px-6 py-3">Seats (Used / Limit)</th>
                  <th className="px-6 py-3 text-right">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {isLoading ? (
                  <tr>
                    <td colSpan={4} className="px-6 py-12 text-center text-muted-foreground">
                      <div className="flex justify-center mb-2"><Loader2 className="w-6 h-6 animate-spin text-slate-300" /></div>
                      Loading organizations...
                    </td>
                  </tr>
                ) : error ? (
                  <tr>
                    <td colSpan={4} className="px-6 py-12 text-center text-destructive">
                      <AlertTriangle className="w-6 h-6 mx-auto mb-2 opacity-50" />
                      Failed to load organizations. {error.message}
                    </td>
                  </tr>
                ) : filteredOrgs.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-6 py-12 text-center text-muted-foreground">
                      No organizations found.
                    </td>
                  </tr>
                ) : (
                  filteredOrgs.map((org) => {
                    const isOverLimit = org.activeSeats >= org.seatLimit;
                    const isSuspended = org.status === 'suspended';
                    const isArchived = org.status === 'archived';
                    return (
                      <tr key={org.id} className="hover:bg-slate-50/80 transition-colors group">
                        <td className="px-6 py-4">
                          <div className="flex flex-col gap-1 items-start">
                            <Link href={`/platform/organizations/${org.id}`}>
                              <span className="font-semibold text-foreground group-hover:text-primary transition-colors cursor-pointer inline-block">
                                {org.name}
                              </span>
                            </Link>
                            {org.isOperatingOrganization && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-blue-100 text-blue-700 border border-blue-200">
                                Aspire Operations
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-6 py-4">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold border
                            ${isArchived ? 'bg-slate-100 text-slate-700 border-slate-200' :
                              isSuspended ? 'bg-rose-100 text-rose-700 border-rose-200' : 'bg-emerald-100 text-emerald-700 border-emerald-200'}
                          `}>
                            {isArchived ? 'Archived' : isSuspended ? 'Suspended' : 'Active'}
                          </span>
                        </td>
                        <td className="px-6 py-4">
                          <div className="flex items-center gap-3">
                            <span className={`font-mono font-medium ${isOverLimit ? 'text-amber-600' : 'text-slate-700'}`}>
                              {org.activeSeats} <span className="text-slate-400">/</span> {org.seatLimit}
                            </span>
                            <div className="w-24 h-2 bg-slate-100 rounded-full overflow-hidden">
                              <div 
                                className={`h-full rounded-full ${isOverLimit ? 'bg-amber-500' : 'bg-blue-500'}`}
                                style={{ width: `${Math.min(100, (org.activeSeats / Math.max(1, org.seatLimit)) * 100)}%` }}
                              />
                            </div>
                          </div>
                        </td>
                        <td className="px-6 py-4 text-right text-muted-foreground whitespace-nowrap">
                          {new Date(org.createdAt).toLocaleDateString()}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Organization</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4 pt-4">
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-foreground">Organization Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={e => setName(e.target.value)}
                className="w-full px-3 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/30"
                placeholder="Acme Clinic"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-foreground">Seat Limit</label>
              <input
                type="number"
                min="1"
                required
                value={seatLimit}
                onChange={e => setSeatLimit(e.target.value)}
                className="w-full px-3 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
              <p className="text-xs text-muted-foreground">Maximum number of active staff memberships allowed.</p>
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-foreground">First Admin Email</label>
              <input
                type="email"
                required
                value={firstAdminEmail}
                onChange={e => setFirstAdminEmail(e.target.value)}
                className="w-full px-3 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/30"
                placeholder="admin@acmeclinic.com"
              />
              <p className="text-xs text-muted-foreground">They will receive an invitation to join as an Org Admin.</p>
            </div>
            <DialogFooter className="pt-4">
              <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)} disabled={createOrg.isPending}>Cancel</Button>
              <Button type="submit" disabled={createOrg.isPending}>
                {createOrg.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
                Create Organization
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </AppLayout>
  );
}
