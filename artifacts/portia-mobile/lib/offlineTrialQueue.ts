/**
 * Offline queue for program trials.
 * Trials that fail to save due to network errors are persisted here
 * and retried when connectivity is restored.
 *
 * Crash-safety design mirrors offlineQueue.ts for notes:
 *  - Each trial carries a `syncing` flag persisted BEFORE the network call.
 *    If the app is killed mid-sync the flag survives; on next launch
 *    `recoverSyncingTrials()` resets it so the trial is retried rather than lost.
 *  - Each trial also carries an `idempotencyKey` so the server can de-duplicate
 *    a trial that was already saved before the kill.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { CreateTrialInput } from './api';

const QUEUE_KEY = 'portia_offline_trials_queue';

export interface PendingTrial {
  /** Local-only ID (never sent to server) */
  id: string;
  learnerId: number;
  programId: number;
  data: CreateTrialInput;
  queuedAt: string;
  /**
   * Sent to the server so duplicate POSTs (caused by an app kill mid-sync
   * followed by a retry) are recognised and de-duplicated rather than saved
   * twice.  Equals `id` so it costs nothing extra to generate.
   */
  idempotencyKey: string;
  /**
   * Persisted flag that is set to `true` just before the network call and
   * cleared after the trial is successfully removed.  If the app is killed
   * while this is `true`, `recoverSyncingTrials()` resets it on next launch
   * so the trial is retried.
   */
  syncing?: boolean;
}

export async function getPendingTrials(): Promise<PendingTrial[]> {
  try {
    const raw = await AsyncStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as PendingTrial[];
  } catch {
    return [];
  }
}

async function savePendingTrials(trials: PendingTrial[]): Promise<void> {
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(trials));
}

export async function queueTrial(
  learnerId: number,
  programId: number,
  data: CreateTrialInput,
): Promise<PendingTrial> {
  const pending = await getPendingTrials();
  const localId = `local_trial_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const trial: PendingTrial = {
    id: localId,
    learnerId,
    programId,
    data,
    queuedAt: new Date().toISOString(),
    idempotencyKey: localId,
  };
  await savePendingTrials([...pending, trial]);
  return trial;
}

/**
 * Persist the `syncing: true` flag for a trial BEFORE starting the network
 * call.  If the app is killed after this point but before `removePendingTrial`
 * completes, the trial will still be present on next launch with
 * `syncing: true`, and `recoverSyncingTrials()` will reset it for a retry.
 */
export async function markTrialAsSyncing(id: string): Promise<void> {
  const pending = await getPendingTrials();
  const updated = pending.map((t) =>
    t.id === id ? { ...t, syncing: true } : t,
  );
  await savePendingTrials(updated);
}

/**
 * On app launch, reset every trial whose `syncing` flag is still `true`.
 * These are trials that were mid-flight when the app was killed; they need
 * to be retried (the server idempotency key will prevent double-saves).
 */
export async function recoverSyncingTrials(): Promise<number> {
  const pending = await getPendingTrials();
  const stale = pending.filter((t) => t.syncing);
  if (stale.length === 0) return 0;
  const recovered = pending.map((t) =>
    t.syncing ? { ...t, syncing: false } : t,
  );
  await savePendingTrials(recovered);
  return stale.length;
}

export async function removePendingTrial(id: string): Promise<void> {
  const pending = await getPendingTrials();
  const updated = pending.filter((t) => t.id !== id);
  await savePendingTrials(updated);
}

/**
 * Wipe the entire trials queue from AsyncStorage.
 * Called on sign-out so pending trials belonging to one user are never
 * visible to a different user who signs in on the same device.
 */
export async function clearOfflineTrialQueue(): Promise<void> {
  await AsyncStorage.removeItem(QUEUE_KEY);
}
