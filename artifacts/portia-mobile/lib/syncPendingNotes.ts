/**
 * syncPendingNotes
 *
 * Extracted from OfflineSyncContext so it can be imported and tested
 * independently.  OfflineSyncContext.syncNow() delegates to this function
 * for the note portion of its batch.
 *
 * Behaviour:
 *  - Each note is marked `syncing: true` in AsyncStorage BEFORE its network
 *    call.  A force-close after this point still leaves the note in the queue
 *    so recoverSyncingNotes() can reset it on the next launch.
 *  - On a network/connectivity error the loop exits immediately; remaining
 *    notes stay in the queue untouched for the next automatic retry.
 *  - On a persistent server error the note's failCount is incremented and the
 *    loop continues to the next note.
 *  - queryClient.invalidateQueries is called once per unique learnerId whose
 *    notes were successfully synced (and removed from the queue).
 *
 * Returns the set of learner IDs whose caches were invalidated.
 */

import {
  incrementNoteFailCount,
  isNetworkError,
  markNoteAsSyncing,
  removePendingNote,
  type PendingNote,
} from './offlineQueue';
import {
  createLearnerNote,
  getListLearnerNotesQueryKey,
} from '@workspace/api-client-react';

export interface MinimalQueryClient {
  invalidateQueries(options: { queryKey: readonly unknown[] }): void;
}

export async function syncPendingNotes(
  notes: PendingNote[],
  queryClient: MinimalQueryClient,
): Promise<Set<number>> {
  const syncedLearnerIds = new Set<number>();

  for (const note of notes) {
    try {
      // Persist the syncing flag BEFORE the network call.
      // If the app is killed after this line but before removePendingNote
      // completes, the note survives in the queue; recoverSyncingNotes()
      // resets it on next launch.
      await markNoteAsSyncing(note.id);

      await createLearnerNote(note.learnerId, {
        ...note.data,
        idempotencyKey: note.idempotencyKey,
      });
      await removePendingNote(note.id);
      syncedLearnerIds.add(note.learnerId);
    } catch (err) {
      if (isNetworkError(err)) {
        // Transient connectivity problem — stop and wait for the next retry.
        break;
      }
      // Persistent server error — record the failure and continue with the
      // remaining notes so one bad note does not block the others.
      await incrementNoteFailCount(note.id);
    }
  }

  for (const learnerId of syncedLearnerIds) {
    queryClient.invalidateQueries({
      queryKey: getListLearnerNotesQueryKey(learnerId),
    });
  }

  return syncedLearnerIds;
}
