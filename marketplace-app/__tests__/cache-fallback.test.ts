import { NextRequest } from "next/server";

// Simulate a total Redis outage (e.g. the Upstash database was deleted):
// every command rejects like the real client does when DNS resolution fails.
// Function declarations are hoisted, so the factory can use this helper even
// though jest.mock() runs before the module body.
function mockFetchFailed() {
    return Promise.reject(new TypeError("fetch failed"));
}

jest.mock("@upstash/redis", () => ({
    Redis: jest.fn().mockImplementation(() => ({
        get: jest.fn(mockFetchFailed),
        set: jest.fn(mockFetchFailed),
        incr: jest.fn(mockFetchFailed),
    })),
}));

jest.mock("@/lib/prisma", () => ({
    prisma: {
        activity: {
            findMany: jest.fn(),
        },
    },
}));

import { cacheGet, cacheSet, cacheIncr, resetCacheCircuit } from "@/lib/redis";
import { prisma } from "@/lib/prisma";
import { GET as getActivities } from "@/app/api/activities/route";
import { GET as getFilters } from "@/app/api/filters/route";

const findMany = prisma.activity.findMany as unknown as jest.Mock;

let warnSpy: jest.SpyInstance;

beforeEach(() => {
    findMany.mockReset();
    resetCacheCircuit();
    warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
    warnSpy.mockRestore();
});

describe("cache helpers when Redis is down", () => {
    it("cacheGet returns null without throwing", async () => {
        await expect(cacheGet("activities:version")).resolves.toBeNull();
    });

    it("cacheSet and cacheIncr do not throw", async () => {
        await expect(cacheSet("some:key", { a: 1 }, 60)).resolves.toBeUndefined();
        await expect(cacheIncr("activities:version")).resolves.toBeUndefined();
    });

    it("logs a warning with the command and the key", async () => {
        await cacheGet("activities:version");

        expect(warnSpy).toHaveBeenCalledWith(
            expect.stringContaining("GET activities:version"),
            expect.any(TypeError),
        );
    });
});

describe("API routes fall back to Postgres when Redis is down", () => {
    it("GET /api/activities responds 200 with activities from Prisma, prices as numbers", async () => {
        findMany.mockResolvedValue([
            { id: "a1", title: "Kayak", price: "49.90", location: "Lyon", category: "Sport" },
            { id: "a2", title: "Cooking class", price: "120", location: "Paris", category: "Food" },
        ]);

        const req = new NextRequest(new Request("http://localhost/api/activities?page=1&limit=10"));
        const res = await getActivities(req);

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.page).toBe(1);
        expect(body.limit).toBe(10);
        expect(body.results).toEqual([
            { id: "a1", title: "Kayak", price: 49.9, location: "Lyon", category: "Sport" },
            { id: "a2", title: "Cooking class", price: 120, location: "Paris", category: "Food" },
        ]);
        expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 0, take: 10 }));
    });

    it("GET /api/filters responds 200 with locations and categories from Prisma", async () => {
        findMany.mockImplementation(({ select }: { select: Record<string, boolean> }) =>
            Promise.resolve(
                select.location
                    ? [{ location: "Lyon" }, { location: "Paris" }]
                    : [{ category: "Sport" }, { category: "Food" }],
            ),
        );

        const res = await getFilters();

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({
            locations: ["Lyon", "Paris"],
            categories: ["Sport", "Food"],
        });
    });
});
