import { Link } from "wouter";
import { useAuth } from "@/lib/useAuth";
import { useQuery, type UseMutationResult } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import {
  Building2,
  ShieldCheck,
  Loader2,
  ArrowRight,
  UserCircle2,
  MailOpen,
  AlertCircle,
  RefreshCw,
} from "lucide-react";

interface PlatformAdminUnattachedViewProps {
  acceptMutation: UseMutationResult<
    Awaited<ReturnType<typeof api.invitations.accept>>,
    Error,
    void,
    unknown
  >;
}

export function PlatformAdminUnattachedView({ acceptMutation }: PlatformAdminUnattachedViewProps) {
  const { user } = useAuth();

  const {
    data: orgData,
    isLoading: orgsLoading,
    error: orgsError,
    refetch: refetchOrganizations,
  } = useQuery({
    queryKey: ["platform", "organizations"],
    queryFn: () => api.platform.organizations.list(),
  });

  const orgs = orgData?.organizations || [];
  const activeOrgs = orgs.filter(o => o.status === 'active');
  const suspendedOrgs = orgs.filter(o => o.status === 'suspended');
  const activeSeats = activeOrgs.reduce((sum, org) => sum + org.activeSeats, 0);

  return (
    <div className="flex-1 flex flex-col max-w-5xl mx-auto w-full py-8 md:py-12 px-4 space-y-10 animate-in fade-in zoom-in duration-300">
      <div className="space-y-4">
        <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-blue-50 border border-blue-100 text-blue-600 mb-2 shadow-sm">
          <ShieldCheck className="w-8 h-8" />
        </div>
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight text-foreground">
          Welcome back, {user?.firstName || "Admin"}
        </h1>
        <p className="text-lg text-muted-foreground max-w-2xl leading-relaxed">
          Manage organizations and licenses from one place. Clinic records stay separate until this account is invited to join a clinic.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
        {/* Platform Management Card */}
        <div className="bg-white rounded-2xl border border-border shadow-sm overflow-hidden flex flex-col">
          <div className="p-6 md:p-8 flex-1 flex flex-col">
            <div className="w-12 h-12 bg-blue-50 rounded-xl border border-blue-100 flex items-center justify-center mb-6">
              <Building2 className="w-6 h-6 text-blue-600" />
            </div>
            <h2 className="text-xl font-semibold text-foreground mb-2">Manage Organizations</h2>
            <p className="text-muted-foreground mb-8">
              Review clinics, monitor seat usage, and manage platform access.
            </p>
            
            <div className="mt-auto">
              {orgsLoading ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground bg-slate-50 p-4 rounded-xl border border-slate-100">
                  <Loader2 className="w-4 h-4 animate-spin text-slate-400" />
                  Loading platform data...
                </div>
              ) : orgsError ? (
                <div
                  role="alert"
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-destructive bg-red-50 p-4 rounded-xl border border-red-100"
                >
                  <span className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    Organization summary is temporarily unavailable.
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="bg-white text-foreground"
                    onClick={() => void refetchOrganizations()}
                  >
                    <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
                    Try again
                  </Button>
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-3">
                  <div className="bg-slate-50 p-4 rounded-xl border border-slate-100 flex flex-col justify-center">
                    <div className="text-2xl font-bold text-foreground">{activeOrgs.length}</div>
                    <div className="text-[10px] sm:text-xs font-semibold text-muted-foreground uppercase tracking-wider mt-1">Active Clinics</div>
                  </div>
                  <div className="bg-slate-50 p-4 rounded-xl border border-slate-100 flex flex-col justify-center">
                    <div className="text-2xl font-bold text-foreground">{suspendedOrgs.length}</div>
                    <div className="text-[10px] sm:text-xs font-semibold text-muted-foreground uppercase tracking-wider mt-1">Suspended</div>
                  </div>
                  <div className="bg-slate-50 p-4 rounded-xl border border-slate-100 flex flex-col justify-center">
                    <div className="text-2xl font-bold text-foreground">{activeSeats}</div>
                    <div className="text-[10px] sm:text-xs font-semibold text-muted-foreground uppercase tracking-wider mt-1">Seats in Use</div>
                  </div>
                </div>
              )}
            </div>
          </div>
          <div className="p-6 md:px-8 md:py-6 bg-slate-50 border-t border-border mt-auto">
            <Link href="/platform/organizations">
              <Button className="w-full gap-2 shadow-sm text-base h-12">
                Manage Organizations <ArrowRight className="w-4 h-4" />
              </Button>
            </Link>
          </div>
        </div>

        {/* Clinical Access Card */}
        <div className="bg-white rounded-2xl border border-border shadow-sm overflow-hidden flex flex-col">
          <div className="p-6 md:p-8 flex-1 flex flex-col">
            <div className="w-12 h-12 bg-amber-50 rounded-xl border border-amber-100 flex items-center justify-center mb-6">
              <UserCircle2 className="w-6 h-6 text-amber-600" />
            </div>
            <h2 className="text-xl font-semibold text-foreground mb-2">Clinical Access</h2>
            <p className="text-muted-foreground mb-8">
              Your administrator account is not currently attached to a clinical organization. Platform access does not grant automatic clinical entry.
            </p>
            
            <div className="mt-auto flex gap-4 items-start bg-slate-50 p-5 rounded-xl border border-slate-100">
              <div className="w-10 h-10 rounded-full bg-white border border-border flex items-center justify-center shrink-0 shadow-sm">
                <MailOpen className="w-5 h-5 text-slate-500" />
              </div>
              <div className="space-y-2 min-w-0">
                <p className="text-sm font-semibold text-foreground">Join a clinic with an email invitation</p>
                <p className="text-sm font-medium text-foreground break-all">
                  {user?.email || "No verified email is available for this account"}
                </p>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  Ask a clinic administrator to invite this verified email. Open and accept the email invitation, then return here to finish joining.
                </p>
              </div>
            </div>
          </div>
          <div className="p-6 md:px-8 md:py-6 bg-slate-50 border-t border-border mt-auto">
            <p className="text-sm text-muted-foreground text-center mb-3">
              Already accepted the invitation from your email?
            </p>
            <Button
              onClick={() => acceptMutation.mutate()}
              disabled={acceptMutation.isPending || !user?.email}
              variant="outline"
              className="w-full gap-2 bg-white hover:bg-slate-100 text-base h-12"
            >
              {acceptMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              Finish Joining Clinic
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
