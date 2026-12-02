/**
 * In-process strict concurrency=1 FIFO serial queue designed for 2C2G VPS image processing.
 * A failing task rejects only its own caller and never stalls subsequent queued jobs.
 */
export class SerialTaskQueue {
  private tail: Promise<void> = Promise.resolve();
  private activeCount = 0;
  private maxObservedConcurrency = 0;
  private queuedCount = 0;

  enqueue<T>(task: () => Promise<T>): Promise<T> {
    this.queuedCount += 1;
    const run = async (): Promise<T> => {
      this.queuedCount -= 1;
      this.activeCount += 1;
      if (this.activeCount > this.maxObservedConcurrency) {
        this.maxObservedConcurrency = this.activeCount;
      }
      try {
        return await task();
      } finally {
        this.activeCount -= 1;
      }
    };

    const resultPromise = this.tail.then(run, run);
    this.tail = resultPromise.then(
      () => undefined,
      () => undefined,
    );
    return resultPromise;
  }

  getStats(): {
    readonly activeCount: number;
    readonly queuedCount: number;
    readonly maxObservedConcurrency: number;
  } {
    return {
      activeCount: this.activeCount,
      queuedCount: this.queuedCount,
      maxObservedConcurrency: this.maxObservedConcurrency,
    };
  }
}
