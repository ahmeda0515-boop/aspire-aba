import { useState, useEffect, useCallback } from "react";
import { Link, useLocation } from "wouter";
import { AppLayout } from "@/components/app/AppLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { api, APPOINTMENT_SERVICE_TYPE_LABELS, type Appointment, type Learner, type LearnerComplianceItem, type SessionNote, type TeamMember } from "@/lib/api";
import { LearnerProfileCard } from "@/components/app/LearnerProfileCard";
import { GuardianAccessPanel } from "@/components/app/GuardianAccessPanel";
import { useAuth } from "@/lib/useAuth";
import { useToast } from "@/hooks/use-toast";
import { zonedDateTimeLabel } from "@/lib/schedule";
import {
  Plus, FileText, Pencil, Trash2, CalendarDays, BarChart2, BookOpen,
  UserCheck, ClipboardList, Search, Loader2, Users, ListFilter, Printer, X,
} from "lucide-react";
import { format } from "date-fns";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { VBMAPPTab } from "@/components/app/VBMAPPTab";
import { ProgramsTab } from "@/components/app/ProgramsTab";
import { TreatmentPlanTab } from "@/components/app/TreatmentPlanTab";
import { AuthorizationSummary, AuthorizationsTab } from "@/components/app/AuthorizationsTab";

type Tab = "notes" | "vbmapp" | "programs" | "plan" | "authorizations";
type NoteTypeFilter = "all" | "97153" | "97155" | "97156" | "other";

const noteTypeLabels: Record<Exclude<NoteTypeFilter, "all">, string> = {
  "97153": "97153 — Adaptive behavior treatment",
  "97155": "97155 — Protocol modification",
  "97156": "97156 — Caregiver guidance",
  other: "Other / unspecified",
};

function noteMatchesType(note: SessionNote, noteType: NoteTypeFilter) {
  if (noteType === "all") return true;
  const codes = note.billingCodes ?? [];
  if (noteType === "other") {
    return !codes.some((code) => code === "97153" || code === "97155" || code === "97156");
  }
  return codes.includes(noteType);
}

function noteTypeSummary(note: SessionNote) {
  const recognized = (note.billingCodes ?? []).filter(
    (code) => code === "97153" || code === "97155" || code === "97156",
  );
  return recognized.length > 0 ? recognized.join(", ") : "Other / unspecified";
}

interface Props { learnerId: string }

