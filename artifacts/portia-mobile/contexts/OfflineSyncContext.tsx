/**
 * OfflineSyncContext
 *
 * Manages the offline note and trial queues and syncs pending items
 * automatically when:
 *  - The app returns to the foreground (AppState change)
 *  - A periodic 30-second timer fires while the app is active
 *
 * Crash-safety:
 *  On mount, `recoverSyncingNotes()` and `recoverSyncingTrials()` reset any
 *  items that were marked "syncing" when the app was last killed.  Each item
 *  is marked "syncing" in AsyncStorage before the network call begins so a
 *  kill never leaves data in a silently-lost limbo.  The server uses the
 *  idempotency key to discard duplicate submissions on retry.
 *
 * Usage:
 *   const { pendingCount, pendingTrialCount, isSyncing, syncNow, refreshPendingCount } = useOfflineSync();
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { AppState, AppStateStatus } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import {
  getPendingNotes,
  recoverSyncingNotes,
  removePendingNote,
  resetNoteFailCount,
  STUCK_THRESHOLD,
  type PendingNote,
} from '@/lib/offlineQueue';
import {
  getPendingTrials,
  markTrialAsSyncing,
  recoverSyncingTrials,
  removePendingTrial,
  type PendingTrial,
} from '@/lib/offlineTrialQueue';
import { api } from '@/lib/api';
import { syncPendingNotes } from '@/lib/syncPendingNotes';

interface OfflineSyncContextType {
  /** Number of notes sitting in the local queue waiting to be synced */
  pendingCount: number;
  /** All notes currently sitting in the local queue */
  pendingNotes: PendingNote[];
  /**
   * Notes that have failed to sync at least STUCK_THRESHOLD times due to
   * server errors (not connectivity issues).  These are surfaced as warnings
   * in the UI.
   */
  stuckNotes: PendingNote[];
  /** Number of trials sitting in the local queue waiting to be synced */
  pendingTrialCount: number;
  /** All trials currently sitting in the local queue */
  pendingTrials: PendingTrial[];
  /** True while a sync attempt is in progress */
  isSyncing: boolean;
  /** Trigger an immediate sync attempt */
  syncNow: () => Promise<void>;
  /** Re-read the queue lengths from storage (call after queuing an item) */
  refreshPendingCount: () => Promise<void>;
  /**
   * Reset the failure counter for a specific note and immediately retry it.
   * Call this when the therapist taps "Retry" on a stuck-note warning.
   */
  retryNote: (id: string) => Promise<void>;
  /** Remove a pending note from the queue by its local ID */
  deletePendingNote: (id: string) => Promise<void>;
}

const OfflineSyncContext = createContext<OfflineSyncContextType>({
  pendingCount: 0,
  pendingNotes: [],
  stuckNotes: [],
  pendingTrialCount: 0,
  pendingTrials: [],
  isSyncing: false,
  syncNow: async () => {},
  refreshPendingCount: async () => {},
  retryNote: async () => {},
  deletePendingNote: async () => {},
});

export function OfflineSyncProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [pendingNotes, setPendingNotes] = useState<PendingNote[]>([]);
  const [pendingTrials, setPendingTrials] = useState<PendingTrial[]>([]);
  const [isSyncing, setIsSyncing] = useState(false);
  // In-memory guard to prevent concurrent sync attempts within a single session
  const syncingRef = useRef(false);

  const refreshPendingCount = useCallback(async () => {
    const [notes, trials] = await Promise.all([
      getPendingNotes(),
      getPendingTrials(),
    ]);
    setPendingNotes(notes);
    setPendingTrials(trials);
  }, []);

  const syncNow = useCallback(async () => {
    if (syncingRef.current) return;

    const [pendingNotesList, pendingTrialsList] = await Promise.all([
      getPendingNotes(),
      getPendingTrials(),
    ]);

    if (pendingNotesList.length === 0 && pendingTrialsList.length === 0) return;

    syncingRef.current = true;
    setIsSyncing(true);

    // ── Sync notes ──────────────────────────────────────────────────────────
    await syncPendingNotes(pendingNotesList, queryClient);

    // ── Sync trials ─────────────────────────────────────────────────────────
    // Track which (learnerId, programId) pairs had trials synced so callers
    // can refresh sparklines.
    const syncedProgramIds = new Set<string>(); // "learnerId:programId"

    for (const trial of pendingTrialsList) {
      try {
        await markTrialAsSyncing(trial.id);
        await api.programs.trials.create(
          trial.learnerId,
          trial.programId,
          trial.data,
          trial.idempotencyKey,
        );
        await removePendingTrial(trial.id);
        syncedProgramIds.add(`${trial.learnerId}:${trial.programId}`);
      } catch {
        break;
      }
    }

    // Invalidate react-query caches for synced programs so sparklines refresh
    for (const key of syncedProgramIds) {
      const [learnerId, programId] = key.split(':').map(Number);
      queryClient.invalidateQueries({
        queryKey: ['programs', learnerId, 'trials', programId],
      });
    }

    syncingRef.current = false;
    setIsSyncing(false);
    await refreshPendingCount();
  }, [queryClient, refreshPendingCount]);

  /**
   * Reset a stuck note's failure counter and immediately retry syncing it.
   * Called when the therapist taps "Retry" on the error warning.
   */
  const retryNote = useCallback(async (id: string) => {
    await resetNoteFailCount(id);
    await refreshPendingCount();
    await syncNow();
  }, [refreshPendingCount, syncNow]);

  const deletePendingNote = useCallback(async (id: string) => {
    await removePendingNote(id);
    await refreshPendingCount();
  }, [refreshPendingCount]);

  // On mount: recover any items that were mid-sync when the app was last killed,
  // then run an initial count + sync attempt.
  useEffect(() => {
    Promise.all([recoverSyncingNotes(), recoverSyncingTrials()]).then(() => {
      refreshPendingCount();
      syncNow();
    });

    const sub = AppState.addEventListener('change', (state: AppStateStatus) => {
      if (state === 'active') {
        syncNow();
      }
    });
    return () => sub.remove();
  }, [syncNow, refreshPendingCount]);

  // Periodic retry every 30 s while the app is open
  useEffect(() => {
    const interval = setInterval(() => {
      syncNow();
    }, 30_000);
    return () => clearInterval(interval);
  }, [syncNow]);

  const stuckNotes = pendingNotes.filter(
    (n) => (n.failCount ?? 0) >= STUCK_THRESHOLD,
  );

  return (
    <OfflineSyncContext.Provider
      value={{
        pendingCount: pendingNotes.length,
        pendingNotes,
        stuckNotes,
        pendingTrialCount: pendingTrials.length,
        pendingTrials,
        isSyncing,
        syncNow,
        refreshPendingCount,
        retryNote,
        deletePendingNote,
      }}
    >
      {children}
    </OfflineSyncContext.Provider>
  );
}

export function useOfflineSync(): OfflineSyncContextType {
  return useContext(OfflineSyncContext);
}
