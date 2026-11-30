import { beforeEach, describe, expect, it, vi } from "vitest";

let selectQueue: unknown[][] = [];
let updateCalls = 0;
let claimedRows: { id: number }[] = [];

vi.mock("@workspace/db", () => {
  const table = new Proxy({}, { get: (_target, property) => property });
  const select = () => {
    const rows = selectQueue.shift() ?? [];
    const chain: any = { from: () => chain, innerJoin: () => chain, where: () => Promise.resolve(rows) };
    return chain;
  };
  const update = () => ({
    set: () => ({
      where: () => ({
        returning: () => {
          updateCalls += 1;
          return Promise.resolve(claimedRows);
        },
      }),
    }),
  });
  return {
    db: { select, update },
    clientsTable: table,
    guardianAccessTable: table,
    organizationsTable: table,
  };
});

const { resolveGuardianLearners } = await import("./guardianAccess");

const user = { id: "parent-1", email: "Parent@Example.com" };
const row = (accessId: number, learnerId: number) => ({
  accessId, learnerId, learnerName: `Learner ${learnerId}`, organizationId: 1, organizationName: "Aspire", relationship: "Mother",
});
const verified = async () => ({ email: "parent@example.com", emailVerified: true });

beforeEach(() => {
  selectQueue = [];
  updateCalls = 0;
  claimedRows = [];
});

describe("resolveGuardianLearners", () => {
  it("returns grants already bound to the user without contacting Clerk", async () => {
    selectQueue = [[row(1, 10)], []];
    const lookup = vi.fn(verified);
    expect(await resolveGuardianLearners(user, lookup)).toEqual([row(1, 10)]);
    expect(lookup).not.toHaveBeenCalled();
    expect(updateCalls).toBe(0);
  });

  it("claims unbound grants for a verified, matching email", async () => {
    selectQueue = [[], [row(2, 11), row(3, 12)]];
    claimedRows = [{ id: 2 }, { id: 3 }];
    expect(await resolveGuardianLearners(user, verified)).toEqual([row(2, 11), row(3, 12)]);
    expect(updateCalls).toBe(1);
  });

  it("returns only the grants this request actually claimed", async () => {
    selectQueue = [[], [row(2, 11), row(3, 12)]];
    claimedRows = [{ id: 3 }]; // id 2 was claimed by someone else first
    expect(await resolveGuardianLearners(user, verified)).toEqual([row(3, 12)]);
  });

  it.each([
    ["an unverified email", async () => ({ email: "parent@example.com", emailVerified: false })],
    ["a different Clerk email", async () => ({ email: "someone@else.com", emailVerified: true })],
    ["a missing Clerk identity", async () => null],
    ["a failed Clerk lookup", async () => { throw new Error("Clerk down"); }],
  ])("does not claim on %s", async (_label, lookup) => {
    selectQueue = [[row(1, 10)], [row(2, 11)]];
    expect(await resolveGuardianLearners(user, lookup)).toEqual([row(1, 10)]);
    expect(updateCalls).toBe(0);
  });

  it("skips the email lookup for a user with no email", async () => {
    selectQueue = [[], [row(2, 11)]];
    expect(await resolveGuardianLearners({ id: "x", email: null }, verified)).toEqual([]);
    expect(selectQueue).toHaveLength(1);
  });
});
