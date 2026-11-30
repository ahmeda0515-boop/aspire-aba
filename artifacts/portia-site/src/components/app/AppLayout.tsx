import { Link, useLocation } from "wouter";
import { useAuth } from "@/lib/useAuth";
import { useClerk } from "@clerk/react";
import { Button } from "@/components/ui/button";
import {
  Home, GraduationCap, Users, LogOut, Menu, X,
  ChevronLeft, BookOpenCheck, ClipboardList, Bell, Settings,
  Building, ShieldAlert, Loader2, BadgeCheck, UserPlus, FileText, CalendarDays, Receipt, Clock, Table2
} from "lucide-react";
import { useState, useEffect, useRef } from "react";
import { usePendingNotifications } from "@/hooks/usePendingNotifications";
import { PlatformAdminUnattachedView } from "./PlatformAdminUnattachedView";
import { api } from "@/lib/api";
import { useQueryClient, useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "@/hooks/use-toast";
import {
  getGetAuthorizationNotificationsQueryKey,
  useGetAuthorizationNotifications,
  useMarkAuthorizationNotificationRead,
} from "@workspace/api-client-react";

interface AppLayoutProps {
  children: React.ReactNode;
  title?: string;
  backHref?: string;
  requireTenant?: boolean;
}

export function AppLayout({ children, title, backHref, requireTenant = true }: AppLayoutProps) {
  const {
    user,
    tenant,
    tenantState,
    platformAdmin,
    licensingWorkspace,
    refetchMe,
  } = useAuth();
  const { signOut } = useClerk();
  const [location, navigate] = useLocation();
  const queryClient = useQueryClient();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const bellRef = useRef<HTMLDivElement>(null);

  const role = user?.role ?? "bcba";
  const isRbt = role === "rbt";
  const isAdmin = role === "org_admin" || role === "admin"; // backward compat
  const isClinicManager = isAdmin || role === "bcba";
  const authorizationNotifications = useGetAuthorizationNotifications({
    query: {
      queryKey: getGetAuthorizationNotificationsQueryKey(),
      enabled: isClinicManager && tenantState === "active",
      refetchInterval: 60_000,
    },
  });
  const markAuthorizationRead = useMarkAuthorizationNotificationRead({
    mutation: {
      onSuccess: () => queryClient.invalidateQueries({
        queryKey: getGetAuthorizationNotificationsQueryKey(),
      }),
    },
  });

  const { pendingMembers, newSignups, markAllSeen } =
    usePendingNotifications(isAdmin);

  const acceptMutation = useMutation({
    mutationFn: () => api.invitations.accept(),
    onSuccess: () => {
      queryClient.clear(); // Clear all clinical data
      refetchMe();
      toast({ title: "Invitation accepted!" });
    },
    onError: (err: Error) => {
      if (err.message === "No accepted Clerk invitation found for your account.") {
        toast({
          title: "No accepted invitation yet",
          description:
            "Open the invitation sent to your verified email address first. Then return here to activate your clinic access.",
        });
        return;
      }

      toast({
        title: "Could not accept invitation",
        description: err.message,
        variant: "destructive"
      });
    }
  });

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (bellRef.current && !bellRef.current.contains(e.target as Node)) {
        setBellOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  function handleBellOpen() {
    setBellOpen((v) => !v);
    if (!bellOpen) {
      markAllSeen(pendingMembers);
    }
  }

  function handleGoToTeam() {
    setBellOpen(false);
    navigate("/app/team");
  }

  const clinicalNavItems = [
    { href: "/app",           label: "Home",              icon: <Home className="w-4 h-4" />,          exact: true,  minRole: "rbt" },
    { href: "/app/learners",  label: "Learners",          icon: <GraduationCap className="w-4 h-4" />, exact: false, minRole: "rbt" },
    { href: "/app/schedule", label: "Schedule", icon: <CalendarDays className="w-4 h-4" />, exact: false, minRole: "rbt" },
    { href: "/app/learners/new", label: "Create Learner", icon: <UserPlus className="w-4 h-4" />, exact: true, minRole: "bcba" },
    { href: "/app/programs",  label: "Curriculum Library", icon: <BookOpenCheck className="w-4 h-4" />, exact: false, minRole: "bcba" },
    { href: "/app/reports/session-notes", label: "Session Notes Report", icon: <FileText className="w-4 h-4" />, exact: true, minRole: "bcba" },
    { href: "/app/reports/billing", label: "Billing Worksheet", icon: <Receipt className="w-4 h-4" />, exact: true, minRole: "bcba" },
    { href: "/app/reports/staff-hours", label: "Staff Hours", icon: <Clock className="w-4 h-4" />, exact: true, minRole: "org_admin" },
    { href: "/app/settings/airtable", label: "Airtable Sync", icon: <Table2 className="w-4 h-4" />, exact: true, minRole: "org_admin" },
    { href: "/app/team",      label: "Team",              icon: <Users className="w-4 h-4" />,          exact: false, minRole: "bcba" },
    { href: "/app/eidbi",     label: "EIDBI Mandate",     icon: <ClipboardList className="w-4 h-4" />,  exact: false, minRole: "bcba" },
    { href: "/app/settings",  label: "Settings",          icon: <Settings className="w-4 h-4" />,       exact: false, minRole: "bcba" },
  ];

  const platformNavItems = [
    { href: "/platform/organizations", label: "Organizations", icon: <Building className="w-4 h-4" />, exact: false },
  ];

  const licensingNavItems = [
    { href: "/app/licensing", label: "Licensing", icon: <BadgeCheck className="w-4 h-4" />, exact: false },
  ];

  const hasClinicalAccess = tenantState === "active";
  const navItems = [
    ...(hasClinicalAccess
      ? clinicalNavItems.filter((item) =>
        item.minRole === "rbt"
        || (item.minRole === "bcba" && !isRbt)
        || (item.minRole === "org_admin" && (role === "org_admin" || role === "admin")))
      : []),
    ...(licensingWorkspace ? licensingNavItems : []),
    ...(platformAdmin ? platformNavItems : []),
  ];

  const displayName = [user?.firstName, user?.lastName].filter(Boolean).join(" ")
    || user?.email
    || (user?.id ? `Team member ${user.id.slice(-6)}` : "Team member");

  const roleBadge: Record<string, string> = {
    admin: "Administrator",
    org_admin: "Administrator",
    bcba: "BCBA",
    rbt: "RBT",
  };

  const isActive = (href: string, exact: boolean) => {
    const matches = exact
      ? location === href
      : location === href || location.startsWith(href + "/");
    if (!matches) return false;
    return !navItems.some(
      (item) =>
        item.href !== href &&
        item.href.length > href.length &&
        (location === item.href || location.startsWith(item.href + "/")),
    );
  };

  const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

  function handleSignOut() {
    queryClient.clear();
    signOut({ redirectUrl: basePath || "/" });
  }

  const pendingCount = pendingMembers.length;
  const hasNew = newSignups.length > 0;
  const urgentItems = authorizationNotifications.data?.notifications ?? [];
  const urgentUnreadCount = authorizationNotifications.data?.unreadCount ?? 0;

  // Render blocked state if tenant is required but not active
  const shouldBlock = requireTenant && tenantState !== "active";

  // A signed-in user with no clinic membership may be a parent with family
  // portal access: send them to the portal instead of the "join a clinic" screen.
  const portalLinks = useQuery({
    queryKey: ["portal-me"],
    queryFn: api.portal.me,
    enabled: shouldBlock && tenantState === "unattached" && !platformAdmin,
    staleTime: 60_000,
  });
  const hasPortalAccess = (portalLinks.data?.learners.length ?? 0) > 0;
  useEffect(() => {
    if (hasPortalAccess) navigate("/portal", { replace: true });
  }, [hasPortalAccess, navigate]);

  return (
    <div className="flex h-screen bg-slate-50 overflow-hidden">
      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-60 bg-[#040B1B] text-white flex flex-col transform transition-transform duration-200 ease-out
          ${sidebarOpen ? "translate-x-0" : "-translate-x-full"} md:relative md:translate-x-0`}
      >
        {/* Logo */}
        <div className="flex items-center gap-3 px-5 py-4 border-b border-white/10">
          <Link
            href={
              hasClinicalAccess
                ? "/app"
                : licensingWorkspace
                  ? "/app/licensing"
                  : platformAdmin
                    ? "/platform/organizations"
                    : "/app"
            }
            onClick={() => setSidebarOpen(false)}
          >
            <span className="text-lg font-bold tracking-tight text-white cursor-pointer">
              Aspire <span className="text-primary">Pro</span>
            </span>
          </Link>
          <button className="md:hidden ml-auto text-white/60 hover:text-white" onClick={() => setSidebarOpen(false)}>
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Nav */}
        <nav className="flex-1 px-3 py-4 space-y-0.5 overflow-y-auto">
          {navItems.map((item) => (
            <Link key={item.href} href={item.href}>
              <div
                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer
                  ${isActive(item.href, item.exact)
                    ? "bg-primary text-white"
                    : "text-white/70 hover:bg-white/10 hover:text-white"}`}
                onClick={() => setSidebarOpen(false)}
              >
                {item.icon}
                <span className="flex-1">{item.label}</span>
                {item.href === "/app/team" && isAdmin && pendingCount > 0 && (
                  <span className="ml-auto min-w-[18px] h-[18px] px-1 rounded-full bg-amber-400 text-[#040B1B] text-[10px] font-bold flex items-center justify-center">
                    {pendingCount}
                  </span>
                )}
              </div>
            </Link>
          ))}
          {navItems.length === 0 && (
            <div className="px-3 py-3 text-xs text-white/40 italic">
              No sections available.
            </div>
          )}
        </nav>

        {/* User */}
        <div className="px-3 py-4 border-t border-white/10">
          {isRbt && hasClinicalAccess && (
            <div className="mx-3 mb-2 px-2 py-1 rounded-lg bg-amber-500/15 border border-amber-500/20">
              <p className="text-xs text-amber-400 font-medium text-center">Limited access — RBT</p>
            </div>
          )}
          <div className="flex items-center gap-3 px-3 py-2 mb-1">
            {user?.profileImageUrl ? (
              <img src={user.profileImageUrl} className="w-8 h-8 rounded-full" alt={displayName} />
            ) : (
              <div className="w-8 h-8 rounded-full bg-primary flex items-center justify-center text-white text-xs font-bold">
                {displayName.charAt(0).toUpperCase()}
              </div>
            )}
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-white truncate">{displayName}</p>
              {hasClinicalAccess && <p className="text-xs text-white/50 truncate">{roleBadge[role] ?? role}</p>}
              {!hasClinicalAccess && licensingWorkspace && (
                <p className="text-xs text-primary truncate">Licensing Administrator</p>
              )}
              {!hasClinicalAccess && platformAdmin && <p className="text-xs text-primary truncate">Platform Admin</p>}
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleSignOut}
            className="w-full justify-start gap-2 text-white/60 hover:text-white hover:bg-white/10 px-3"
          >
            <LogOut className="w-4 h-4" />
            Sign out
          </Button>
        </div>
      </aside>

      {/* Mobile overlay */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 bg-black/50 md:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      {/* Main */}
      <div className="flex-1 flex flex-col overflow-hidden">
        <header className="bg-white border-b border-border px-4 md:px-6 py-3 flex items-center gap-3 shrink-0">
          <button className="md:hidden text-foreground" onClick={() => setSidebarOpen(true)}>
            <Menu className="w-5 h-5" />
          </button>
          {backHref && (
            <Link href={backHref}>
              <button className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors mr-1">
                <ChevronLeft className="w-4 h-4" />
                Back
              </button>
            </Link>
          )}
          <h1 className="text-lg font-semibold text-foreground truncate">{title ?? "Aspire Pro"}</h1>

          {/* Notification bell — clinic managers; admin approvals are preserved */}
          {isClinicManager && hasClinicalAccess && (
            <div className="ml-auto relative" ref={bellRef}>
              <button
                data-testid="notification-bell"
                onClick={handleBellOpen}
                className="relative p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-slate-100 transition-colors"
                aria-label="Notifications"
              >
                <Bell className="w-5 h-5" />
                {(hasNew || urgentUnreadCount > 0) && (
                  <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-red-500 ring-2 ring-white" />
                )}
                {!hasNew && urgentUnreadCount === 0 && pendingCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-0.5 rounded-full bg-amber-500 text-white text-[9px] font-bold flex items-center justify-center">
                    {pendingCount}
                  </span>
                )}
              </button>

              {bellOpen && (
                <div className="absolute right-0 top-full mt-2 w-80 bg-white rounded-xl shadow-lg border border-border z-50 overflow-hidden">
                  <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                    <p className="text-sm font-semibold text-foreground">Notifications</p>
                    {urgentUnreadCount + pendingCount > 0 && (
                      <span className="text-xs bg-amber-100 text-amber-700 font-medium px-2 py-0.5 rounded-full">
                        {urgentUnreadCount + pendingCount} unread
                      </span>
                    )}
                  </div>

                  {urgentItems.length === 0 && pendingCount === 0 ? (
                    <div className="px-4 py-6 text-center">
                      <p className="text-sm text-muted-foreground">No current notifications</p>
                    </div>
                  ) : (
                    <>
                      <ul className="divide-y divide-border max-h-72 overflow-y-auto">
                        {urgentItems.map((item) => (
                          <li
                            key={`authorization-${item.id}`}
                            data-testid={`authorization-notification-${item.id}`}
                            className={`px-4 py-3 ${item.read ? "bg-white" : "bg-red-50/60"}`}
                          >
                            <button
                              type="button"
                              className="w-full text-left"
                              onClick={() => !item.read && markAuthorizationRead.mutate({
                                notificationId: item.id,
                                data: { read: true },
                              })}
                            >
                              <p className={`text-sm font-medium ${item.severity === "critical" ? "text-red-700" : "text-amber-700"}`}>
                                {item.severity === "critical" ? "Critical authorization risk" : "Authorization warning"}
                              </p>
                              <p className="text-sm text-foreground truncate">{item.learnerName} · {item.serviceCode}</p>
                              <p className="text-xs text-muted-foreground">
                                {item.reasons.map((reason) => reason.replaceAll("_", " ")).join(", ")}
                              </p>
                            </button>
                          </li>
                        ))}
                        {isAdmin && pendingMembers.map((m) => {
                          const name = m.email;
                          return (
                            <li key={m.id} className="px-4 py-3 flex items-center gap-3">
                              <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center text-primary text-xs font-bold shrink-0">
                                {(name ?? "?").charAt(0).toUpperCase()}
                              </div>
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-medium text-foreground truncate">{name}</p>
                                <p className="text-xs text-muted-foreground truncate">Pending Invitation</p>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                      {isAdmin && pendingCount > 0 && <div className="px-4 py-3 border-t border-border">
                        <Button
                          size="sm"
                          className="w-full"
                          onClick={handleGoToTeam}
                        >
                          Review &amp; Approve
                        </Button>
                      </div>}
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </header>

        <main className="flex-1 overflow-y-auto p-4 md:p-6 flex flex-col">
          {shouldBlock ? (
            platformAdmin && tenantState === 'unattached' ? (
              <PlatformAdminUnattachedView acceptMutation={acceptMutation} />
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center max-w-md mx-auto text-center space-y-5">
                <div className="w-16 h-16 bg-slate-100 rounded-2xl flex items-center justify-center text-slate-400 mb-2">
                  {tenantState === 'unattached' ? <Users className="w-8 h-8" /> : <ShieldAlert className="w-8 h-8" />}
                </div>
                <div>
                  <h2 className="text-2xl font-bold text-foreground">
                    {tenantState === 'unattached' && "Welcome to Aspire Pro"}
                    {tenantState === 'pending' && "Access Pending"}
                    {tenantState === 'deactivated' && "Access Deactivated"}
                    {tenantState === 'org_suspended' && "Organization Suspended"}
                    {tenantState === 'org_archived' && "Organization Archived"}
                  </h2>
                  <p className="text-muted-foreground mt-2">
                    {tenantState === 'unattached' && "You haven't joined a clinic yet. If you received an invitation, open its email link first, then return here to activate your clinic access."}
                    {tenantState === 'pending' && "Your account is awaiting approval by your clinic administrator."}
                    {tenantState === 'deactivated' && "Your access has been deactivated by your clinic administrator. Contact them for assistance."}
                    {tenantState === 'org_suspended' && "Your clinic's access to Aspire Pro has been suspended. Please contact your organization administrator."}
                    {tenantState === 'org_archived' && "Your clinic's organization has been archived. Active access has been revoked."}
                  </p>
                </div>

                {tenantState === 'unattached' && (
                  <Button
                    onClick={() => acceptMutation.mutate()}
                    disabled={acceptMutation.isPending}
                    size="lg"
                    className="w-full sm:w-auto"
                  >
                    {acceptMutation.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                    Activate Accepted Invitation
                  </Button>
                )}
              </div>
            )
          ) : (
            children
          )}
        </main>
      </div>
    </div>
  );
}
