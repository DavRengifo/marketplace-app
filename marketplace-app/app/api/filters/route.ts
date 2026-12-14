import { prisma } from "@/lib/prisma";
import { cacheGet, cacheSet, cacheVersion } from "@/lib/redis";
import { createServerTiming } from "@/lib/server-timing";

export async function GET() {
    const timing = createServerTiming();

    const version = await timing.time("cache", () => cacheVersion());
    const cacheKey = `filters:version:${version}`;
    const cached = await timing.time("cache", () => cacheGet(cacheKey));

    if (cached) {
        return Response.json(cached, { headers: timing.headers() });
    }

    const [locations, categories] = await timing.time("db", () => Promise.all ([
        prisma.activity.findMany({
            select: { location: true },
            distinct: ["location"],
        }),
        prisma.activity.findMany({
            select: { category: true },
            distinct: ["category"],
        })
    ]));

    const response = {
        locations: locations.map((l) => l.location),
        categories: categories.map((c) => c.category),
    };

    await timing.time("cache", () => cacheSet(cacheKey, response, 60 * 60));

    return Response.json(response, { headers: timing.headers() });
}
