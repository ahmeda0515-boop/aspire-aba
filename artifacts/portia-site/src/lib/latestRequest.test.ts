import { describe, expect, it, vi } from "vitest";
import { createLatestRequestRunner } from "./latestRequest";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

describe("latest request runner", () => {
  it("does not display an older schedule response after a newer filter response", async () => {
    const unfiltered = deferred<string[]>();
    const filtered = deferred<string[]>();
    const displayed: string[][] = [];
    const onError = vi.fn();
    const onSettled = vi.fn();
    const runner = createLatestRequestRunner();

    const first = runner.run(
      () => unfiltered.promise,
      { onSuccess: (value) => displayed.push(value), onError, onSettled },
    );
    const second = runner.run(
      () => filtered.promise,
      { onSuccess: (value) => displayed.push(value), onError, onSettled },
    );

    filtered.resolve(["Assessment"]);
    await second;
    unfiltered.resolve(["Assessment", "Direct Therapy"]);
    await first;

    expect(displayed).toEqual([["Assessment"]]);
    expect(onError).not.toHaveBeenCalled();
    expect(onSettled).toHaveBeenCalledTimes(1);
  });
});