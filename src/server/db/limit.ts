/**
 * Never pipeline queries through the transaction-mode pooler.
 *
 * postgres.js sends a query down an already-busy connection ("pipelining") whenever more queries are in flight than
 * the pool has connections. Through Supabase's transaction-mode pooler (Supavisor, :6543) pipelined queries can get
 * each other's results back — production /admin saw rows of the wrong shape ("reading 'map'" / "reading
 * 'toISOString'" inside drizzle's row mapping) and requests that hung until the 300 s function timeout. The admin
 * page alone starts ~15 queries at once.
 *
 * `limitConcurrency` wraps the client so at most `max` queries (the pool size) run at a time; the rest wait their
 * turn in order. A transaction (`begin`) holds one slot for its whole duration, since it holds a connection.
 */

type Release = () => void;

export interface Limiter {
  run<T>(fn: () => PromiseLike<T> | T): Promise<T>;
  /** Queries running / waiting right now (tests). */
  stats(): { active: number; waiting: number };
}

export function createLimiter(max: number): Limiter {
  let active = 0;
  const waiting: (() => void)[] = [];
  const acquire = (): Promise<Release> =>
    new Promise((resolve) => {
      const grant = () => {
        active++;
        let done = false;
        resolve(() => {
          if (done) return;
          done = true;
          active--;
          waiting.shift()?.();
        });
      };
      if (active < max) grant();
      else waiting.push(grant);
    });
  return {
    async run(fn) {
      const release = await acquire();
      try {
        return await fn();
      } finally {
        release();
      }
    },
    stats: () => ({ active, waiting: waiting.length }),
  };
}

/** The parts of a postgres.js client drizzle uses that start work on a connection. */
type QueryLike = PromiseLike<unknown> & { values(): PromiseLike<unknown> };
type ClientLike = {
  unsafe(query: string, params?: unknown[], opts?: unknown): QueryLike;
  begin(...args: unknown[]): PromiseLike<unknown>;
};

/**
 * A view of `client` whose `unsafe` queries (everything drizzle runs outside a transaction) and `begin` transactions
 * go through `limiter`. postgres.js queries are lazy (they start when awaited), so the returned query starts only
 * once it has a slot. Everything else passes through unchanged.
 */
export function limitConcurrency<C extends object>(client: C, limiter: Limiter): C {
  const c = client as unknown as ClientLike;
  return new Proxy(client, {
    get(target, prop, receiver) {
      if (prop === "unsafe") {
        return (query: string, params?: unknown[], opts?: unknown) => {
          let asValues = false;
          let started: Promise<unknown> | undefined;
          const start = () => (started ??= limiter.run(() => (asValues ? c.unsafe(query, params, opts).values() : c.unsafe(query, params, opts))));
          const pending = {
            values() {
              asValues = true;
              return pending;
            },
            then<A, B>(onFulfilled?: ((v: unknown) => A | PromiseLike<A>) | null, onRejected?: ((e: unknown) => B | PromiseLike<B>) | null) {
              return start().then(onFulfilled, onRejected);
            },
            catch<B>(onRejected?: ((e: unknown) => B | PromiseLike<B>) | null) {
              return start().catch(onRejected);
            },
            finally(onFinally?: (() => void) | null) {
              return start().finally(onFinally);
            },
          };
          return pending;
        };
      }
      if (prop === "begin") return (...args: unknown[]) => limiter.run(() => c.begin(...args));
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
