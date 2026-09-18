/**
 * Tests for offline queue crash-recovery logic.
 *
 * Covers:
 *  - recoverSyncingNotes() resets the persisted `syncing` flag so interrupted
 *    notes are retried on next launch rather than silently lost.
 *  - Edge cases: empty queue, no syncing notes, all notes syncing, mixed queue.
 *  - markNoteAsSyncing() correctly flags only the target note.
 *  - Notes that were created online (no idempotencyKey) are handled gracefully.
 */

import { vi, describe, it, expect, beforeEach } from 'vitest';

// ---------------------------------------------------------------------------
// In-memory AsyncStorage mock (keyed string store)
// ---------------------------------------------------------------------------
const store = new Map<string, string>();

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => store.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: async (key: string) => {
      store.delete(key);
    },
  },
}));

// Only types are imported from api-client-react; the runtime mock is empty.
vi.mock('@workspace/api-client-react', () => ({}));

// ---------------------------------------------------------------------------
// Import SUT *after* mocks are registered
// ---------------------------------------------------------------------------
import {
  getPendingNotes,
  queueNote,
  markNoteAsSyncing,
  recoverSyncingNotes,
  removePendingNote,
  isNetworkError,
} from '../lib/offlineQueue';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const noteData = { sessionDate: '2024-01-01', content: 'Test note' };

beforeEach(() => store.clear());

