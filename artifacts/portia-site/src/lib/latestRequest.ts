export type LatestRequestCallbacks<T> = {
  onSuccess: (value: T) => void;
  onError: (error: unknown) => void;
  onSettled: () => void;
};

export function createLatestRequestRunner() {
  let latestRequestId = 0;

  return {
    async run<T>(
      request: () => Promise<T>,
      callbacks: LatestRequestCallbacks<T>,
    ): Promise<void> {
      const requestId = ++latestRequestId;
      try {
        const value = await request();
        if (requestId === latestRequestId) callbacks.onSuccess(value);
      } catch (error) {
        if (requestId === latestRequestId) callbacks.onError(error);
      } finally {
        if (requestId === latestRequestId) callbacks.onSettled();
      }
    },
    cancel(): void {
      latestRequestId += 1;
    },
  };
}