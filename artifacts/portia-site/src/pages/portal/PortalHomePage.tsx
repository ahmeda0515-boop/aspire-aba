import { useEffect } from "react";
import { Link, useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Loader2, UserRound } from "lucide-react";
import { PortalLayout } from "@/components/portal/PortalLayout";
import { api } from "@/lib/api";

export default function PortalHomePage() {
  const [, navigate] = useLocation();
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ["portal-me"], queryFn: api.portal.me });
  const learners = data?.learners ?? [];

  // One child: go straight to their page.
  useEffect(() => {
    if (learners.length === 1) navigate(`/portal/learners/${learners[0].learnerId}`, { replace: true });
  }, [learners, navigate]);

  return (
    <PortalLayout title="Your family">
      {isLoading && (
        <div className="flex items-center justify-center gap-2 py-16 text-muted-foreground">
          <Loader2 className="w-5 h-5 animate-spin" /> Loading…
        </div>
      )}
      {isError && (
        <div className="bg-white rounded-2xl border border-border p-6 text-center space-y-3">
          <p className="text-sm text-muted-foreground">We couldn't load your portal. Please try again.</p>
          <button type="button" onClick={() => refetch()} className="text-sm font-medium text-primary hover:underline">Try again</button>
        </div>
      )}
      {data && learners.length === 0 && (
        <div className="bg-white rounded-2xl border border-border p-8 text-center space-y-2">
          <UserRound className="w-10 h-10 text-muted-foreground/40 mx-auto" />
          <h2 className="text-lg font-semibold">No children linked yet</h2>
          <p className="text-sm text-muted-foreground max-w-sm mx-auto">
            Your clinic gives portal access to the email address you sign in with. If you think you should see your
            child here, ask the clinic to check the email they have on file for you.
          </p>
        </div>
      )}
      {learners.length > 1 && (
        <div className="space-y-3">
          {learners.map((learner) => (
            <Link key={learner.learnerId} href={`/portal/learners/${learner.learnerId}`}>
              <div className="bg-white rounded-2xl border border-border p-4 flex items-center gap-3 hover:border-primary/40 cursor-pointer">
                <div className="w-11 h-11 rounded-full bg-primary/10 text-primary font-bold flex items-center justify-center">
                  {learner.learnerName.charAt(0).toUpperCase()}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-semibold text-foreground">{learner.learnerName}</p>
                  <p className="text-xs text-muted-foreground">{learner.organizationName}</p>
                </div>
                <ChevronRight className="w-5 h-5 text-muted-foreground" />
              </div>
            </Link>
          ))}
        </div>
      )}
    </PortalLayout>
  );
}
