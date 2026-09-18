import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  addHours,
  eachDayOfInterval,
  format,
  isSameDay,
} from "date-fns";
import {
  AlertCircle,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  Trash2,
  Users,
} from "lucide-react";
import { AppLayout } from "@/components/app/AppLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  api,
  APPOINTMENT_SERVICE_TYPES,
  APPOINTMENT_SERVICE_TYPE_LABELS,
  ApiError,
  type Appointment,
  type AppointmentReminderDelivery,
  type AppointmentScope,
  type AppointmentServiceType,
  type Learner,
  type TeamMember,
} from "@/lib/api";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/lib/useAuth";
import {
  dateInputValue,
  moveScheduleDate,
  scheduleRange,
  timeInputValue,
  zonedDateKey,
  zonedDateTimeLabel,
  zonedDateTimeToIso,
  zonedInputParts,
  zonedTimeLabel,
  type ScheduleView,
} from "@/lib/schedule";
import { useToast } from "@/hooks/use-toast";
import { changedAppointmentFields } from "@/lib/appointmentEdit";
import { createLatestRequestRunner } from "@/lib/latestRequest";

const formSchema = z.object({
  learnerId: z.coerce.number().positive("Choose a learner"),
  serviceType: z.enum(APPOINTMENT_SERVICE_TYPES),
  participantIds: z.array(z.string()).min(1, "Choose at least one team member"),
  title: z.string().trim().min(1, "Enter a title"),
  date: z.string().min(1, "Choose a date"),
  endDate: z.string().min(1, "Choose an end date"),
  startTime: z.string().min(1, "Choose a start time"),
  endTime: z.string().min(1, "Choose an end time"),
  timezone: z.string().min(1, "Choose a timezone"),
  location: z.string(),
  notes: z.string(),
  recurrence: z.enum(["none", "weekly"]),
  recurrenceUntil: z.string(),
  recurrenceWeekdays: z.array(z.number().int().min(0).max(6)),
  status: z.enum(["scheduled", "completed", "cancelled"]),
}).superRefine((values, context) => {
  if (`${values.endDate}T${values.endTime}` <= `${values.date}T${values.startTime}`) {
    context.addIssue({ code: "custom", path: ["endTime"], message: "End must be after start" });
  }
  if (values.recurrence === "weekly" && !values.recurrenceUntil) {
    context.addIssue({ code: "custom", path: ["recurrenceUntil"], message: "Choose a recurrence end date" });
  }
  if (values.recurrence === "weekly" && values.recurrenceWeekdays.length === 0) {
    context.addIssue({ code: "custom", path: ["recurrenceWeekdays"], message: "Choose at least one weekday" });
  }
  if (values.recurrenceUntil && values.recurrenceUntil < values.date) {
    context.addIssue({ code: "custom", path: ["recurrenceUntil"], message: "End date cannot be before the appointment" });
  }
});

type AppointmentForm = z.infer<typeof formSchema>;

const browserTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const WEEKDAYS = [
  { value: 1, label: "Monday" },
  { value: 2, label: "Tuesday" },
  { value: 3, label: "Wednesday" },
  { value: 4, label: "Thursday" },
  { value: 5, label: "Friday" },
  { value: 6, label: "Saturday" },
  { value: 0, label: "Sunday" },
] as const;

