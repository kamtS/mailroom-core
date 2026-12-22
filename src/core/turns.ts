/**
 * Runs one task at a time, in order, with a bounded queue. A 25 MiB attachment is held
 * several times over while it is encoded, so parallel ones could exhaust a small host.
 */
export class TurnQueue {
  private tail: Promise<unknown> = Promise.resolve();
  private pending = 0;

  constructor(private readonly maxPending: number) {}

  /** Returns null when the queue is full; the task is then never run. */
  run<T>(task: () => Promise<T>): Promise<T> | null {
    if (this.pending >= this.maxPending) return null;
    this.pending += 1;
    const result = this.tail.then(task).finally(() => {
      this.pending -= 1;
    });
    this.tail = result.catch(() => undefined);
    return result;
  }
}
