import { prisma } from "@/lib/prisma";
import { cacheGet, cacheSet } from "@/lib/redis";

export async function GET() {
    const version = (await cacheGet<string>("activities:version")) || "1";
    const cacheKey = `filters:version:${version}`;
    const cached = await cacheGet(cacheKey);

    if (cached) {
        return Response.json(cached);
    }

    const [locations, categories] = await Promise.all ([
        prisma.activity.findMany({
            select: { location: true },
            distinct: ["location"],
        }),
        prisma.activity.findMany({
            select: { category: true },
            distinct: ["category"],
        })
    ]);

    const response = {
        locations: locations.map((l) => l.location),
        categories: categories.map((c) => c.category),
    };

    await cacheSet(cacheKey, response, 60 * 60);

    return Response.json(response);
}
