import { describe, expect, it } from "vitest";
import { createLimiter, limitConcurrency } from "@/server/db/limit";

const tick = () => new Promise((r) => setTimeout(r, 1));

/** A fake postgres.js client: lazy queries that record how many run at once. */
function fakeClient() {
  const state = { running: 0, peak: 0, started: [] as string[] };
  const query = (sqlText: string, asValues: boolean) => {
    const run = async () => {
      state.started.push(sqlText);
      state.running++;
      state.peak = Math.max(state.peak, state.running);
      await tick();
      state.running--;
      return asValues ? [[sqlText]] : [{ q: sqlText }];
    };
    let p: Promise<unknown> | undefined;
    const q = {
      values: () => query(sqlText, true),
      then: (a: (v: unknown) => unknown, b: (e: unknown) => unknown) => (p ??= run()).then(a, b),
    };
    return q;
  };
  const client = {
    options: { parsers: {} as Record<string, unknown> },
    unsafe: (sqlText: string) => query(sqlText, false),
    begin: async (fn: () => Promise<unknown>) => {
      state.running++;
      state.peak = Math.max(state.peak, state.running);
      try {
        return await fn();
      } finally {
        state.running--;
      }
    },
  };
  return { client, state };
}

describe("createLimiter", () => {
  it("never runs more than max at once and runs everything in order", async () => {
    const limiter = createLimiter(3);
    let running = 0;
    let peak = 0;
    const order: number[] = [];
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        limiter.run(async () => {
          running++;
          peak = Math.max(peak, running);
          order.push(i);
          await tick();
          running--;
        }),
      ),
    );
    expect(peak).toBe(3);
    expect(order).toEqual([...Array(20).keys()]);
    expect(limiter.stats()).toEqual({ active: 0, waiting: 0 });
  });

  it("frees the slot when a task throws", async () => {
    const limiter = createLimiter(1);
    await expect(limiter.run(() => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    await expect(limiter.run(() => 42)).resolves.toBe(42);
    expect(limiter.stats()).toEqual({ active: 0, waiting: 0 });
  });
});

describe("limitConcurrency", () => {
  it("caps in-flight queries at the pool size (no pipelining) and returns each query's own result", async () => {
    const { client, state } = fakeClient();
    const db = limitConcurrency(client, createLimiter(5));
    const results = await Promise.all(Array.from({ length: 15 }, (_, i) => (i % 2 ? db.unsafe(`q${i}`).values() : db.unsafe(`q${i}`))));
    expect(state.peak).toBe(5);
    results.forEach((r, i) => expect(r).toEqual(i % 2 ? [[`q${i}`]] : [{ q: `q${i}` }]));
  });

  it("starts a query only when awaited, once", async () => {
    const { client, state } = fakeClient();
    const db = limitConcurrency(client, createLimiter(5));
    const q = db.unsafe("lazy");
    await tick();
    expect(state.started).toEqual([]);
    await q;
    await q;
    expect(state.started).toEqual(["lazy"]);
  });

  it("a transaction holds a slot; other properties pass through", async () => {
    const { client, state } = fakeClient();
    const db = limitConcurrency(client, createLimiter(2));
    await Promise.all([db.begin(async () => tick()), db.unsafe("a"), db.unsafe("b"), db.unsafe("c")]);
    expect(state.peak).toBe(2);
    expect(db.options).toBe(client.options);
  });
});
