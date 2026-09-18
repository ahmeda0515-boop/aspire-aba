import { useState, useEffect, useCallback } from "react";
import { Link, useLocation } from "wouter";
import { AppLayout } from "@/components/app/AppLayout";
import { Button } from "@/components/ui/button";
import { api, type Client, type SessionNote } from "@/lib/api";
import { Plus, FileText, Pencil, Trash2, CalendarDays } from "lucide-react";
import { format } from "date-fns";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel,
  AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

interface Props { clientId: string }

export default function ClientDetailPage({ clientId }: Props) {
  const id = parseInt(clientId, 10);
  const [, navigate] = useLocation();
  const [client, setClient] = useState<Client | null>(null);
  const [notes, setNotes] = useState<SessionNote[]>([]);
  const [loading, setLoading] = useState(true);
  const [deleteNoteId, setDeleteNoteId] = useState<number | null>(null);

  const load = useCallback(() => {
    Promise.all([api.clients.get(id), api.notes.list(id)])
      .then(([c, n]) => { setClient(c.client); setNotes(n.notes.reverse()); })
      .catch(() => navigate("/app"))
      .finally(() => setLoading(false));
  }, [id, navigate]);

  useEffect(() => { load(); }, [load]);

  const handleDeleteNote = async () => {
    if (deleteNoteId === null) return;
    await api.notes.delete(id, deleteNoteId).catch(() => {});
    setDeleteNoteId(null);
    load();
  };

  if (loading) {
    return (
      <AppLayout title="Loading…" backHref="/app">
        <div className="max-w-3xl mx-auto space-y-3">
          {[1, 2, 3].map((i) => <div key={i} className="h-24 bg-white rounded-xl border animate-pulse" />)}
        </div>
      </AppLayout>
    );
  }

  if (!client) return null;

  return (
    <AppLayout title={client.name} backHref="/app">
      <div className="max-w-3xl mx-auto space-y-6">
        {/* Client info card */}
        <div className="bg-white rounded-2xl border border-border p-6">
          <div className="flex items-start gap-4">
            <div className="w-14 h-14 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
              <span className="text-primary font-bold text-xl">{client.name.charAt(0).toUpperCase()}</span>
            </div>
            <div className="flex-1">
              <h2 className="text-xl font-bold text-foreground">{client.name}</h2>
              <div className="flex flex-wrap gap-x-6 gap-y-1 mt-2 text-sm text-muted-foreground">
                {client.dateOfBirth && (
                  <span className="flex items-center gap-1.5">
                    <CalendarDays className="w-3.5 h-3.5" />
                    {format(new Date(client.dateOfBirth + "T00:00:00"), "MMMM d, yyyy")}
                  </span>
                )}
                {client.diagnosis && <span>Dx: {client.diagnosis}</span>}
              </div>
              {client.notes && (
                <p className="mt-3 text-sm text-muted-foreground bg-slate-50 rounded-lg p-3">{client.notes}</p>
              )}
            </div>
            <Link href={`/app/clients/${id}/edit`}>
              <Button variant="outline" size="sm" className="rounded-lg gap-1.5 shrink-0">
                <Pencil className="w-3.5 h-3.5" /> Edit
              </Button>
            </Link>
          </div>
        </div>

        {/* Session notes */}
        <div>
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-lg font-semibold text-foreground">Session Notes</h3>
              <p className="text-sm text-muted-foreground">{notes.length} {notes.length === 1 ? "note" : "notes"}</p>
            </div>
            <Link href={`/app/clients/${id}/notes/new`}>
              <Button className="bg-primary hover:bg-primary/90 text-white rounded-xl gap-2">
                <Plus className="w-4 h-4" /> New Note
              </Button>
            </Link>
          </div>

          {notes.length === 0 ? (
            <div className="text-center py-16 bg-white rounded-2xl border border-dashed border-border">
              <FileText className="w-10 h-10 text-muted-foreground/40 mx-auto mb-3" />
              <p className="font-medium text-muted-foreground">No session notes yet</p>
              <p className="text-sm text-muted-foreground/70 mt-1">Create the first note for this session.</p>
              <Link href={`/app/clients/${id}/notes/new`}>
                <Button className="mt-5 bg-primary text-white rounded-xl gap-2">
                  <Plus className="w-4 h-4" /> New Note
                </Button>
              </Link>
            </div>
          ) : (
            <div className="space-y-3">
              {notes.map((note) => (
                <div key={note.id} className="bg-white rounded-xl border border-border p-5 group hover:border-primary/20 hover:shadow-sm transition-all">
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <div className="flex items-center gap-2">
                      <CalendarDays className="w-4 h-4 text-primary shrink-0" />
                      <span className="font-semibold text-foreground text-sm">
                        {format(new Date(note.sessionDate + "T00:00:00"), "EEEE, MMMM d, yyyy")}
                      </span>
                      {note.status !== "draft" && note.lateStatus === "late" && (
                        <span className="text-[11px] font-semibold rounded-full border border-red-200 bg-red-50 text-red-700 px-2 py-1">
                          Late submission
                        </span>
                      )}
                      {note.status !== "draft" && note.lateStatus === "unknown" && (
                        <span className="text-[11px] font-medium rounded-full border border-slate-200 bg-slate-50 text-slate-600 px-2 py-1">
                          Late status unknown
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                      <Link href={`/app/clients/${id}/notes/${note.id}`}>
                        <Button variant="ghost" size="sm" className="h-7 px-2 rounded-lg text-muted-foreground hover:text-primary">
                          <Pencil className="w-3.5 h-3.5" />
                        </Button>
                      </Link>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 rounded-lg text-muted-foreground hover:text-destructive"
                        onClick={() => setDeleteNoteId(note.id)}
                      >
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
                    <Link href={`/app/clients/${id}/notes/${note.id}`}>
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
      </div>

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
    </AppLayout>
  );
}
