import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  api,
  authorizedFetch,
  resetAuthSessionInvalidation,
  SessionInvalidError,
  setAuthSessionInvalidHandler,
  setAuthTokenGetter,
} from "./api";

describe("authorizedFetch session recovery", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
    setAuthTokenGetter(null);
    setAuthSessionInvalidHandler(null);
    resetAuthSessionInvalidation();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps healthy Bearer-authenticated API requests working", async () => {
    const invalidate = vi.fn();
    setAuthTokenGetter(async () => "healthy-token");
    setAuthSessionInvalidHandler(invalidate);
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ ok: true })));

    await authorizedFetch("/api/me");

    expect(fetchMock).toHaveBeenCalledOnce();
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(new Headers(init.headers).get("authorization")).toBe(
      "Bearer healthy-token",
    );
    expect(init.credentials).toBe("include");
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("signs out once after Clerk rejects a stale token request", async () => {
    const invalidate = vi.fn().mockResolvedValue(undefined);
    const getToken = vi.fn().mockRejectedValue({
      status: 400,
      errors: [{ code: "session_not_found" }],
    });
    setAuthTokenGetter(getToken);
    setAuthSessionInvalidHandler(invalidate);

    await expect(authorizedFetch("/api/me")).rejects.toBeInstanceOf(
      SessionInvalidError,
    );
    await expect(authorizedFetch("/api/me")).rejects.toBeInstanceOf(
      SessionInvalidError,
    );

    expect(getToken).toHaveBeenCalledOnce();
    expect(invalidate).toHaveBeenCalledOnce();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("signs out once instead of retrying after the API reports an invalid session", async () => {
    const invalidate = vi.fn().mockResolvedValue(undefined);
    setAuthSessionInvalidHandler(invalidate);
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    }));

    await expect(api.auth.me()).rejects.toBeInstanceOf(SessionInvalidError);
    await expect(api.auth.me()).rejects.toBeInstanceOf(SessionInvalidError);

    expect(invalidate).toHaveBeenCalledOnce();
  });

  it("allows healthy requests again only after a new session resets the guard", async () => {
    const invalidate = vi.fn().mockRejectedValue(new Error("sign-out failed"));
    setAuthTokenGetter(vi.fn().mockRejectedValue({ status: 400 }));
    setAuthSessionInvalidHandler(invalidate);

    await expect(authorizedFetch("/api/me")).rejects.toBeInstanceOf(
      SessionInvalidError,
    );
    await expect(authorizedFetch("/api/me")).rejects.toBeInstanceOf(
      SessionInvalidError,
    );

    resetAuthSessionInvalidation();
    setAuthTokenGetter(async () => "new-session-token");
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    await expect(authorizedFetch("/api/me")).resolves.toBeInstanceOf(Response);
    expect(invalidate).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});