function weekdayForDate(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function memberName(member: TeamMember | Appointment["participants"][number]) {
  return [member.firstName, member.lastName].filter(Boolean).join(" ") ||
    member.email ||
    `Team member ${member.id.slice(-6)}`;
}

function defaultsFor(date: Date, learnerId = 0): AppointmentForm {
  const start = addHours(date > new Date() ? date : new Date(), 1);
  start.setMinutes(0, 0, 0);
  const end = addHours(start, 1);
  return {
    learnerId,
    serviceType: "direct_therapy",
    participantIds: [],
    title: APPOINTMENT_SERVICE_TYPE_LABELS.direct_therapy,
    date: dateInputValue(start),
    endDate: dateInputValue(end),
    startTime: timeInputValue(start),
    endTime: timeInputValue(end),
    timezone: browserTimezone,
    location: "",
    notes: "",
    recurrence: "none",
    recurrenceUntil: "",
    recurrenceWeekdays: [weekdayForDate(dateInputValue(start))],
    status: "scheduled",
  };
}

function appointmentDefaults(appointment: Appointment): AppointmentForm {
  const start = zonedInputParts(appointment.startsAt, appointment.timezone);
  const end = zonedInputParts(appointment.endsAt, appointment.timezone);
  return {
    learnerId: appointment.learnerId,
    serviceType: appointment.serviceType,
    participantIds: appointment.participants.map(({ id }) => id),
    title: appointment.title,
    date: start.date,
    endDate: end.date,
    startTime: start.time,
    endTime: end.time,
    timezone: appointment.timezone || browserTimezone,
    location: appointment.location ?? "",
    notes: appointment.notes ?? "",
    recurrence: "none",
    recurrenceUntil: "",
    recurrenceWeekdays: appointment.recurrenceWeekdays?.length
      ? appointment.recurrenceWeekdays
      : [weekdayForDate(start.date)],
    status: appointment.status,
  };
}

export default function SchedulePage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const canManage = ["admin", "org_admin", "bcba"].includes(user?.role ?? "");
  const learnerParam = Number(new URLSearchParams(window.location.search).get("learnerId")) || undefined;
  const [view, setView] = useState<ScheduleView>("week");
  const [anchor, setAnchor] = useState(new Date());
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [serviceTypes, setServiceTypes] = useState<AppointmentServiceType[]>([]);
  const [learners, setLearners] = useState<Learner[]>([]);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [selected, setSelected] = useState<Appointment | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [scope, setScope] = useState<AppointmentScope>("occurrence");
  const [remindersEnabled, setRemindersEnabled] = useState(false);
  const [reminderLeadMinutes, setReminderLeadMinutes] = useState(60);
  const [reminderDeliveries, setReminderDeliveries] = useState<AppointmentReminderDelivery[]>([]);
  const [remindersLoading, setRemindersLoading] = useState(false);
  const [remindersSaving, setRemindersSaving] = useState(false);
  const [remindersError, setRemindersError] = useState<string | null>(null);
  const [reconcilingReminderId, setReconcilingReminderId] = useState<number | null>(null);
  const [reconciliationNotes, setReconciliationNotes] = useState<Record<number, string>>({});
  const openedPrefill = useRef(false);
  const latestAppointmentRequest = useRef(createLatestRequestRunner()).current;
  const form = useForm<AppointmentForm>({
    resolver: zodResolver(formSchema),
    defaultValues: defaultsFor(new Date(), learnerParam),
  });

  const range = useMemo(() => scheduleRange(view, anchor), [view, anchor]);
  const loadAppointments = useCallback(async () => {
    setLoading(true);
    setError(null);
    await latestAppointmentRequest.run(
      () => api.appointments.list({
        from: range.from.toISOString(),
        to: range.to.toISOString(),
        learnerId: learnerParam,
        serviceTypes,
      }),
      {
        onSuccess: (result) => setAppointments([...result.appointments].sort(
          (a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime(),
        )),
        onError: (loadError) => setError((loadError as Error).message),
        onSettled: () => setLoading(false),
      },
    );
  }, [latestAppointmentRequest, range.from, range.to, learnerParam, serviceTypes]);

  useEffect(() => {
    void loadAppointments();
    return () => latestAppointmentRequest.cancel();
  }, [latestAppointmentRequest, loadAppointments]);

  useEffect(() => {
    Promise.all([
      api.learners.list(),
      canManage ? api.team.list() : Promise.resolve({ members: [] as TeamMember[] }),
    ]).then(([learnerResult, teamResult]) => {
      setLearners(learnerResult.learners);
      setMembers(teamResult.members.filter((member) => member.status === "active"));
      if (learnerParam && canManage && !openedPrefill.current) {
        openedPrefill.current = true;
        form.reset(defaultsFor(anchor, learnerParam));
        setDialogOpen(true);
      }
    }).catch((loadError: Error) => setError(loadError.message));
  }, [anchor, canManage, form, learnerParam]);

  const loadReminders = useCallback(async () => {
    if (!canManage) return;
    setRemindersLoading(true);
    setRemindersError(null);
    try {
      const [preference, deliveries] = await Promise.all([
        api.appointments.reminders.preferences(),
        api.appointments.reminders.deliveries(),
      ]);
      setRemindersEnabled(preference.enabled);
      setReminderLeadMinutes(preference.leadMinutes);
      setReminderDeliveries(deliveries.deliveries);
    } catch (loadError) {
      setRemindersError((loadError as Error).message);
    } finally {
      setRemindersLoading(false);
    }
  }, [canManage]);

  useEffect(() => {
    void loadReminders();
  }, [loadReminders]);

  const saveReminderPreference = async () => {
    setRemindersSaving(true);
    setRemindersError(null);
    try {
      const saved = await api.appointments.reminders.updatePreferences({
        enabled: remindersEnabled,
        leadMinutes: reminderLeadMinutes,
      });
      setRemindersEnabled(saved.enabled);
      setReminderLeadMinutes(saved.leadMinutes);
      toast({ title: "Appointment reminder preference saved" });
      await loadReminders();
    } catch (saveError) {
      setRemindersError((saveError as Error).message);
    } finally {
      setRemindersSaving(false);
    }
  };

  const reconcileReminder = async (
    delivery: AppointmentReminderDelivery,
    outcome: "delivered" | "not_delivered",
  ) => {
    setReconcilingReminderId(delivery.id);
    setRemindersError(null);
    try {
      await api.appointments.reminders.reconcile(delivery.id, {
        outcome,
        note: reconciliationNotes[delivery.id]?.trim() || undefined,
      });
      toast({ title: `Reminder marked ${outcome.replaceAll("_", " ")}` });
      await loadReminders();
    } catch (reconcileError) {
      setRemindersError((reconcileError as Error).message);
    } finally {
      setReconcilingReminderId(null);
    }
  };

  const openCreate = () => {
    setSelected(null);
    setScope("occurrence");
    setSubmitError(null);
    form.reset(defaultsFor(anchor, learnerParam));
    setDialogOpen(true);
  };

  const openAppointment = (appointment: Appointment) => {
    setSelected(appointment);
    setScope("occurrence");
    setSubmitError(null);
    form.reset(appointmentDefaults(appointment));
    setDialogOpen(true);
  };

  const saveAppointment = form.handleSubmit(async (values) => {
    setSaving(true);
    setSubmitError(null);
    try {
      const startsAt = zonedDateTimeToIso(values.date, values.startTime, values.timezone);
      const endsAt = zonedDateTimeToIso(values.endDate, values.endTime, values.timezone);
      if (selected) {
        await api.appointments.update(selected.id, {
          ...changedAppointmentFields(selected, values, startsAt, endsAt),
          scope,
        });
        toast({ title: "Appointment updated" });
      } else {
        await api.appointments.create({
          learnerId: values.learnerId,
          serviceType: values.serviceType,
          participantIds: values.participantIds,
          title: values.title.trim(),
          startsAt,
          endsAt,
          timezone: values.timezone,
          location: values.location.trim() || undefined,
          notes: values.notes.trim() || undefined,
          recurrence: values.recurrence,
          recurrenceUntil: values.recurrence === "weekly"
            ? values.recurrenceUntil
            : undefined,
          recurrenceWeekdays: values.recurrence === "weekly"
            ? values.recurrenceWeekdays
            : undefined,
        });
        toast({ title: values.recurrence === "weekly" ? "Appointments created" : "Appointment created" });
      }
      setDialogOpen(false);
      await loadAppointments();
    } catch (saveError) {
      const conflict = saveError instanceof ApiError && saveError.status === 409;
      setSubmitError(conflict
        ? `Scheduling conflict: ${saveError.message}`
        : (saveError as Error).message);
    } finally {
      setSaving(false);
    }
  });

  const deleteAppointment = async () => {
    if (!selected) return;
    setDeleting(true);
    try {
      await api.appointments.delete(selected.id, scope);
      toast({ title: "Appointment deleted" });
      setDeleteOpen(false);
      setDialogOpen(false);
      await loadAppointments();
    } catch (deleteError) {
      setDeleteOpen(false);
      setSubmitError((deleteError as Error).message);
    } finally {
      setDeleting(false);
    }
  };

  const days = view === "week"
    ? eachDayOfInterval({ start: range.from, end: range.to })
    : view === "day"
      ? [anchor]
      : [];
  const title = view === "day"
    ? format(anchor, "EEEE, MMMM d, yyyy")
    : view === "week"
      ? `${format(range.from, "MMM d")} – ${format(range.to, "MMM d, yyyy")}`
      : "Next 90 days";
  const recurrence = form.watch("recurrence");
  const isRecurring = !!selected?.recurrenceSeriesId;
  const scopeText = scope === "occurrence"
    ? "Only this visit will change."
    : scope === "future"
      ? "This visit and later non-completed visits in the series will change."
      : "All non-completed visits in the series will change. Completed visits stay unchanged.";
  const deleteScopeText = scope === "occurrence"
    ? "Only this visit will be deleted."
    : scope === "future"
      ? "This visit and later non-completed visits in the series will be deleted. Completed visits stay unchanged."
      : "All non-completed visits in the series will be deleted. Completed visits stay unchanged.";
  const changeScope = (nextScope: AppointmentScope) => {
    setScope(nextScope);
    if (nextScope !== "occurrence" && form.getValues("status") === "completed") {
      form.setValue("status", "scheduled", { shouldDirty: true });
    }
  };
  const toggleServiceType = (serviceType: AppointmentServiceType) => {
    setServiceTypes((current) => current.includes(serviceType)
      ? current.filter((value) => value !== serviceType)
      : [...current, serviceType]);
  };

  const eventCard = (appointment: Appointment) => (
    <button
      key={appointment.id}
      type="button"
      onClick={() => openAppointment(appointment)}
      data-testid={`card-appointment-${appointment.id}`}
      className="w-full rounded-xl border border-border bg-white p-3 text-left shadow-sm transition hover:border-primary/30 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-primary">{APPOINTMENT_SERVICE_TYPE_LABELS[appointment.serviceType]}</p>
          <p className="truncate font-semibold text-sm text-foreground">{appointment.title}</p>
        </div>
        <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize ${
          appointment.status === "cancelled" ? "bg-red-50 text-red-700" :
          appointment.status === "completed" ? "bg-emerald-50 text-emerald-700" :
          "bg-blue-50 text-blue-700"
        }`}>{appointment.status}</span>
      </div>
      <p className="mt-1 text-xs font-medium text-primary">{appointment.learnerName}</p>
      <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
        <Clock className="h-3.5 w-3.5" />
        {zonedTimeLabel(appointment.startsAt, appointment.timezone)}–{zonedTimeLabel(appointment.endsAt, appointment.timezone)}
        <span className="ml-1">{appointment.timezone}</span>
      </p>
      {appointment.location && (
        <p className="mt-1 flex items-center gap-1.5 truncate text-xs text-muted-foreground">
          <MapPin className="h-3.5 w-3.5 shrink-0" /> {appointment.location}
        </p>
      )}
      <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
        <Users className="h-3.5 w-3.5" /> {appointment.participants.length} participant{appointment.participants.length === 1 ? "" : "s"}
      </p>
    </button>
  );

  return (
    <AppLayout title="Schedule">
      <div className="mx-auto w-full max-w-7xl space-y-5">
        <div className="flex flex-col gap-3 rounded-2xl border border-border bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-xl font-bold text-foreground">Clinic schedule</h2>
            <p className="text-sm text-muted-foreground">
              {learnerParam ? `Showing ${learners.find(({ id }) => id === learnerParam)?.name ?? "learner"} appointments` : "Appointments across your care team"}
              {!canManage && " · Read only"}
            </p>
          </div>
          {canManage && (
            <Button onClick={openCreate} data-testid="button-create-appointment" className="gap-2 rounded-xl">
              <Plus className="h-4 w-4" /> New appointment
            </Button>
          )}
        </div>

        {canManage && (
          <section className="rounded-2xl border border-border bg-white p-4" data-testid="appointment-reminder-settings">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div className="space-y-3">
                <div>
                  <h3 className="font-semibold text-foreground">Appointment email reminders</h3>
                  <p className="text-sm text-muted-foreground">
                    Email active participants before scheduled appointments. This setting applies to the whole clinic.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-4">
                  <div className="flex items-center gap-2">
                    <Switch
                      id="appointment-reminders-enabled"
                      data-testid="switch-appointment-reminders-enabled"
                      checked={remindersEnabled}
                      onCheckedChange={setRemindersEnabled}
                      disabled={remindersLoading || remindersSaving}
                    />
                    <Label htmlFor="appointment-reminders-enabled">Enabled</Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <Label htmlFor="appointment-reminder-lead">Send</Label>
                    <Input
                      id="appointment-reminder-lead"
                      data-testid="input-appointment-reminder-lead"
                      className="w-24"
                      type="number"
                      min={5}
                      max={10080}
                      step={1}
                      value={reminderLeadMinutes}
                      onChange={(event) => setReminderLeadMinutes(Number(event.target.value))}
                      disabled={remindersLoading || remindersSaving}
                    />
                    <span className="text-sm text-muted-foreground">minutes before</span>
                  </div>
                </div>
              </div>
              <Button
                onClick={() => void saveReminderPreference()}
                disabled={remindersLoading || remindersSaving ||
                  !Number.isInteger(reminderLeadMinutes) ||
                  reminderLeadMinutes < 5 || reminderLeadMinutes > 10080}
                data-testid="button-save-appointment-reminders"
              >
                {remindersSaving ? "Saving…" : "Save reminder settings"}
              </Button>
            </div>
            {remindersError && <p role="alert" className="mt-3 text-sm text-red-700">{remindersError}</p>}

            <div className="mt-5 border-t border-border pt-4">
              <div className="mb-3 flex items-center justify-between">
                <h4 className="text-sm font-semibold">Recent delivery status</h4>
                <Button variant="ghost" size="sm" onClick={() => void loadReminders()} disabled={remindersLoading}>
                  <RefreshCw className={`mr-2 h-3.5 w-3.5 ${remindersLoading ? "animate-spin" : ""}`} />
                  Refresh
                </Button>
              </div>
              {remindersLoading && reminderDeliveries.length === 0 ? (
                <p className="text-sm text-muted-foreground">Loading delivery status…</p>
              ) : reminderDeliveries.length === 0 ? (
                <p className="text-sm text-muted-foreground">No reminder deliveries have been queued yet.</p>
              ) : (
                <div className="max-h-64 overflow-auto rounded-xl border border-border">
                  {reminderDeliveries.map((delivery) => (
                    <div key={delivery.id} className="flex flex-col gap-1 border-b border-border p-3 text-sm last:border-b-0 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <p className="truncate font-medium">{delivery.title} · {delivery.participantName}</p>
                        <p className="text-xs text-muted-foreground">
                          {delivery.learnerName} · {zonedDateTimeLabel(delivery.startsAt, browserTimezone)}
                        </p>
                        {delivery.lastError && <p className="mt-1 text-xs text-red-700">{delivery.lastError}</p>}
                        {delivery.status === "awaiting_reconciliation" && (
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <Textarea
                              aria-label={`Reconciliation note for reminder ${delivery.id}`}
                              data-testid={`input-reminder-reconciliation-note-${delivery.id}`}
                              className="min-h-0 w-56 py-1 text-xs"
                              rows={1}
                              placeholder="Optional reconciliation note"
                              value={reconciliationNotes[delivery.id] ?? ""}
                              onChange={(event) => setReconciliationNotes((notes) => ({
                                ...notes,
                                [delivery.id]: event.target.value,
                              }))}
                              disabled={reconcilingReminderId === delivery.id}
                            />
                            <Button
                              size="sm"
                              variant="outline"
                              data-testid={`button-reminder-mark-delivered-${delivery.id}`}
                              disabled={reconcilingReminderId === delivery.id}
                              onClick={() => void reconcileReminder(delivery, "delivered")}
                            >
                              Mark delivered
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              data-testid={`button-reminder-mark-not-delivered-${delivery.id}`}
                              disabled={reconcilingReminderId === delivery.id}
                              onClick={() => void reconcileReminder(delivery, "not_delivered")}
                            >
                              Not delivered
                            </Button>
                          </div>
                        )}
                      </div>
                      <span className="shrink-0 rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold capitalize">
                        {delivery.status.replaceAll("_", " ")}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="inline-flex rounded-xl border border-border bg-white p-1">
            {(["day", "week", "upcoming"] as ScheduleView[]).map((option) => (
              <button
                key={option}
                type="button"
                data-testid={`button-view-${option}`}
                onClick={() => setView(option)}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium capitalize ${view === option ? "bg-primary text-white" : "text-muted-foreground hover:bg-slate-50"}`}
              >
                {option}
              </button>
            ))}
          </div>
          <div className="flex items-center justify-between gap-2">
            {view !== "upcoming" && (
              <>
                <Button variant="outline" size="sm" aria-label="Previous period" data-testid="button-date-previous" onClick={() => setAnchor((date) => moveScheduleDate(view, date, -1))}>
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <Button variant="outline" size="sm" data-testid="button-date-today" onClick={() => setAnchor(new Date())}>Today</Button>
                <Button variant="outline" size="sm" aria-label="Next period" data-testid="button-date-next" onClick={() => setAnchor((date) => moveScheduleDate(view, date, 1))}>
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </>
            )}
            <p className="min-w-0 text-right text-sm font-semibold text-foreground sm:min-w-52" data-testid="text-schedule-range">{title}</p>
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-white p-3" data-testid="service-type-filters">
          <div className="mb-2 flex items-center justify-between gap-3">
            <p className="text-sm font-semibold text-foreground">
              Service types{serviceTypes.length ? ` · ${serviceTypes.length} selected` : ""}
            </p>
            {serviceTypes.length > 0 && (
              <Button variant="ghost" size="sm" onClick={() => setServiceTypes([])} data-testid="button-clear-service-filters">
                Clear
              </Button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {APPOINTMENT_SERVICE_TYPES.map((serviceType) => {
              const active = serviceTypes.includes(serviceType);
              return (
                <button
                  key={serviceType}
                  type="button"
                  aria-pressed={active}
                  data-testid={`filter-service-${serviceType}`}
                  onClick={() => toggleServiceType(serviceType)}
                  className={`rounded-full border px-3 py-1.5 text-sm font-medium transition ${
                    active ? "border-primary bg-primary text-white" : "border-border bg-white text-foreground hover:bg-slate-50"
                  }`}
                >
                  {APPOINTMENT_SERVICE_TYPE_LABELS[serviceType]}
                </button>
              );
            })}
          </div>
        </div>

        {loading ? (
          <div data-testid="status-schedule-loading" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[1, 2, 3, 4].map((item) => <div key={item} className="h-32 animate-pulse rounded-xl border bg-white" />)}
          </div>
        ) : error ? (
          <div role="alert" data-testid="status-schedule-error" className="rounded-2xl border border-red-200 bg-red-50 p-8 text-center">
            <AlertCircle className="mx-auto h-9 w-9 text-red-500" />
            <p className="mt-3 font-semibold text-red-800">Schedule could not be loaded</p>
            <p className="mt-1 text-sm text-red-700">{error}</p>
            <Button variant="outline" className="mt-4 gap-2 bg-white" onClick={() => void loadAppointments()}>
              <RefreshCw className="h-4 w-4" /> Try again
            </Button>
          </div>
        ) : appointments.length === 0 ? (
          <div data-testid="status-schedule-empty" className="rounded-2xl border border-dashed border-border bg-white py-16 text-center">
            <CalendarDays className="mx-auto h-10 w-10 text-muted-foreground/40" />
            <p className="mt-3 font-semibold text-foreground">{serviceTypes.length ? "No appointments match these service types" : "No appointments in this period"}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {serviceTypes.length ? "Clear or change the service filters to see other appointments." : `Move to another date${canManage ? " or create an appointment" : ""}.`}
            </p>
            {serviceTypes.length > 0 && <Button variant="outline" className="mt-4" onClick={() => setServiceTypes([])}>Clear service filters</Button>}
          </div>
        ) : view === "upcoming" ? (
          <div className="space-y-5">
            {Array.from(new Set(appointments.map((item) => zonedDateKey(item.startsAt, item.timezone)))).map((day) => (
              <section key={day}>
                <h3 className="mb-2 text-sm font-semibold text-foreground">{format(new Date(`${day}T00:00:00`), "EEEE, MMMM d")}</h3>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {appointments.filter((item) => zonedDateKey(item.startsAt, item.timezone) === day).map(eventCard)}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div className={`grid gap-3 ${view === "week" ? "md:grid-cols-2 xl:grid-cols-7" : "max-w-xl"}`}>
            {days.map((day) => {
              const dayKey = dateInputValue(day);
              const dayAppointments = appointments.filter(
                (appointment) => zonedDateKey(appointment.startsAt, appointment.timezone) === dayKey,
              );
              return (
                <section key={day.toISOString()} className="min-h-40 rounded-2xl border border-border bg-slate-50/60 p-3">
                  <h3 className={`mb-3 text-sm font-semibold ${isSameDay(day, new Date()) ? "text-primary" : "text-foreground"}`}>
                    {format(day, view === "week" ? "EEE d" : "EEEE, MMMM d")}
                  </h3>
                  <div className="space-y-2">
                    {dayAppointments.length ? dayAppointments.map(eventCard) : (
                      <p className="py-6 text-center text-xs text-muted-foreground">No appointments</p>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{selected ? selected.title : "New appointment"}</DialogTitle>
            <DialogDescription>
              {selected && !canManage ? "Appointment details" : selected ? scopeText : "Schedule time with a learner and care team."}
            </DialogDescription>
          </DialogHeader>
          {!canManage && selected ? (
            <div className="space-y-4 text-sm">
              <div className="grid gap-3 rounded-xl bg-slate-50 p-4 sm:grid-cols-2">
                <div><p className="text-xs font-semibold text-muted-foreground">Learner</p><p>{selected.learnerName}</p></div>
                <div><p className="text-xs font-semibold text-muted-foreground">Service</p><p>{APPOINTMENT_SERVICE_TYPE_LABELS[selected.serviceType]}</p></div>
                <div><p className="text-xs font-semibold text-muted-foreground">Status</p><p className="capitalize">{selected.status}</p></div>
                <div><p className="text-xs font-semibold text-muted-foreground">Date &amp; time</p><p>{zonedDateTimeLabel(selected.startsAt, selected.timezone)}–{zonedTimeLabel(selected.endsAt, selected.timezone)}</p></div>
                <div><p className="text-xs font-semibold text-muted-foreground">Timezone</p><p>{selected.timezone}</p></div>
              </div>
              {selected.location && <p><strong>Location/link:</strong> {selected.location}</p>}
              <div><p className="font-semibold">Participants</p><p>{selected.participants.map(memberName).join(", ")}</p></div>
              {selected.notes && <div><p className="font-semibold">Notes</p><p className="whitespace-pre-wrap text-muted-foreground">{selected.notes}</p></div>}
            </div>
          ) : (
            <Form {...form}>
              <form id="appointment-form" onSubmit={saveAppointment} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField control={form.control} name="learnerId" render={({ field }) => (
                    <FormItem>
                      <FormLabel>Learner</FormLabel>
                      <FormControl>
                        <select {...field} data-testid="select-appointment-learner" className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                          <option value={0}>Select a learner</option>
                          {learners.map((learner) => <option key={learner.id} value={learner.id}>{learner.name}</option>)}
                        </select>
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )} />
                  <FormField control={form.control} name="serviceType" render={({ field }) => (
                    <FormItem>
                      <FormLabel>Service type</FormLabel>
                      <FormControl>
                        <select
                          {...field}
                          data-testid="select-appointment-service-type"
                          className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                          onChange={(event) => {
                            const next = event.target.value as AppointmentForm["serviceType"];
                            const currentTitle = form.getValues("title").trim();
                            const previousLabel = APPOINTMENT_SERVICE_TYPE_LABELS[field.value];
                            field.onChange(next);
                            if (!currentTitle || currentTitle === previousLabel) {
                              form.setValue("title", APPOINTMENT_SERVICE_TYPE_LABELS[next], { shouldDirty: true });
                            }
                          }}
                        >
                          {APPOINTMENT_SERVICE_TYPES.map((type) => (
                            <option key={type} value={type}>{APPOINTMENT_SERVICE_TYPE_LABELS[type]}</option>
                          ))}
                        </select>
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )} />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField control={form.control} name="title" render={({ field }) => (
                    <FormItem>
                      <FormLabel>Appointment title</FormLabel>
                      <FormControl><Input {...field} data-testid="input-appointment-title" placeholder="Add a helpful detail" /></FormControl>
                      <FormMessage />
                    </FormItem>
                  )} />
                </div>
                <FormField control={form.control} name="participantIds" render={({ field }) => (
                  <FormItem>
                    <FormLabel>Team members</FormLabel>
                    <div className="grid max-h-36 gap-2 overflow-y-auto rounded-xl border border-border p-3 sm:grid-cols-2">
                      {members.length === 0 ? <p className="text-sm text-muted-foreground">No active team members are available.</p> : members.map((member) => (
                        <label key={member.id} className="flex cursor-pointer items-center gap-2 rounded-lg p-2 text-sm hover:bg-slate-50">
                          <input
                            type="checkbox"
                            data-testid={`checkbox-participant-${member.id}`}
                            checked={field.value.includes(member.id)}
                            onChange={() => field.onChange(field.value.includes(member.id)
                              ? field.value.filter((id) => id !== member.id)
                              : [...field.value, member.id])}
                          />
                          <span className="truncate">{memberName(member)} <span className="text-xs uppercase text-muted-foreground">· {member.role}</span></span>
                        </label>
                      ))}
                    </div>
                    <FormMessage />
                  </FormItem>
                )} />
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <FormField control={form.control} name="date" render={({ field }) => (
                    <FormItem><FormLabel>Date</FormLabel><FormControl><Input type="date" {...field} data-testid="input-appointment-date" /></FormControl><FormMessage /></FormItem>
                  )} />
                  <FormField control={form.control} name="startTime" render={({ field }) => (
                    <FormItem><FormLabel>Start</FormLabel><FormControl><Input type="time" {...field} data-testid="input-appointment-start" /></FormControl><FormMessage /></FormItem>
                  )} />
                  <FormField control={form.control} name="endDate" render={({ field }) => (
                    <FormItem><FormLabel>End date</FormLabel><FormControl><Input type="date" {...field} data-testid="input-appointment-end-date" /></FormControl><FormMessage /></FormItem>
                  )} />
                  <FormField control={form.control} name="endTime" render={({ field }) => (
                    <FormItem><FormLabel>End</FormLabel><FormControl><Input type="time" {...field} data-testid="input-appointment-end" /></FormControl><FormMessage /></FormItem>
                  )} />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField control={form.control} name="timezone" render={({ field }) => (
                    <FormItem>
                      <FormLabel>Timezone</FormLabel>
                      <FormControl><Input {...field} list="timezones" data-testid="input-appointment-timezone" /></FormControl>
                      <datalist id="timezones">
                        {(typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [browserTimezone, "UTC"]).map((zone) => <option key={zone} value={zone} />)}
                      </datalist>
                      <FormMessage />
                    </FormItem>
                  )} />
                  <FormField control={form.control} name="location" render={({ field }) => (
                    <FormItem><FormLabel>Location or meeting link</FormLabel><FormControl><Input {...field} data-testid="input-appointment-location" placeholder="Clinic room or https://…" /></FormControl><FormMessage /></FormItem>
                  )} />
                </div>
                <FormField control={form.control} name="notes" render={({ field }) => (
                  <FormItem><FormLabel>Notes</FormLabel><FormControl><Textarea {...field} data-testid="input-appointment-notes" rows={3} /></FormControl><FormMessage /></FormItem>
                )} />
                {selected ? (
                  <>
                    {isRecurring && (
                      <div className="rounded-xl border border-border bg-slate-50 p-3">
                        <label className="text-sm font-semibold" htmlFor="appointment-scope">Apply changes to</label>
                        <select id="appointment-scope" value={scope} onChange={(event) => changeScope(event.target.value as AppointmentScope)} data-testid="select-appointment-scope" className="mt-2 flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                          <option value="occurrence">This occurrence only</option>
                          {selected.status !== "completed" && <option value="future">This and future occurrences</option>}
                          {selected.status !== "completed" && <option value="series">Entire non-completed series</option>}
                        </select>
                        <p className="mt-2 text-xs text-muted-foreground">{scopeText}</p>
                      </div>
                    )}
                    <FormField control={form.control} name="status" render={({ field }) => (
                      <FormItem>
                        <FormLabel>Status</FormLabel>
                        <FormControl>
                          <select {...field} data-testid="select-appointment-status" className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                            <option value="scheduled">Scheduled</option>
                            {scope === "occurrence" && <option value="completed">Completed</option>}
                            <option value="cancelled">Cancelled</option>
                          </select>
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )} />
                  </>
                ) : (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <FormField control={form.control} name="recurrence" render={({ field }) => (
                      <FormItem>
                        <FormLabel>Recurrence</FormLabel>
                        <FormControl>
                          <select {...field} data-testid="select-appointment-recurrence" className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                            <option value="none">Does not repeat</option>
                            <option value="weekly">Weekly</option>
                          </select>
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )} />
                    {recurrence === "weekly" && (
                      <>
                        <FormField control={form.control} name="recurrenceUntil" render={({ field }) => (
                          <FormItem><FormLabel>Repeat until</FormLabel><FormControl><Input type="date" {...field} data-testid="input-recurrence-until" /></FormControl><FormMessage /></FormItem>
                        )} />
                        <FormField control={form.control} name="recurrenceWeekdays" render={({ field }) => (
                          <FormItem className="sm:col-span-2">
                            <FormLabel>Repeat on</FormLabel>
                            <FormControl>
                              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                                {WEEKDAYS.map((weekday) => {
                                  const selectedWeekday = field.value.includes(weekday.value);
                                  return (
                                    <label key={weekday.value} className="flex cursor-pointer items-center gap-2 rounded-lg border border-border p-2 text-sm hover:bg-slate-50">
                                      <input
                                        type="checkbox"
                                        data-testid={`checkbox-recurrence-weekday-${weekday.value}`}
                                        checked={selectedWeekday}
                                        onChange={() => field.onChange(selectedWeekday
                                          ? field.value.filter((value) => value !== weekday.value)
                                          : [...field.value, weekday.value])}
                                      />
                                      <span>{weekday.label}</span>
                                    </label>
                                  );
                                })}
                              </div>
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )} />
                      </>
                    )}
                  </div>
                )}
                {submitError && (
                  <p role="alert" data-testid="status-appointment-submit-error" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-medium text-red-800">
                    {submitError}
                  </p>
                )}
              </form>
            </Form>
          )}
          <DialogFooter className="gap-2">
            {canManage && selected && (
              <Button type="button" variant="outline" onClick={() => setDeleteOpen(true)} data-testid="button-delete-appointment" className="mr-auto gap-2 text-destructive">
                <Trash2 className="h-4 w-4" /> Delete
              </Button>
            )}
            <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Close</Button>
            {canManage && (
              <Button form="appointment-form" type="submit" disabled={saving} data-testid="button-save-appointment" className="gap-2">
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                {saving ? "Saving…" : selected ? "Save changes" : "Create appointment"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {scope === "occurrence" ? "this appointment" : scope === "future" ? "this and future appointments" : "the non-completed series"}?</AlertDialogTitle>
            <AlertDialogDescription>{deleteScopeText} Deletion cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep appointment</AlertDialogCancel>
            <AlertDialogAction onClick={() => void deleteAppointment()} disabled={deleting} className="bg-destructive text-white">
              {deleting ? "Deleting…" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppLayout>
  );
}
