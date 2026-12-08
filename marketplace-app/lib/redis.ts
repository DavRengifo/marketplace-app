import { Redis } from "@upstash/redis";

export const redis = new Redis({
    url: process.env.UPSTASH_REDIS_REST_URL!,
    token: process.env.UPSTASH_REDIS_REST_TOKEN!,
});

// Redis is only a cache: if it is unreachable (e.g. the Upstash database was
// deleted), log a warning and behave like an empty cache so requests fall back
// to Postgres instead of failing with a 500.

export async function cacheGet<T>(key: string): Promise<T | null> {
    try {
        return await redis.get<T>(key);
    } catch (error) {
        console.warn(`[cache] GET ${key} failed:`, error);
        return null;
    }
}

export async function cacheSet(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    try {
        await redis.set(key, value, { ex: ttlSeconds });
    } catch (error) {
        console.warn(`[cache] SET ${key} failed:`, error);
    }
}

export async function cacheIncr(key: string): Promise<void> {
    try {
        await redis.incr(key);
    } catch (error) {
        console.warn(`[cache] INCR ${key} failed:`, error);
    }
}
