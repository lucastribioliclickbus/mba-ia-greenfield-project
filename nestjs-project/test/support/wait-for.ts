import { setTimeout as delay } from 'node:timers/promises';

export interface WaitForOptions {
  timeoutMs: number;
  intervalMs: number;
}

export async function waitFor<T>(
  probe: () => Promise<T | null>,
  { timeoutMs, intervalMs }: WaitForOptions,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== null) {
      return value;
    }
    if (Date.now() >= deadline) {
      throw new Error(`Condition not met within ${timeoutMs} ms`);
    }
    await delay(intervalMs);
  }
}
