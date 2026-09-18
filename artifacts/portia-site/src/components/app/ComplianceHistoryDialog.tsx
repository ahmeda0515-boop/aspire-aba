import { useState, useEffect } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api, type ComplianceAuditEvent } from "@/lib/api";
import { format } from "date-fns";
import { Loader2, ShieldAlert } from "lucide-react";

function formatFieldName(key: string): string {
  return key.replace(/([A-Z])/g, ' $1').replace(/^./, (str) => str.toUpperCase());
}

function StateDisplay({ stateObj }: { stateObj: Record<string, unknown> | null }) {
  if (!stateObj || Object.keys(stateObj).length === 0) {
    return <span className="text-muted-foreground italic">None</span>;
  }

  return (
    <ul className="space-y-1">
      {Object.entries(stateObj).map(([k, v]) => (
        <li key={k} className="flex gap-2">
          <span className="font-medium text-slate-500 min-w-[100px] shrink-0">{formatFieldName(k)}:</span>
          <span className="font-mono text-slate-700">{v === null ? <em className="text-slate-400">Empty</em> : String(v)}</span>
        </li>
      ))}
    </ul>
  );
}
interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ComplianceHistoryDialog({ open, onOpenChange }: Props) {
  const [events, setEvents] = useState<ComplianceAuditEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setLoading(true);
      setError(null);
      api.team.getComplianceHistory()
        .then((res) => setEvents(res.events))
        .catch((e) => setError((e as Error).message || "Failed to load history."))
        .finally(() => setLoading(false));
    } else {
      setEvents([]);
    }
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] flex flex-col rounded-2xl p-0 overflow-hidden">
        <div className="p-6 pb-4 border-b border-border/50 bg-slate-50/50">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg">
              <ShieldAlert className="w-5 h-5 text-primary" />
              Compliance & Audit History
            </DialogTitle>
          </DialogHeader>
        </div>

        <div className="flex-1 overflow-y-auto p-6 bg-slate-50/20">
          {loading ? (
            <div className="flex items-center justify-center py-12 text-muted-foreground">
              <Loader2 className="w-6 h-6 animate-spin" />
            </div>
          ) : error ? (
            <div className="text-center py-10 bg-destructive/5 text-destructive rounded-xl border border-destructive/20 text-sm font-medium">
              {error}
            </div>
          ) : events.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground border border-dashed rounded-xl bg-white">
              No compliance changes recorded yet.
            </div>
          ) : (
            <div className="space-y-4">
              {events.map((event) => (
                <div key={event.id} className="bg-white rounded-xl border border-border p-4 text-sm shadow-sm">
                  <div className="flex items-start justify-between gap-4 mb-2">
                    <div>
                      <p className="font-semibold text-foreground">
                        {event.actorName} <span className="text-muted-foreground font-normal mx-1">updated</span> {event.targetName}
                      </p>
                      <p className="text-xs text-muted-foreground capitalize mt-0.5">
                        Action: <span className="font-medium text-slate-700">{event.eventType.replace(/_/g, " ")}</span>
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-xs text-muted-foreground">
                        {format(new Date(event.createdAt), "MMM d, yyyy h:mm a")}
                      </p>
                    </div>
                  </div>

                  {(event.beforeState || event.afterState) && (
                    <div className="mt-3 grid grid-cols-2 gap-3 bg-slate-50 rounded-lg border p-3 text-xs">
                      <div>
                        <p className="font-medium text-slate-500 mb-1.5 uppercase tracking-wide text-[10px]">Previous State</p>
                        <StateDisplay stateObj={event.beforeState} />
                      </div>
                      <div>
                        <p className="font-medium text-slate-500 mb-1.5 uppercase tracking-wide text-[10px]">New State</p>
                        <StateDisplay stateObj={event.afterState} />
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
