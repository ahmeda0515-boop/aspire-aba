import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  commitItpImport,
  previewItpImport,
  setAuthTokenGetter,
} from "@workspace/api-client-react";
import type {
  ItpImportCommit,
  ItpImportDraft,
} from "@workspace/api-client-react";

describe("generated ITP import client authentication", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
    setAuthTokenGetter(null);
  });

  afterEach(() => {
    setAuthTokenGetter(null);
    vi.unstubAllGlobals();
  });

  it("attaches the current Clerk bearer token to preview and commit requests without leaking it", async () => {
    const draft = {
      learner: {},
      programs: [],
    } as unknown as ItpImportDraft;
    const commit = {
      ...draft,
      idempotencyKey: "itp-import-auth-test",
    } as ItpImportCommit;

    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            learnerWarnings: [],
            programs: [],
            approvedCount: 0,
            rejectedCount: 0,
            deferredCount: 0,
          }),
          { headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            batchId: 1,
            learnerId: 2,
            createdLearner: false,
            programIds: [],
            approvedCount: 0,
            rejectedCount: 0,
            deferredCount: 0,
            duplicate: false,
          }),
          { headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            learnerWarnings: [],
            programs: [],
            approvedCount: 0,
            rejectedCount: 0,
            deferredCount: 0,
          }),
          { headers: { "Content-Type": "application/json" } },
        ),
      );

    const getToken = vi.fn().mockResolvedValue("clerk-itp-token");
    setAuthTokenGetter(getToken);

    await previewItpImport(draft);
    await commitItpImport(commit);

    expect(getToken).toHaveBeenCalledTimes(2);
    for (const call of fetchMock.mock.calls.slice(0, 2)) {
      const [, init] = call as [string, RequestInit];
      expect(new Headers(init.headers).get("authorization")).toBe(
        "Bearer clerk-itp-token",
      );
    }

    setAuthTokenGetter(null);
    await previewItpImport(draft);

    const [, postCleanupInit] = fetchMock.mock.calls[2] as [
      string,
      RequestInit,
    ];
    expect(new Headers(postCleanupInit.headers).has("authorization")).toBe(
      false,
    );
    expect(getToken).toHaveBeenCalledTimes(2);
  });
});