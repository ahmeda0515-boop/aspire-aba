/**
 * Tests for syncPendingNotes — the note-sync loop extracted from
 * OfflineSyncContext.syncNow().
 *
 * Covers:
 *  1. markNoteAsSyncing is called for each note BEFORE its network request.
 *  2. The loop stops at the first network failure, leaving subsequent notes
 *     untouched in the queue.
 *  3. queryClient.invalidateQueries is called only for learners whose notes
 *     were successfully synced.
 *
 * These tests import the real production function (lib/syncPendingNotes.ts),
 * so any regression in the ordering, early-exit, or invalidation logic will
 * cause a test failure.
 */

import { vi, describe, it, expect, beforeEach } from 'vitest';

// ---------------------------------------------------------------------------
// In-memory AsyncStorage mock
// ---------------------------------------------------------------------------
const store = new Map<string, string>();

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem:    async (key: string)            => store.get(key) ?? null,
    setItem:    async (key: string, v: string) => { store.set(key, v); },
    removeItem: async (key: string)            => { store.delete(key); },
  },
}));

// ---------------------------------------------------------------------------
// api-client-react mock — controllable createLearnerNote spy.
// vi.hoisted ensures the variable is available inside vi.mock's factory.
// ---------------------------------------------------------------------------
const { mockCreateLearnerNote, mockGetListLearnerNotesQueryKey } = vi.hoisted(() => ({
  mockCreateLearnerNote:           vi.fn(),
  mockGetListLearnerNotesQueryKey: vi.fn((id: number) => ['learnerNotes', id] as unknown[]),
}));

vi.mock('@workspace/api-client-react', () => ({
  createLearnerNote:           mockCreateLearnerNote,
  getListLearnerNotesQueryKey: mockGetListLearnerNotesQueryKey,
}));

// ---------------------------------------------------------------------------
// Import SUT and helpers AFTER mocks are registered
// ---------------------------------------------------------------------------
import { syncPendingNotes } from '../lib/syncPendingNotes';
import { getPendingNotes, queueNote } from '../lib/offlineQueue';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Minimal queryClient stub that records invalidateQueries calls. */
function makeQueryClient() {
  return { invalidateQueries: vi.fn() as (opts: { queryKey: unknown[] }) => void };
}

beforeEach(() => {
  store.clear();
  mockCreateLearnerNote.mockReset();
  mockGetListLearnerNotesQueryKey.mockReset();
  mockGetListLearnerNotesQueryKey.mockImplementation(
    (id: number) => ['learnerNotes', id] as unknown[],
  );
});

