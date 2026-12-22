import { describe, expect, it } from 'vitest';
import { TurnQueue } from '../src/core/turns.js';

describe('TurnQueue', () => {
  it('runs one task at a time, survives failures and refuses work past its limit', async () => {
    const queue = new TurnQueue(3);
    let active = 0;
    let peak = 0;
    const task = (fail: boolean) => async () => {
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      if (fail) throw new Error('boom');
      return 'ok';
    };
    const runs = [queue.run(task(true)), queue.run(task(false)), queue.run(task(false))];
    expect(queue.run(task(false))).toBeNull();
    const results = await Promise.allSettled(runs);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'fulfilled', 'fulfilled']);
    expect(peak).toBe(1);
    await expect(queue.run(task(false))).resolves.toBe('ok');
  });
});