export default function LearnerDetailPage({ learnerId }: Props) {
  const { user } = useAuth();
  const canManage = user?.role === "admin" || user?.role === "org_admin" || user?.role === "bcba";
  const { toast } = useToast();
  const id = parseInt(learnerId, 10);
  const [, navigate] = useLocation();
  const [learner, setLearner] = useState<Learner | null>(null);
  const [compliance, setCompliance] = useState<LearnerComplianceItem[] | undefined>(undefined);
  const [notes, setNotes] = useState<SessionNote[]>([]);
  const [assigned, setAssigned] = useState<TeamMember[]>([]);
  const [allMembers, setAllMembers] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<Tab>("notes");
  const [deleteNoteId, setDeleteNoteId] = useState<number | null>(null);
  const [assignOpen, setAssignOpen] = useState(false);
  const [pendingIds, setPendingIds] = useState<string[]>([]);
  const [savingAssign, setSavingAssign] = useState(false);
  const [assignmentSearch, setAssignmentSearch] = useState("");
  const [assignmentError, setAssignmentError] = useState<string | null>(null);
  const [clearAssignmentsOpen, setClearAssignmentsOpen] = useState(false);
  const [showNoteFilters, setShowNoteFilters] = useState(false);
  const [noteDateFrom, setNoteDateFrom] = useState("");
  const [noteDateTo, setNoteDateTo] = useState("");
  const [noteTypeFilter, setNoteTypeFilter] = useState<NoteTypeFilter>("all");
  const [upcomingAppointments, setUpcomingAppointments] = useState<Appointment[]>([]);
  const [appointmentsLoading, setAppointmentsLoading] = useState(true);
  const [appointmentsError, setAppointmentsError] = useState<string | null>(null);

  const load = useCallback(() => {
    Promise.all([
      api.learners.get(id),
      api.notes.list(id),
      api.assignments.list(id),
      canManage ? api.team.list() : Promise.resolve({ members: [] }),
    ])
      .then(([l, n, a, t]) => {
        setLearner(l.learner);
        setCompliance(l.compliance);
        setNotes([...n.notes].reverse());
        setAssigned(a.therapists);
        setAllMembers(t.members);
      })
      .catch(() => navigate("/app/learners"))
      .finally(() => setLoading(false));
  }, [id, navigate, canManage]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const from = new Date();
    const to = new Date(from);
    to.setDate(to.getDate() + 90);
    setAppointmentsLoading(true);
    api.learners.appointments(id, { from: from.toISOString(), to: to.toISOString() })
      .then(({ appointments }) => {
        setUpcomingAppointments(
          [...appointments]
            .filter((appointment) => appointment.status !== "cancelled")
            .sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime())
            .slice(0, 3),
        );
        setAppointmentsError(null);
      })
      .catch((error: Error) => setAppointmentsError(error.message))
      .finally(() => setAppointmentsLoading(false));
  }, [id]);

  const openAssign = () => {
    setPendingIds(assigned.map((a) => a.id));
    setAssignmentSearch("");
    setAssignmentError(null);
    setAssignOpen(true);
  };

  const performSaveAssignments = async () => {
    setSavingAssign(true);
    setAssignmentError(null);
    try {
      await api.assignments.set(id, pendingIds);
      setAssigned(allMembers.filter((member) => pendingIds.includes(member.id)));
      setAssignOpen(false);
      setClearAssignmentsOpen(false);
      toast({
        title: "BT assignments updated",
        description: pendingIds.length === 0
          ? "All BTs were removed from this learner."
          : `${pendingIds.length} BT${pendingIds.length === 1 ? "" : "s"} assigned.`,
      });
      load();
    } catch (error) {
      setAssignmentError((error as Error).message);
    } finally {
      setSavingAssign(false);
    }
  };

  const saveAssignments = () => {
    if (assigned.length > 0 && pendingIds.length === 0) {
      setClearAssignmentsOpen(true);
      return;
    }
    void performSaveAssignments();
  };

  const togglePending = (uid: string) =>
    setPendingIds((prev) => prev.includes(uid) ? prev.filter((x) => x !== uid) : [...prev, uid]);

  const memberName = (m: TeamMember) =>
    [m.firstName, m.lastName].filter(Boolean).join(" ") || m.email || `Team member ${m.id.slice(-6)}`;

  const eligibleMembers = allMembers.filter(
    (member) => member.status === "active" && member.role === "rbt",
  );
  const normalizedSearch = assignmentSearch.trim().toLowerCase();
  const visibleMembers = eligibleMembers
    .filter((member) => {
      if (!normalizedSearch) return true;
      return `${memberName(member)} ${member.email ?? ""}`.toLowerCase().includes(normalizedSearch);
    })
    .sort((a, b) => {
      const selectedDifference = Number(pendingIds.includes(b.id)) - Number(pendingIds.includes(a.id));
      return selectedDifference || memberName(a).localeCompare(memberName(b));
    });
  const originalIds = assigned.map((member) => member.id).sort();
  const hasAssignmentChanges =
    JSON.stringify(originalIds) !== JSON.stringify([...pendingIds].sort());
  const hasNoteFilters = Boolean(noteDateFrom || noteDateTo || noteTypeFilter !== "all");
  const filteredNotes = notes.filter((note) =>
    (!noteDateFrom || note.sessionDate >= noteDateFrom) &&
    (!noteDateTo || note.sessionDate <= noteDateTo) &&
    noteMatchesType(note, noteTypeFilter)
  );
  const clearNoteFilters = () => {
    setNoteDateFrom("");
    setNoteDateTo("");
    setNoteTypeFilter("all");
  };

  const handleDeleteNote = async () => {
    if (deleteNoteId === null) return;
    await api.notes.delete(id, deleteNoteId).catch(() => {});
    setDeleteNoteId(null);
    load();
  };

  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: "notes", label: "Session Notes", icon: <FileText className="w-4 h-4" /> },
    { id: "vbmapp", label: "VB-MAPP", icon: <BarChart2 className="w-4 h-4" /> },
    { id: "programs", label: "Programs", icon: <BookOpen className="w-4 h-4" /> },
    { id: "plan", label: "Treatment Plan", icon: <ClipboardList className="w-4 h-4" /> },
    { id: "authorizations", label: "Authorizations", icon: <UserCheck className="w-4 h-4" /> },
  ];

  if (loading) {
    return (
      <AppLayout title="Loading…" backHref="/app/learners">
        <div className="max-w-4xl mx-auto space-y-3">
          {[1, 2, 3].map((i) => <div key={i} className="h-24 bg-white rounded-xl border animate-pulse" />)}
        </div>
      </AppLayout>
    );
  }

  if (!learner) return null;

  return (
    <AppLayout title={learner.name} backHref="/app/learners">
      <div className="max-w-4xl mx-auto space-y-5">
        {/* Learner info card */}
        <div className="bg-white rounded-2xl border border-border p-5">
          <div className="flex items-start gap-3 sm:gap-4">
            <div className="w-14 h-14 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
              <span className="text-primary font-bold text-xl">{learner.name.charAt(0).toUpperCase()}</span>
            </div>
            <div className="flex-1 min-w-0">
              <h2 className="text-xl font-bold text-foreground">{learner.name}</h2>
              <div className="flex flex-wrap gap-x-6 gap-y-1 mt-1.5 text-sm text-muted-foreground">
                {learner.dateOfBirth && (
                  <span className="flex items-center gap-1.5">
                    <CalendarDays className="w-3.5 h-3.5" />
                    {format(new Date(learner.dateOfBirth + "T00:00:00"), "MMMM d, yyyy")}
                  </span>
                )}
                {learner.diagnosis && <span>Dx: {learner.diagnosis}</span>}
              </div>
              {learner.notes && (
                <p className="mt-2 text-sm text-muted-foreground bg-slate-50 rounded-lg p-3">{learner.notes}</p>
              )}

              {/* Assigned behavior technicians */}
              <LearnerProfileCard
                learner={learner}
                compliance={compliance}
                editHref={canManage ? `/app/learners/${id}/edit` : undefined}
              />
              {canManage && <GuardianAccessPanel learner={learner} />}

              <div className="mt-4"><AuthorizationSummary learnerId={id} /></div>

              {/* Assigned behavior technicians */}
              <div className="mt-4 rounded-xl border border-border bg-slate-50/70 p-3">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2">
                    <Users className="w-4 h-4 text-primary" />
                    <span className="text-sm font-semibold text-foreground">Assigned BTs</span>
                    <span className="text-xs rounded-full bg-white border border-border px-2 py-0.5 text-muted-foreground">
                      {assigned.length}
                    </span>
                  </div>
                  {canManage && (
                    <Button onClick={openAssign} variant="outline" size="sm" className="rounded-lg gap-1.5 bg-white w-full sm:w-auto">
                      <UserCheck className="w-3.5 h-3.5" /> Manage BTs
                    </Button>
                  )}
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                {assigned.length > 0 ? (
                  assigned.map((a) => (
                      <span key={a.id} className="inline-flex items-center gap-1.5 text-xs bg-primary/8 text-primary px-2 py-1 rounded-full font-medium">
                        {a.profileImageUrl
                          ? <img src={a.profileImageUrl} className="w-4 h-4 rounded-full" alt={memberName(a)} />
                          : <span className="w-4 h-4 rounded-full bg-primary/20 flex items-center justify-center text-[10px] font-bold">{memberName(a).charAt(0)}</span>
                        }
                        {memberName(a)}
                      </span>
                    ))
                ) : (
                  <span className="text-xs text-muted-foreground">No behavior technicians are assigned yet.</span>
                )}
                </div>
              </div>
            </div>
            {canManage && (
              <Link href={`/app/learners/${id}/edit`}>
                <Button variant="outline" size="sm" className="rounded-lg gap-1.5 shrink-0 w-9 px-0 sm:w-auto sm:px-3" aria-label="Edit learner">
                  <Pencil className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Edit</span>
                </Button>
              </Link>
            )}
          </div>
        </div>

        {/* Upcoming appointments */}
        <div className="rounded-2xl border border-border bg-white p-5" data-testid="card-learner-upcoming-appointments">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="flex items-center gap-2 font-semibold text-foreground">
                <CalendarDays className="h-4 w-4 text-primary" /> Upcoming appointments
              </h2>
              <p className="mt-1 text-xs text-muted-foreground">The next scheduled visits for {learner.name}.</p>
            </div>
            <Link href={`/app/schedule?learnerId=${id}`}>
              <Button variant="outline" size="sm" data-testid="link-learner-schedule" className="w-full gap-2 rounded-lg sm:w-auto">
                {canManage && <Plus className="h-3.5 w-3.5" />}
                {canManage ? "Schedule appointment" : "View schedule"}
              </Button>
            </Link>
          </div>
          {appointmentsLoading ? (
            <div className="mt-4 h-16 animate-pulse rounded-xl bg-slate-100" data-testid="status-learner-appointments-loading" />
          ) : appointmentsError ? (
            <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700" data-testid="status-learner-appointments-error">
              Appointments could not be loaded: {appointmentsError}
            </p>
          ) : upcomingAppointments.length === 0 ? (
            <p className="mt-4 rounded-xl border border-dashed border-border py-6 text-center text-sm text-muted-foreground" data-testid="status-learner-appointments-empty">
              No upcoming appointments.
            </p>
          ) : (
            <div className="mt-4 grid gap-2 sm:grid-cols-3">
              {upcomingAppointments.map((appointment) => (
                <div key={appointment.id} className="h-full rounded-xl border border-border p-3" data-testid={`card-learner-appointment-${appointment.id}`}>
                    <p className="truncate text-sm font-semibold text-foreground">{appointment.title}</p>
                    <p className="mt-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{APPOINTMENT_SERVICE_TYPE_LABELS[appointment.serviceType]}</p>
                    <p className="mt-1 text-xs text-primary">
                      {zonedDateTimeLabel(appointment.startsAt, appointment.timezone)} · {appointment.timezone}
                    </p>
                    <p className="mt-1 truncate text-xs text-muted-foreground">
                      {appointment.participants.map((participant) =>
                        [participant.firstName, participant.lastName].filter(Boolean).join(" ") || participant.email
                      ).filter(Boolean).join(", ") || "No participants"}
                    </p>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Tab bar */}
        <div className="flex gap-1 bg-white rounded-xl border border-border p-1">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id)}
              className={`flex-1 flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-all
                ${activeTab === t.id
                  ? "bg-primary text-white shadow-sm"
                  : "text-muted-foreground hover:text-foreground hover:bg-slate-50"}`}
            >
              {t.icon}
              <span className="hidden sm:inline">{t.label}</span>
            </button>
          ))}
        </div>

        {/* Tab content */}
        {activeTab === "notes" && (
          <div className="notes-screen-view">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
              <p className="text-sm text-muted-foreground font-medium">
                {hasNoteFilters
                  ? `${filteredNotes.length} of ${notes.length} notes`
                  : `${notes.length} ${notes.length === 1 ? "note" : "notes"}`}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowNoteFilters((open) => !open)}
                  aria-expanded={showNoteFilters}
                  className="rounded-xl gap-2"
                >
                  <ListFilter className="w-4 h-4" />
                  Filter
                  {hasNoteFilters && (
                    <span className="w-2 h-2 rounded-full bg-primary" aria-label="Filters active" />
                  )}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => window.print()}
                  disabled={filteredNotes.length === 0}
                  className="rounded-xl gap-2"
                >
                  <Printer className="w-4 h-4" /> Print
                </Button>
                <Link href={`/app/learners/${id}/notes/new`}>
                  <Button className="bg-primary hover:bg-primary/90 text-white rounded-xl gap-2">
                    <Plus className="w-4 h-4" /> New Note
                  </Button>
                </Link>
              </div>
            </div>

            {showNoteFilters && (
              <div className="mb-4 rounded-xl border border-border bg-slate-50/70 p-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="space-y-1.5">
                    <span className="text-xs font-semibold text-muted-foreground">From date</span>
                    <Input
                      type="date"
                      value={noteDateFrom}
                      max={noteDateTo || undefined}
                      onChange={(event) => setNoteDateFrom(event.target.value)}
                      className="bg-white"
                    />
                  </label>
                  <label className="space-y-1.5">
                    <span className="text-xs font-semibold text-muted-foreground">To date</span>
                    <Input
                      type="date"
                      value={noteDateTo}
                      min={noteDateFrom || undefined}
                      onChange={(event) => setNoteDateTo(event.target.value)}
                      className="bg-white"
                    />
                  </label>
                  <label className="space-y-1.5">
                    <span className="text-xs font-semibold text-muted-foreground">Note type</span>
                    <select
                      value={noteTypeFilter}
                      onChange={(event) => setNoteTypeFilter(event.target.value as NoteTypeFilter)}
                      className="flex h-10 w-full rounded-md border border-input bg-white px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <option value="all">All note types</option>
                      {Object.entries(noteTypeLabels).map(([value, label]) => (
                        <option key={value} value={value}>{label}</option>
                      ))}
                    </select>
                  </label>
                </div>
                {hasNoteFilters && (
                  <button
                    type="button"
                    onClick={clearNoteFilters}
                    className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:text-primary/80"
                  >
                    <X className="w-3.5 h-3.5" /> Clear filters
                  </button>
                )}
              </div>
            )}

            {notes.length === 0 ? (
              <div className="text-center py-16 bg-white rounded-2xl border border-dashed border-border">
                <FileText className="w-10 h-10 text-muted-foreground/40 mx-auto mb-3" />
                <p className="font-medium text-muted-foreground">No session notes yet</p>
                <Link href={`/app/learners/${id}/notes/new`}>
                  <Button className="mt-5 bg-primary text-white rounded-xl gap-2">
                    <Plus className="w-4 h-4" /> New Note
                  </Button>
                </Link>
              </div>
            ) : filteredNotes.length === 0 ? (
              <div className="text-center py-12 bg-white rounded-2xl border border-dashed border-border">
                <ListFilter className="w-9 h-9 text-muted-foreground/40 mx-auto mb-3" />
                <p className="font-medium text-foreground">No notes match these filters</p>
                <p className="text-sm text-muted-foreground mt-1">Try a wider date range or another note type.</p>
                <Button variant="outline" onClick={clearNoteFilters} className="mt-4 rounded-xl">
                  Clear filters
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredNotes.map((note) => (
                  <div key={note.id} className="bg-white rounded-xl border border-border p-5 group hover:border-primary/20 hover:shadow-sm transition-all">
                    <div className="flex flex-wrap items-start gap-2 sm:gap-3 mb-3">
                      <div className="flex items-center gap-2 flex-1 min-w-[180px]">
                        <CalendarDays className="w-4 h-4 text-primary shrink-0" />
                        <span className="font-semibold text-foreground text-sm">
                          {format(new Date(note.sessionDate + "T00:00:00"), "EEEE, MMMM d, yyyy")}
                        </span>
                      </div>
                      <span className="text-[11px] font-medium rounded-full bg-slate-100 text-slate-600 px-2 py-1 shrink-0">
                        {noteTypeSummary(note)}
                      </span>
                        {note.status !== "draft" && note.lateStatus === "late" && (
                          <span className="text-[11px] font-semibold rounded-full border border-red-200 bg-red-50 text-red-700 px-2 py-1 shrink-0">
                            Late submission
                          </span>
                        )}
                        {note.status !== "draft" && note.lateStatus === "unknown" && (
                          <span className="text-[11px] font-medium rounded-full border border-slate-200 bg-slate-50 text-slate-600 px-2 py-1 shrink-0">
                            Late status unknown
                          </span>
                        )}
                      <div className="flex items-center gap-1 ml-auto opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 transition-opacity shrink-0">
                        <Link href={`/app/learners/${id}/notes/${note.id}`}>
                          <Button variant="ghost" size="sm" aria-label="Edit note" className="h-8 px-2 rounded-lg text-muted-foreground hover:text-primary">
                            <Pencil className="w-3.5 h-3.5" />
                          </Button>
                        </Link>
                        <Button variant="ghost" size="sm"
                          aria-label="Delete note"
                          className="h-8 px-2 rounded-lg text-muted-foreground hover:text-destructive"
                          onClick={() => setDeleteNoteId(note.id)}>
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </div>
                    {note.content && (
                      <p className="text-sm text-slate-700 line-clamp-3 leading-relaxed">{note.content}</p>
                    )}
                    {(note.targetsAddressed || note.nextSteps) && (
                      <div className="mt-3 pt-3 border-t border-border grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {note.targetsAddressed && (
                          <div>
                            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1">Targets</p>
                            <p className="text-xs text-slate-600 line-clamp-2">{note.targetsAddressed}</p>
                          </div>
                        )}
                        {note.nextSteps && (
                          <div>
                            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1">Next Steps</p>
                            <p className="text-xs text-slate-600 line-clamp-2">{note.nextSteps}</p>
                          </div>
                        )}
                      </div>
                    )}
                    <div className="mt-3 flex justify-end">
                      <Link href={`/app/learners/${id}/notes/${note.id}`}>
                        <Button variant="ghost" size="sm" className="text-xs text-primary hover:text-primary/80 h-6 px-2">
                          Open full note →
                        </Button>
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === "vbmapp" && <VBMAPPTab learnerId={id} learnerName={learner.name} />}
        {activeTab === "programs" && <ProgramsTab learnerId={id} />}
        {activeTab === "plan" && <TreatmentPlanTab learnerId={id} learnerName={learner.name} />}
        {activeTab === "authorizations" && <AuthorizationsTab learnerId={id} canManage={canManage} />}
      </div>

      {activeTab === "notes" && learner && (
        <section id="notes-print-view" aria-hidden="true">
          <header>
            <h1>{learner.name} — Session Notes</h1>
            <p>
              {noteDateFrom || noteDateTo
                ? `Date range: ${noteDateFrom || "Earliest"} through ${noteDateTo || "Latest"}`
                : "All dates"}
              {" · "}
              {noteTypeFilter === "all" ? "All note types" : noteTypeLabels[noteTypeFilter]}
              {" · "}
              {filteredNotes.length} {filteredNotes.length === 1 ? "note" : "notes"}
            </p>
          </header>
          {filteredNotes.map((note) => (
            <article key={note.id}>
              <div className="print-note-heading">
                <h2>{format(new Date(note.sessionDate + "T00:00:00"), "MMMM d, yyyy")}</h2>
                <strong>{noteTypeSummary(note)}</strong>
              </div>
              <p className="print-note-meta">
                Billing codes: {(note.billingCodes ?? []).length > 0
                  ? note.billingCodes.join(", ")
                  : "None recorded"}
              </p>
              <p className="print-note-meta">
                Appointment: {note.appointmentLinkage === "linked" ? `Linked (#${note.appointmentId})` : "Unlinked"} ·
                {" "}Late status: {note.status === "draft" ? "Draft (not evaluated)" : note.lateStatus.replace("_", " ")}
              </p>
              {note.content && <p className="print-note-content">{note.content}</p>}
              {note.targetsAddressed && (
                <div><h3>Targets addressed</h3><p>{note.targetsAddressed}</p></div>
              )}
              {note.nextSteps && (
                <div><h3>Next steps</h3><p>{note.nextSteps}</p></div>
              )}
              {note.signature && (
                <div className="print-signature">
                  <h3>Therapist signature</h3>
                  <img src={note.signature} alt="Therapist signature" />
                </div>
              )}
            </article>
          ))}
        </section>
      )}

      <AlertDialog open={deleteNoteId !== null} onOpenChange={(o) => !o && setDeleteNoteId(null)}>
        <AlertDialogContent className="rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this note?</AlertDialogTitle>
            <AlertDialogDescription>This action cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-xl">Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDeleteNote} className="bg-destructive text-white rounded-xl">Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Manage behavior technicians dialog */}
      <Dialog open={assignOpen} onOpenChange={setAssignOpen}>
        <DialogContent className="sm:max-w-lg rounded-2xl max-h-[90vh] flex flex-col">
          <DialogHeader>
            <DialogTitle>Manage BT assignments</DialogTitle>
            <p className="text-sm text-muted-foreground">
              Choose active behavior technicians who should have access to {learner.name}.
            </p>
          </DialogHeader>
          <div className="space-y-3 flex-1 min-h-0 overflow-y-auto pr-1">
            {eligibleMembers.length > 0 && (
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input
                  value={assignmentSearch}
                  onChange={(event) => setAssignmentSearch(event.target.value)}
                  placeholder="Search BTs by name or email"
                  className="pl-9 rounded-xl"
                />
              </div>
            )}
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{pendingIds.length} selected</span>
              {pendingIds.length > 0 && (
                <button type="button" className="text-destructive hover:underline" onClick={() => setPendingIds([])}>
                  Clear all
                </button>
              )}
            </div>
            {eligibleMembers.length === 0 ? (
              <div className="text-center py-7 rounded-xl border border-dashed border-border">
                <Users className="w-9 h-9 text-muted-foreground/40 mx-auto mb-2" />
                <p className="text-sm font-medium">No active BTs are available</p>
                <p className="text-xs text-muted-foreground mt-1">Invite an RBT/BT to your team before assigning them.</p>
                <Link href="/app/team">
                  <Button variant="outline" size="sm" className="mt-4 rounded-lg">Go to Team</Button>
                </Link>
              </div>
            ) : visibleMembers.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-8">No BTs match your search.</p>
            ) : (
              <div className="rounded-xl border border-border divide-y divide-border max-h-72 overflow-y-auto">
                {visibleMembers.map((m) => {
                  const name = memberName(m);
                  const sel = pendingIds.includes(m.id);
                  return (
                    <button key={m.id} type="button" onClick={() => togglePending(m.id)} aria-pressed={sel}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 text-left transition-colors ${sel ? "bg-primary/5" : "hover:bg-slate-50"}`}>
                      <div className={`w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 transition-colors ${sel ? "bg-primary border-primary" : "border-border"}`}>
                        {sel && <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>}
                      </div>
                      {m.profileImageUrl
                        ? <img src={m.profileImageUrl} className="w-7 h-7 rounded-full object-cover shrink-0" alt={name} />
                        : <div className="w-7 h-7 rounded-full bg-primary/10 flex items-center justify-center shrink-0"><span className="text-primary font-bold text-xs">{name.charAt(0)}</span></div>
                      }
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-foreground truncate">{name}</p>
                        <p className="text-xs text-muted-foreground truncate">{m.email ?? "RBT"} · Active RBT</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
            {assignmentError && (
              <p role="alert" className="text-sm text-destructive bg-destructive/5 rounded-lg p-3">
                {assignmentError}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAssignOpen(false)} className="rounded-xl">Cancel</Button>
            <Button onClick={saveAssignments} disabled={savingAssign || !hasAssignmentChanges} className="bg-primary text-white rounded-xl gap-2">
              {savingAssign && <Loader2 className="w-4 h-4 animate-spin" />}
              {savingAssign ? "Saving…" : `Save ${pendingIds.length} assignment${pendingIds.length === 1 ? "" : "s"}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={clearAssignmentsOpen} onOpenChange={setClearAssignmentsOpen}>
        <AlertDialogContent className="rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Remove every assigned BT?</AlertDialogTitle>
            <AlertDialogDescription>
              These technicians will immediately lose access to {learner.name}. You can assign them again later.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-xl">Keep assignments</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void performSaveAssignments()}
              className="bg-destructive text-white rounded-xl"
            >
              Remove all BTs
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppLayout>
  );
}
