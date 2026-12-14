import { Redis } from "@upstash/redis";

export const redis = new Redis({
    url: process.env.UPSTASH_REDIS_REST_URL!,
    token: process.env.UPSTASH_REDIS_REST_TOKEN!,
    // A cache must fail fast: by default the client retries 5 times with
    // exponential backoff (~12 s) before giving up. One attempt, 500 ms max;
    // a miss only costs one Postgres query. The signal must be a function: a
    // fresh timeout per request, and an aborted request then throws (with a
    // plain AbortSignal the client would return the abort reason as a value).
    retry: { retries: 0 },
    signal: () => AbortSignal.timeout(500),
});

// Redis is only a cache: if it is unreachable (e.g. the Upstash database was
// deleted), log a warning and behave like an empty cache so requests fall back
// to Postgres instead of failing with a 500.
//
// Circuit breaker: a read path makes up to 3 cache calls in a row, so a Redis
// that never answers would cost 3 x 500 ms. After a failure, reads and writes
// skip Redis for 30 s on this instance. INCR is always attempted: skipping it
// would leave stale cache entries once Redis is back.
const CIRCUIT_OPEN_MS = 30_000;
let circuitOpenUntil = 0;

async function withCache<T>(command: string, key: string, run: () => Promise<T>, fallback: T): Promise<T> {
    if (command !== "INCR" && Date.now() < circuitOpenUntil) return fallback;
    try {
        return await run();
    } catch (error) {
        circuitOpenUntil = Date.now() + CIRCUIT_OPEN_MS;
        console.warn(`[cache] ${command} ${key} failed, skipping Redis for ${CIRCUIT_OPEN_MS / 1000} s:`, error);
        return fallback;
    }
}

/** Closes the circuit breaker; tests use it to start each case from a clean state. */
export function resetCacheCircuit(): void {
    circuitOpenUntil = 0;
}

export async function cacheGet<T>(key: string): Promise<T | null> {
    return withCache("GET", key, () => redis.get<T>(key), null);
}

export async function cacheSet(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    await withCache("SET", key, async () => { await redis.set(key, value, { ex: ttlSeconds }); }, undefined);
}

export async function cacheIncr(key: string): Promise<void> {
    await withCache("INCR", key, async () => { await redis.incr(key); }, undefined);
}

// The version key only exists after the first write, and INCR then creates it
// with value 1. Defaulting to 0 (not 1) makes that first write change the
// version, so it actually invalidates the keys cached before it.
export async function cacheVersion(): Promise<string> {
    return String((await cacheGet<number>("activities:version")) ?? 0);
}
