/**
 * Offline queue for session notes.
 * Notes that fail to save due to network errors are persisted here
 * and retried when connectivity is restored.
 *
 * Crash-safety design:
 *  - Each note carries a `syncing` flag that is persisted to AsyncStorage
 *    BEFORE the network call begins.  If the app is killed mid-sync the flag
 *    survives; on next launch `recoverSyncingNotes()` resets it so the note
 *    is retried rather than silently lost.
 *  - Each note also carries an `idempotencyKey` (the same value as its local
 *    `id`).  The server uses this to de-duplicate a note that was already
 *    saved before the kill, so no double-saves occur.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { CreateLearnerNoteBody } from '@workspace/api-client-react';

const QUEUE_KEY = 'portia_offline_notes_queue';

/**
 * After this many consecutive server-side failures the note is considered
 * "stuck" and a visible warning is shown to the therapist.
 */
export const STUCK_THRESHOLD = 3;

export interface PendingNote {
  /** Local-only ID (never sent to server) */
  id: string;
  learnerId: number;
  data: CreateLearnerNoteBody;
  queuedAt: string;
  /**
   * Sent to the server so duplicate POSTs (caused by an app kill mid-sync
   * followed by a retry) are recognised and de-duplicated rather than saved
   * twice.  Equals `id` so it costs nothing extra to generate.
   */
  idempotencyKey: string;
  /**
   * Persisted flag that is set to `true` just before the network call and
   * cleared after the note is successfully removed.  If the app is killed
   * while this is `true`, `recoverSyncingNotes()` resets it on next launch
   * so the note is retried.
   */
  syncing?: boolean;
  /**
   * Number of consecutive server-side failures (not network errors) for this
   * note.  Incremented on each non-transient failure; reset to 0 when the
   * therapist manually retries.  Once this reaches STUCK_THRESHOLD the UI
   * surfaces a "sync failed" warning.
   */
  failCount?: number;
  /**
   * ISO timestamp of the most recent server-side failure, shown to the
   * therapist in the error detail.
   */
  lastFailedAt?: string;
}

export async function getPendingNotes(): Promise<PendingNote[]> {
  try {
    const raw = await AsyncStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as PendingNote[];
  } catch {
    return [];
  }
}

async function savePendingNotes(notes: PendingNote[]): Promise<void> {
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(notes));
}

export async function queueNote(
  learnerId: number,
  data: CreateLearnerNoteBody,
): Promise<PendingNote> {
  const pending = await getPendingNotes();
  const localId = `local_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const note: PendingNote = {
    id: localId,
    learnerId,
    data,
    queuedAt: new Date().toISOString(),
    idempotencyKey: localId,
  };
  await savePendingNotes([...pending, note]);
  return note;
}

/**
 * Persist the `syncing: true` flag for a note BEFORE starting the network
 * call.  If the app is killed after this point but before `removePendingNote`
 * completes, the note will still be present on next launch with
 * `syncing: true`, and `recoverSyncingNotes()` will reset it for a retry.
 */
export async function markNoteAsSyncing(id: string): Promise<void> {
  const pending = await getPendingNotes();
  const updated = pending.map((n) =>
    n.id === id ? { ...n, syncing: true } : n,
  );
  await savePendingNotes(updated);
}

/**
 * On app launch, reset every note whose `syncing` flag is still `true`.
 * These are notes that were mid-flight when the app was killed; they need
 * to be retried (the server idempotency key will prevent double-saves).
 */
export async function recoverSyncingNotes(): Promise<number> {
  const pending = await getPendingNotes();
  const stale = pending.filter((n) => n.syncing);
  if (stale.length === 0) return 0;
  const recovered = pending.map((n) =>
    n.syncing ? { ...n, syncing: false } : n,
  );
  await savePendingNotes(recovered);
  return stale.length;
}

export async function removePendingNote(id: string): Promise<void> {
  const pending = await getPendingNotes();
  const updated = pending.filter((n) => n.id !== id);
  await savePendingNotes(updated);
}

/**
 * Wipe the entire notes queue from AsyncStorage.
 * Called on sign-out so pending notes belonging to one user are never
 * visible to a different user who signs in on the same device.
 */
export async function clearOfflineNoteQueue(): Promise<void> {
  await AsyncStorage.removeItem(QUEUE_KEY);
}

/**
 * Increment the consecutive server-failure counter for a note and record the
 * current timestamp.  Call this when a sync attempt fails due to a server
 * error (i.e. NOT a network/connectivity problem).
 */
export async function incrementNoteFailCount(id: string): Promise<void> {
  const pending = await getPendingNotes();
  const updated = pending.map((n) =>
    n.id === id
      ? { ...n, failCount: (n.failCount ?? 0) + 1, lastFailedAt: new Date().toISOString() }
      : n,
  );
  await savePendingNotes(updated);
}

/**
 * Reset the failure counter for a note so the next sync attempt is treated as
 * a fresh try (called when the therapist manually triggers a retry).
 */
export async function resetNoteFailCount(id: string): Promise<void> {
  const pending = await getPendingNotes();
  const updated = pending.map((n) =>
    n.id === id ? { ...n, failCount: 0, lastFailedAt: undefined } : n,
  );
  await savePendingNotes(updated);
}

/** Returns true if the error looks like a network/connectivity problem */
export function isNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return (
    msg.includes('network request failed') ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network error') ||
    msg.includes('connection') ||
    err instanceof TypeError
  );
}