// ---------------------------------------------------------------------------
// recoverSyncingNotes
// ---------------------------------------------------------------------------
describe('recoverSyncingNotes', () => {
  it('returns 0 and does nothing when the queue is empty', async () => {
    const count = await recoverSyncingNotes();

    expect(count).toBe(0);
    expect(await getPendingNotes()).toHaveLength(0);
  });

  it('returns 0 when no notes have the syncing flag set', async () => {
    await queueNote(1, noteData);
    await queueNote(1, { sessionDate: '2024-01-02', content: 'Another' });

    const count = await recoverSyncingNotes();

    expect(count).toBe(0);
    // All notes should still be in the queue, untouched.
    const notes = await getPendingNotes();
    expect(notes).toHaveLength(2);
    expect(notes.every((n) => !n.syncing)).toBe(true);
  });

  it('resets the syncing flag and returns the count of recovered notes', async () => {
    const note = await queueNote(1, noteData);
    await markNoteAsSyncing(note.id);

    // Confirm the flag was persisted before recovery.
    const before = await getPendingNotes();
    expect(before[0].syncing).toBe(true);

    const count = await recoverSyncingNotes();

    expect(count).toBe(1);

    const after = await getPendingNotes();
    expect(after).toHaveLength(1);
    expect(after[0].syncing).toBe(false);
    // idempotencyKey must be preserved so the server can still deduplicate.
    expect(after[0].idempotencyKey).toBe(note.idempotencyKey);
  });

  it('recovers all notes when every note is marked as syncing', async () => {
    const n1 = await queueNote(1, { sessionDate: '2024-01-01', content: 'a' });
    const n2 = await queueNote(1, { sessionDate: '2024-01-02', content: 'b' });
    const n3 = await queueNote(2, { sessionDate: '2024-01-03', content: 'c' });

    await markNoteAsSyncing(n1.id);
    await markNoteAsSyncing(n2.id);
    await markNoteAsSyncing(n3.id);

    const count = await recoverSyncingNotes();

    expect(count).toBe(3);
    const notes = await getPendingNotes();
    expect(notes.every((n) => n.syncing === false)).toBe(true);
  });

  it('only resets syncing notes and leaves non-syncing notes untouched', async () => {
    const syncing = await queueNote(1, { sessionDate: '2024-01-01', content: 'mid-sync' });
    const waiting = await queueNote(1, { sessionDate: '2024-01-02', content: 'not started' });

    await markNoteAsSyncing(syncing.id);

    const count = await recoverSyncingNotes();

    expect(count).toBe(1);

    const notes = await getPendingNotes();
    const recoveredNote = notes.find((n) => n.id === syncing.id)!;
    const waitingNote  = notes.find((n) => n.id === waiting.id)!;

    expect(recoveredNote.syncing).toBe(false);
    expect(waitingNote.syncing).toBeFalsy(); // was undefined, stays undefined
  });

  it('is idempotent — calling it twice does not change the result', async () => {
    const note = await queueNote(1, noteData);
    await markNoteAsSyncing(note.id);

    const first  = await recoverSyncingNotes();
    const second = await recoverSyncingNotes();

    expect(first).toBe(1);
    expect(second).toBe(0); // nothing left to recover on second pass
    expect((await getPendingNotes())[0].syncing).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// markNoteAsSyncing
// ---------------------------------------------------------------------------
describe('markNoteAsSyncing', () => {
  it('sets syncing=true only on the targeted note', async () => {
    const n1 = await queueNote(1, { sessionDate: '2024-01-01', content: 'a' });
    const n2 = await queueNote(1, { sessionDate: '2024-01-02', content: 'b' });

    await markNoteAsSyncing(n1.id);

    const notes = await getPendingNotes();
    expect(notes.find((n) => n.id === n1.id)!.syncing).toBe(true);
    expect(notes.find((n) => n.id === n2.id)!.syncing).toBeFalsy();
  });

  it('is safe to call on a non-existent id (no error, no change)', async () => {
    const note = await queueNote(1, noteData);

    await expect(markNoteAsSyncing('nonexistent-id')).resolves.not.toThrow();

    const notes = await getPendingNotes();
    expect(notes.find((n) => n.id === note.id)!.syncing).toBeFalsy();
  });
});

// ---------------------------------------------------------------------------
// Edge case: note queued without an idempotencyKey (legacy / online-created)
// ---------------------------------------------------------------------------
describe('notes without an idempotencyKey', () => {
  it('recoverSyncingNotes handles a note with no idempotencyKey without error', async () => {
    // Manually insert a note that simulates an old/online-created note
    // that lacks an idempotencyKey so we cover the edge case explicitly.
    const raw = await getPendingNotes();
    const legacyNote = {
      id: 'legacy-1',
      learnerId: 1,
      data: noteData,
      queuedAt: new Date().toISOString(),
      idempotencyKey: '', // empty — no dedup key
      syncing: true,
    };
    // Write directly to storage to bypass queueNote's key-generation
    const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
    await AsyncStorage.setItem(
      'portia_offline_notes_queue',
      JSON.stringify([...raw, legacyNote]),
    );

    const count = await recoverSyncingNotes();

    expect(count).toBe(1);
    const notes = await getPendingNotes();
    const recovered = notes.find((n) => n.id === 'legacy-1')!;
    expect(recovered.syncing).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// removePendingNote
// ---------------------------------------------------------------------------
describe('removePendingNote', () => {
  it('removes the targeted note and leaves others in the queue', async () => {
    const n1 = await queueNote(1, { sessionDate: '2024-01-01', content: 'a' });
    const n2 = await queueNote(1, { sessionDate: '2024-01-02', content: 'b' });

    await removePendingNote(n1.id);

    const notes = await getPendingNotes();
    expect(notes).toHaveLength(1);
    expect(notes[0].id).toBe(n2.id);
  });
});

// ---------------------------------------------------------------------------
// isNetworkError
// ---------------------------------------------------------------------------
describe('isNetworkError', () => {
  // ---- recognised string patterns ----------------------------------------

  it('returns true for "network request failed" (React Native fetch error)', () => {
    expect(isNetworkError(new Error('Network request failed'))).toBe(true);
  });

  it('returns true for "failed to fetch" (browser/web fetch error)', () => {
    expect(isNetworkError(new Error('Failed to fetch'))).toBe(true);
  });

  it('returns true for "networkerror" (single-word variant)', () => {
    expect(isNetworkError(new Error('NetworkError when attempting to fetch resource'))).toBe(true);
  });

  it('returns true for "network error" (two-word variant)', () => {
    expect(isNetworkError(new Error('A network error occurred.'))).toBe(true);
  });

  it('returns true for messages containing "connection"', () => {
    expect(isNetworkError(new Error('Connection refused'))).toBe(true);
    expect(isNetworkError(new Error('The connection was lost'))).toBe(true);
  });

  // ---- TypeError (most common iOS/Android shape) --------------------------

  it('returns true for a TypeError regardless of message', () => {
    expect(isNetworkError(new TypeError('Load failed'))).toBe(true);
    expect(isNetworkError(new TypeError('Some other type error'))).toBe(true);
  });

  // ---- server errors that must NOT be treated as network errors -----------

  it('returns false for a plain server Error (e.g. "500 Internal Server Error")', () => {
    expect(isNetworkError(new Error('500 Internal Server Error'))).toBe(false);
  });

  it('returns false for a generic application Error', () => {
    expect(isNetworkError(new Error('Something went wrong'))).toBe(false);
  });

  // ---- non-Error values ---------------------------------------------------

  it('returns false for a plain string', () => {
    expect(isNetworkError('network request failed')).toBe(false);
  });

  it('returns false for null', () => {
    expect(isNetworkError(null)).toBe(false);
  });

  it('returns false for undefined', () => {
    expect(isNetworkError(undefined)).toBe(false);
  });

  it('returns false for a plain object', () => {
    expect(isNetworkError({ message: 'network request failed' })).toBe(false);
  });
});
