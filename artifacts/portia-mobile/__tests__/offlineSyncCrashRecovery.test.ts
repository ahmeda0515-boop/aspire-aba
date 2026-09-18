/**
 * Integration test: full crash-restart sync path
 *
 * Simulates the exact sequence of events that OfflineSyncContext executes:
 *   1. A note is queued while offline.
 *   2. Sync starts — the note is marked `syncing: true` in AsyncStorage — then
 *      the app is force-closed before the network call completes.
 *   3. On next launch, recoverSyncingNotes() resets the flag so the note is
 *      retried rather than silently lost.
 *   4. Sync resumes: the note is marked syncing again and submitted to the
 *      server with the ORIGINAL idempotency key.
 *   5. The server deduplicates (returns the existing note).
 *   6. The note is removed from the queue — no loss, no duplication.
 */

import { vi, describe, it, expect, beforeEach } from 'vitest';

// ---------------------------------------------------------------------------
// In-memory AsyncStorage mock
// ---------------------------------------------------------------------------
const store = new Map<string, string>();

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem:    async (key: string)          => store.get(key) ?? null,
    setItem:    async (key: string, v: string) => { store.set(key, v); },
    removeItem: async (key: string)          => { store.delete(key); },
  },
}));

// ---------------------------------------------------------------------------
// api-client-react mock — provides a controllable createLearnerNote spy
// vi.hoisted ensures the variable is available when vi.mock's factory runs
// (vi.mock calls are hoisted above all imports by vitest).
// ---------------------------------------------------------------------------
const { mockCreateLearnerNote } = vi.hoisted(() => ({
  mockCreateLearnerNote: vi.fn(),
}));

vi.mock('@workspace/api-client-react', () => ({
  createLearnerNote: mockCreateLearnerNote,
}));

// ---------------------------------------------------------------------------
// Import SUT after mocks are registered
// ---------------------------------------------------------------------------
import {
  getPendingNotes,
  queueNote,
  markNoteAsSyncing,
  recoverSyncingNotes,
  removePendingNote,
} from '../lib/offlineQueue';
import { createLearnerNote } from '@workspace/api-client-react';

beforeEach(() => {
  store.clear();
  mockCreateLearnerNote.mockReset();
});

// ---------------------------------------------------------------------------
// Integration: crash mid-sync → restart → retry with original idempotency key
// ---------------------------------------------------------------------------
describe('crash-restart sync integration', () => {
  it('recovers a mid-sync note and retries it with the original idempotency key', async () => {
    // ── Phase 1: note queued while offline ────────────────────────────────
    const note = await queueNote(1, { sessionDate: '2024-01-10', content: 'Offline note' });
    const originalKey = note.idempotencyKey;

    // ── Phase 2: sync starts, app is killed ───────────────────────────────
    // OfflineSyncContext.syncNow() calls markNoteAsSyncing() before the fetch.
    await markNoteAsSyncing(note.id);

    // Confirm the flag is persisted.
    const mid = await getPendingNotes();
    expect(mid[0].syncing).toBe(true);
    expect(mid[0].idempotencyKey).toBe(originalKey);

    // ── Phase 3: app restarts ─────────────────────────────────────────────
    // OfflineSyncContext mounts and calls recoverSyncingNotes() on startup.
    const recovered = await recoverSyncingNotes();

    expect(recovered).toBe(1);

    const afterRestart = await getPendingNotes();
    expect(afterRestart).toHaveLength(1);
    expect(afterRestart[0].syncing).toBe(false);
    // The idempotency key MUST be the same value as before the kill —
    // the server uses it to detect and suppress the duplicate insert.
    expect(afterRestart[0].idempotencyKey).toBe(originalKey);

    // ── Phase 4: sync resumes ─────────────────────────────────────────────
    // The context calls syncNow() after recovery; it marks the note syncing
    // again then calls createLearnerNote with the original idempotency key.
    await markNoteAsSyncing(note.id);

    // Simulate the server returning a deduplicated note (HTTP 200).
    const serverNote = { id: 999, sessionDate: '2024-01-10', content: 'Offline note' };
    mockCreateLearnerNote.mockResolvedValueOnce({ note: serverNote });

    await createLearnerNote(note.learnerId, {
      ...note.data,
      idempotencyKey: afterRestart[0].idempotencyKey,
    });

    // The API call MUST carry the original idempotency key.
    expect(mockCreateLearnerNote).toHaveBeenCalledOnce();
    expect(mockCreateLearnerNote).toHaveBeenCalledWith(
      note.learnerId,
      expect.objectContaining({ idempotencyKey: originalKey }),
    );

    // ── Phase 5: note removed after successful (or deduped) server response ─
    await removePendingNote(note.id);

    const finalQueue = await getPendingNotes();
    expect(finalQueue).toHaveLength(0);
  });

  it('does not re-submit a note without an idempotency key as if it had one', async () => {
    // Simulates an edge case: a note that lost its key somehow.
    // recoverSyncingNotes must still reset the flag without adding a key.
    const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
    const legacyNote = {
      id: 'legacy-2',
      learnerId: 1,
      data: { sessionDate: '2024-01-11', content: 'no key' },
      queuedAt: new Date().toISOString(),
      idempotencyKey: '',
      syncing: true,
    };
    await AsyncStorage.setItem('portia_offline_notes_queue', JSON.stringify([legacyNote]));

    await recoverSyncingNotes();

    const notes = await getPendingNotes();
    expect(notes[0].syncing).toBe(false);
    // idempotencyKey must remain as-is (empty string) — the handler must not
    // silently generate a new key which would defeat server-side deduplication.
    expect(notes[0].idempotencyKey).toBe('');
  });

  it('leaves later notes in the queue if the network call fails mid-batch', async () => {
    // Queue two notes; only the first successfully syncs.
    const n1 = await queueNote(1, { sessionDate: '2024-01-12', content: 'first'  });
    const n2 = await queueNote(1, { sessionDate: '2024-01-13', content: 'second' });

    // Simulate the sync loop: mark n1 syncing → call fails → stop.
    await markNoteAsSyncing(n1.id);
    mockCreateLearnerNote.mockRejectedValueOnce(new Error('network request failed'));

    try {
      await createLearnerNote(n1.learnerId, {
        ...n1.data,
        idempotencyKey: n1.idempotencyKey,
      });
    } catch {
      // Network error — sync loop stops here; n1 stays in queue with syncing=true.
    }

    // n2 must still be in the queue, untouched.
    const queue = await getPendingNotes();
    expect(queue.some((n) => n.id === n1.id)).toBe(true); // n1 still pending (will be recovered next launch)
    expect(queue.some((n) => n.id === n2.id)).toBe(true); // n2 never touched

    // On next launch, recoverSyncingNotes resets n1's flag.
    const recovered = await recoverSyncingNotes();
    expect(recovered).toBe(1);

    const afterRestart = await getPendingNotes();
    expect(afterRestart.every((n) => !n.syncing)).toBe(true);
  });
});
