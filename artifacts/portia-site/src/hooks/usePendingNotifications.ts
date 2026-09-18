import { useEffect, useRef, useState, useCallback } from "react";
import { api, type Invitation } from "@/lib/api";

const STORAGE_KEY = "aspire_seen_pending_inv_ids";
const POLL_INTERVAL_MS = 30_000;

function getSeenIds(): Set<number> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set();
  }
}

function saveSeenIds(ids: Set<number>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...ids]));
  } catch {}
}

export type PendingNotification = {
  id: number;
  name: string;
  email: string;
};

export function usePendingNotifications(enabled: boolean) {
  const [pendingMembers, setPendingMembers] = useState<Invitation[]>([]);
  const [newSignups, setNewSignups] = useState<PendingNotification[]>([]);
  const seenRef = useRef<Set<number>>(getSeenIds());

  const fetchPending = useCallback(async () => {
    try {
      const { invitations } = await api.invitations.staff.list();
      const pending = invitations.filter((i) => i.status === "pending");
      setPendingMembers(pending);

      const unseen: PendingNotification[] = [];
      for (const inv of pending) {
        if (!seenRef.current.has(inv.id)) {
          unseen.push({
            id: inv.id,
            name: inv.email,
            email: inv.email,
          });
        }
      }

      if (unseen.length > 0) {
        setNewSignups((prev) => {
          const existingIds = new Set(prev.map((n) => n.id));
          return [...prev, ...unseen.filter((n) => !existingIds.has(n.id))];
        });
      }
    } catch {
      // silently ignore — don't break layout if network is flaky
    }
  }, []);

  // Mark all currently-pending members as seen (called when user opens the popover)
  const markAllSeen = useCallback((members: Invitation[]) => {
    for (const m of members) {
      seenRef.current.add(m.id);
    }
    saveSeenIds(seenRef.current);
    setNewSignups([]);
  }, []);

  // Also mark an invitation as seen when accepted/revoked externally
  const markSeen = useCallback((id: number) => {
    seenRef.current.add(id);
    saveSeenIds(seenRef.current);
    setPendingMembers((prev) => prev.filter((m) => m.id !== id));
    setNewSignups((prev) => prev.filter((n) => n.id !== id));
  }, []);

  useEffect(() => {
    if (!enabled) return;
    fetchPending();
    const timer = setInterval(fetchPending, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [enabled, fetchPending]);

  return { pendingMembers, newSignups, markAllSeen, markSeen };
}
