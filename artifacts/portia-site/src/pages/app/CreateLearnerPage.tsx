import { AlertTriangle, UserPlus } from "lucide-react";
import { useLocation } from "wouter";
import { AppLayout } from "@/components/app/AppLayout";
import { LearnerCreateForm } from "@/components/app/LearnerCreateForm";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/useAuth";

export default function CreateLearnerPage() {
  const { user } = useAuth();
  const [, navigate] = useLocation();
  const canManage =
    user?.role === "admin" ||
    user?.role === "org_admin" ||
    user?.role === "bcba";

  return (
    <AppLayout title="Create Learner" backHref="/app/learners">
      <div className="max-w-2xl mx-auto">
        {!canManage ? (
          <div className="bg-white rounded-2xl border border-amber-200 p-8 text-center">
            <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto mb-3" />
            <h2 className="text-xl font-bold text-foreground">
              BCBA or administrator access required
            </h2>
            <p className="text-sm text-muted-foreground mt-2">
              You can view assigned learners, but only a BCBA or organization
              administrator can create a learner.
            </p>
            <Button
              variant="outline"
              className="mt-5 rounded-xl"
              onClick={() => navigate("/app/learners")}
            >
              Return to Learners
            </Button>
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-border shadow-sm overflow-hidden">
            <div className="px-6 py-5 border-b border-border bg-slate-50/70">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
                  <UserPlus className="w-5 h-5 text-primary" />
                </div>
                <div>
                  <h2 className="text-xl font-bold text-foreground">
                    Create a new learner
                  </h2>
                  <p className="text-sm text-muted-foreground">
                    Add basic details and optionally assign therapists.
                  </p>
                </div>
              </div>
            </div>
            <div className="p-6">
              <LearnerCreateForm
                onCreated={(learner) =>
                  navigate(`/app/learners/${learner.id}`)
                }
                onCancel={() => navigate("/app/learners")}
              />
            </div>
          </div>
        )}
      </div>
    </AppLayout>
  );
}