// ---------------------------------------------------------------------------
// 1. markNoteAsSyncing is called BEFORE the network request
// ---------------------------------------------------------------------------
describe('markNoteAsSyncing is called before the network request', () => {
  it('persists syncing=true in AsyncStorage before createLearnerNote is called', async () => {
    const note = await queueNote(1, { sessionDate: '2024-03-01', content: 'pre-sync check' });

    let syncingFlagAtCallTime: boolean | undefined;
    mockCreateLearnerNote.mockImplementationOnce(async () => {
      // Inspect AsyncStorage at the exact moment the network call executes.
      const queue = await getPendingNotes();
      const target = queue.find((n) => n.id === note.id);
      syncingFlagAtCallTime = target?.syncing;
      return { note: { id: 1 } };
    });

    const notes = await getPendingNotes();
    await syncPendingNotes(notes, makeQueryClient());

    // The flag must already be true when the network call is in flight.
    expect(syncingFlagAtCallTime).toBe(true);
  });

  it('persists syncing=true for EACH note before its own network request', async () => {
    const n1 = await queueNote(1, { sessionDate: '2024-03-01', content: 'first' });
    const n2 = await queueNote(2, { sessionDate: '2024-03-02', content: 'second' });

    const flagsAtCallTime: Record<string, boolean | undefined> = {};

    mockCreateLearnerNote.mockImplementation(async (learnerId: number) => {
      const queue = await getPendingNotes();
      const noteForLearner = queue.find((n) => n.learnerId === learnerId);
      if (noteForLearner) {
        flagsAtCallTime[noteForLearner.id] = noteForLearner.syncing;
      }
      return { note: { id: learnerId * 100 } };
    });

    const notes = await getPendingNotes();
    await syncPendingNotes(notes, makeQueryClient());

    expect(flagsAtCallTime[n1.id]).toBe(true);
    expect(flagsAtCallTime[n2.id]).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 2. Loop stops at the first network failure; remaining notes are untouched
// ---------------------------------------------------------------------------
describe('loop stops at the first network failure', () => {
  it('leaves subsequent notes in the queue when the first fails with a network error', async () => {
    const n1 = await queueNote(1, { sessionDate: '2024-03-01', content: 'first' });
    const n2 = await queueNote(1, { sessionDate: '2024-03-02', content: 'second' });
    const n3 = await queueNote(2, { sessionDate: '2024-03-03', content: 'third' });

    // Only the first call throws a network error; the loop must stop there.
    mockCreateLearnerNote.mockRejectedValueOnce(new Error('network request failed'));

    const notes = await getPendingNotes();
    await syncPendingNotes(notes, makeQueryClient());

    // Only one network attempt should have been made.
    expect(mockCreateLearnerNote).toHaveBeenCalledTimes(1);

    // All three notes must still be in the queue.
    const remaining = await getPendingNotes();
    const ids = remaining.map((n) => n.id);
    expect(ids).toContain(n1.id);
    expect(ids).toContain(n2.id);
    expect(ids).toContain(n3.id);

    // n2 and n3 must be completely untouched (syncing flag never set).
    const n2State = remaining.find((n) => n.id === n2.id)!;
    const n3State = remaining.find((n) => n.id === n3.id)!;
    expect(n2State.syncing).toBeFalsy();
    expect(n3State.syncing).toBeFalsy();
  });

  it('continues past a server error and syncs subsequent notes', async () => {
    const n1 = await queueNote(1, { sessionDate: '2024-03-01', content: 'bad note' });
    const n2 = await queueNote(2, { sessionDate: '2024-03-02', content: 'good note' });

    // Server error (not a network error) for the first; success for the second.
    mockCreateLearnerNote
      .mockRejectedValueOnce(new Error('Internal Server Error'))
      .mockResolvedValueOnce({ note: { id: 200 } });

    const notes = await getPendingNotes();
    await syncPendingNotes(notes, makeQueryClient());

    // Both calls must have been attempted.
    expect(mockCreateLearnerNote).toHaveBeenCalledTimes(2);

    // n1 must still be in the queue (server error — not removed).
    // n2 must have been removed (succeeded).
    const remaining = await getPendingNotes();
    expect(remaining.some((n) => n.id === n1.id)).toBe(true);
    expect(remaining.some((n) => n.id === n2.id)).toBe(false);
  });

  it('does not attempt notes after one that raised a TypeError (network failure)', async () => {
    await queueNote(1, { sessionDate: '2024-03-01', content: 'a' });
    await queueNote(1, { sessionDate: '2024-03-02', content: 'b' });
    await queueNote(1, { sessionDate: '2024-03-03', content: 'c' });

    mockCreateLearnerNote.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    const notes = await getPendingNotes();
    await syncPendingNotes(notes, makeQueryClient());

    // Stopped after the first note.
    expect(mockCreateLearnerNote).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// 3. invalidateQueries is called only for successfully-synced learners
// ---------------------------------------------------------------------------
describe('queryClient.invalidateQueries is called only for synced learners', () => {
  it('is not called at all when every note fails to sync', async () => {
    await queueNote(1, { sessionDate: '2024-03-01', content: 'will fail' });

    mockCreateLearnerNote.mockRejectedValueOnce(new Error('network request failed'));

    const qc = makeQueryClient();
    const notes = await getPendingNotes();
    await syncPendingNotes(notes, qc);

    expect(qc.invalidateQueries).not.toHaveBeenCalled();
  });

  it('is called once per unique learner who had at least one note synced', async () => {
    // Two notes for learner 1, one for learner 2 — all succeed.
    await queueNote(1, { sessionDate: '2024-03-01', content: 'l1-a' });
    await queueNote(1, { sessionDate: '2024-03-02', content: 'l1-b' });
    await queueNote(2, { sessionDate: '2024-03-03', content: 'l2'   });

    mockCreateLearnerNote.mockResolvedValue({ note: { id: 1 } });

    const qc = makeQueryClient();
    const notes = await getPendingNotes();
    await syncPendingNotes(notes, qc);

    // Deduplicated by learnerId — exactly two invalidations.
    expect(qc.invalidateQueries).toHaveBeenCalledTimes(2);
    expect(qc.invalidateQueries).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: mockGetListLearnerNotesQueryKey(1) }),
    );
    expect(qc.invalidateQueries).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: mockGetListLearnerNotesQueryKey(2) }),
    );
  });

  it('only invalidates learners whose notes succeeded when the batch is mixed', async () => {
    // Learner 10 succeeds; learner 20 hits a network error — loop stops.
    const n1 = await queueNote(10, { sessionDate: '2024-03-01', content: 'ok'  });
    await queueNote(20, { sessionDate: '2024-03-02', content: 'bad' });

    mockCreateLearnerNote
      .mockResolvedValueOnce({ note: { id: 10 } })
      .mockRejectedValueOnce(new Error('network request failed'));

    const qc = makeQueryClient();
    const notes = await getPendingNotes();
    await syncPendingNotes(notes, qc);

    // Only learner 10 invalidated.
    expect(qc.invalidateQueries).toHaveBeenCalledTimes(1);
    expect(qc.invalidateQueries).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: mockGetListLearnerNotesQueryKey(10) }),
    );

    // n1 removed; learner-20 note still in queue.
    const remaining = await getPendingNotes();
    expect(remaining.some((n) => n.id === n1.id)).toBe(false);
    expect(remaining.some((n) => n.learnerId === 20)).toBe(true);
  });

  it('does not invalidate a learner whose note hit a server error', async () => {
    await queueNote(5, { sessionDate: '2024-03-01', content: 'server error note' });

    mockCreateLearnerNote.mockRejectedValueOnce(new Error('500 Internal Server Error'));

    const qc = makeQueryClient();
    const notes = await getPendingNotes();
    await syncPendingNotes(notes, qc);

    expect(qc.invalidateQueries).not.toHaveBeenCalled();
  });
});
