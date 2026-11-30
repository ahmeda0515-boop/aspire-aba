import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { CalendarDays, CheckCircle2, ClipboardList, Loader2, MapPin, Target, Trophy } from "lucide-react";
import { Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { PortalLayout } from "@/components/portal/PortalLayout";
import { api, APPOINTMENT_SERVICE_TYPE_LABELS, ApiError, type PortalGoal } from "@/lib/api";
import { zonedDateTimeLabel } from "@/lib/schedule";

function formatDate(date: string): string {
  return format(new Date(`${date}T00:00:00`), "MMM d, yyyy");
}

function GoalCard({ goal }: { goal: PortalGoal }) {
  const latest = goal.progress.at(-1);
  return (
    <div className="bg-white rounded-2xl border border-border p-4 space-y-2">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {goal.domain && <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{goal.domain}</p>}
          <p className="font-semibold text-foreground">{goal.name}</p>
          {goal.description && <p className="text-sm text-muted-foreground mt-0.5">{goal.description}</p>}
        </div>
        {goal.status === "mastered" ? (
          <span className="shrink-0 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2 py-0.5 flex items-center gap-1">
            <Trophy className="w-3 h-3" /> Mastered{goal.masteredDate ? ` ${formatDate(goal.masteredDate)}` : ""}
          </span>
        ) : latest ? (
          <span className="shrink-0 text-xs font-semibold text-primary bg-primary/10 rounded-full px-2 py-0.5">
            Latest {latest.percentCorrect}%
          </span>
        ) : null}
      </div>
      {goal.progress.length >= 2 ? (
        <div className="h-28" aria-label={`Progress for ${goal.name}`}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={goal.progress} margin={{ top: 6, right: 8, left: -24, bottom: 0 }}>
              <XAxis dataKey="date" tickFormatter={(d: string) => format(new Date(`${d}T00:00:00`), "M/d")} tick={{ fontSize: 10 }} />
              <YAxis domain={[0, 100]} ticks={[0, 50, 100]} tick={{ fontSize: 10 }} />
              <Tooltip
                formatter={(value: number) => [`${value}%`, "Correct"]}
                labelFormatter={(label: string) => formatDate(label)}
              />
              {goal.masteryPct != null && (
                <ReferenceLine y={goal.masteryPct} stroke="#10b981" strokeDasharray="4 4" />
              )}
              <Line type="monotone" dataKey="percentCorrect" stroke="#0d9488" strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      ) : goal.status === "active" ? (
        <p className="text-xs text-muted-foreground">Progress will show here after a few more sessions.</p>
      ) : null}
      {goal.status === "active" && goal.masteryPct != null && (
        <p className="text-[11px] text-muted-foreground">Goal is met at {goal.masteryPct}% correct (dashed line).</p>
      )}
    </div>
  );
}

export default function PortalLearnerPage({ learnerId }: { learnerId: string }) {
  const id = Number(learnerId);
  const { data, isLoading, error } = useQuery({
    queryKey: ["portal-learner", id],
    queryFn: () => api.portal.learner(id),
    enabled: Number.isInteger(id) && id > 0,
    retry: (count, err) => !(err instanceof ApiError && err.status === 404) && count < 2,
  });
  const notFound = error instanceof ApiError && error.status === 404;
  const activeGoals = data?.goals.filter((goal) => goal.status === "active") ?? [];
  const masteredGoals = data?.goals.filter((goal) => goal.status === "mastered") ?? [];

  return (
    <PortalLayout title={data?.learner.name} backHref="/portal">
      {isLoading && (
        <div className="flex items-center justify-center gap-2 py-16 text-muted-foreground">
          <Loader2 className="w-5 h-5 animate-spin" /> Loading…
        </div>
      )}
      {(notFound || (error && !notFound)) && (
        <div className="bg-white rounded-2xl border border-border p-6 text-center text-sm text-muted-foreground">
          {notFound ? "This page isn't available. Your access may have changed; contact your clinic." : "We couldn't load this page. Please try again."}
        </div>
      )}

      {data && (
        <>
          <p className="text-sm text-muted-foreground -mt-3">{data.organizationName}</p>

          <section className="space-y-2">
            <h2 className="font-semibold flex items-center gap-2"><CalendarDays className="w-4 h-4 text-primary" /> Upcoming sessions</h2>
            {data.appointments.length === 0 ? (
              <p className="text-sm text-muted-foreground bg-white rounded-2xl border border-border p-4">No sessions scheduled in the next 60 days.</p>
            ) : (
              <div className="bg-white rounded-2xl border border-border divide-y divide-border">
                {data.appointments.map((appointment) => (
                  <div key={`${appointment.startsAt}-${appointment.title}`} className="p-3.5">
                    <p className="text-sm font-semibold text-foreground">{zonedDateTimeLabel(appointment.startsAt, appointment.timezone)}</p>
                    <p className="text-sm text-muted-foreground">
                      {APPOINTMENT_SERVICE_TYPE_LABELS[appointment.serviceType] ?? appointment.title}
                      {appointment.staff.length > 0 && ` with ${appointment.staff.join(", ")}`}
                    </p>
                    {appointment.location && (
                      <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5"><MapPin className="w-3 h-3" /> {appointment.location}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-2">
            <h2 className="font-semibold flex items-center gap-2"><Target className="w-4 h-4 text-primary" /> Goals we're working on</h2>
            {activeGoals.length === 0 ? (
              <p className="text-sm text-muted-foreground bg-white rounded-2xl border border-border p-4">No active goals yet.</p>
            ) : (
              <div className="space-y-3">{activeGoals.map((goal) => <GoalCard key={goal.id} goal={goal} />)}</div>
            )}
          </section>

          {masteredGoals.length > 0 && (
            <section className="space-y-2">
              <h2 className="font-semibold flex items-center gap-2"><Trophy className="w-4 h-4 text-emerald-600" /> Recently mastered</h2>
              <div className="space-y-3">{masteredGoals.map((goal) => <GoalCard key={goal.id} goal={goal} />)}</div>
            </section>
          )}

          <section className="space-y-2">
            <h2 className="font-semibold flex items-center gap-2"><ClipboardList className="w-4 h-4 text-primary" /> Treatment plan</h2>
            {!data.treatmentPlan ? (
              <p className="text-sm text-muted-foreground bg-white rounded-2xl border border-border p-4">Your child's current plan will appear here once it is approved.</p>
            ) : (
              <div className="bg-white rounded-2xl border border-border p-4 space-y-3">
                <p className="text-xs text-muted-foreground">
                  In effect from {formatDate(data.treatmentPlan.effectiveDate)}
                  {data.treatmentPlan.reviewDate && ` · next review ${formatDate(data.treatmentPlan.reviewDate)}`}
                </p>
                {data.treatmentPlan.longTermGoals && (
                  <p className="text-sm whitespace-pre-line text-foreground">{data.treatmentPlan.longTermGoals}</p>
                )}
                {data.treatmentPlan.objectives.length > 0 && (
                  <ul className="space-y-1.5">
                    {data.treatmentPlan.objectives.map((objective, index) => (
                      <li key={index} className="text-sm flex items-start gap-2">
                        <CheckCircle2 className={`w-4 h-4 mt-0.5 shrink-0 ${objective.status === "mastered" ? "text-emerald-600" : "text-slate-300"}`} />
                        <span>{objective.objective}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </section>

          <p className="text-xs text-muted-foreground text-center pt-2">
            Questions about your child's program? Contact your clinic directly.
          </p>
        </>
      )}
    </PortalLayout>
  );
}
