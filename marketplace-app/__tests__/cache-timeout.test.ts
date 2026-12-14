import { NextRequest } from "next/server";

// Redis never answers: unlike cache-fallback.test.ts, the real @upstash/redis
// client runs here, against a fetch that hangs until the request is aborted.
// This checks the client configuration itself (no retries, 500 ms timeout)
// and the circuit breaker.
function mockHangingFetch(_url: unknown, init?: RequestInit) {
    return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    });
}

jest.mock("@/lib/prisma", () => ({
    prisma: {
        activity: {
            findMany: jest.fn(),
        },
    },
}));

type Routes = {
    getActivities: (req: NextRequest) => Promise<Response>;
    getFilters: () => Promise<Response>;
    resetCacheCircuit: () => void;
    findMany: jest.Mock;
};

let routes: Routes;
const fetchMock = jest.fn(mockHangingFetch);
const originalFetch = global.fetch;

beforeAll(async () => {
    // Set before lib/redis is loaded: the client reads them when it is created
    process.env.UPSTASH_REDIS_REST_URL = "https://redis.example.test";
    process.env.UPSTASH_REDIS_REST_TOKEN = "test-token";
    global.fetch = fetchMock as unknown as typeof fetch;

    const activities = await import("@/app/api/activities/route");
    const filters = await import("@/app/api/filters/route");
    const redis = await import("@/lib/redis");
    const { prisma } = await import("@/lib/prisma");
    routes = {
        getActivities: activities.GET,
        getFilters: filters.GET,
        resetCacheCircuit: redis.resetCacheCircuit,
        findMany: prisma.activity.findMany as unknown as jest.Mock,
    };
});

afterAll(() => {
    global.fetch = originalFetch;
});

let warnSpy: jest.SpyInstance;

beforeEach(() => {
    fetchMock.mockClear();
    routes.findMany.mockReset();
    routes.resetCacheCircuit();
    warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
    warnSpy.mockRestore();
});

describe("API routes when Redis never responds", () => {
    it("GET /api/activities answers from Postgres in under a second", async () => {
        routes.findMany.mockResolvedValue([
            { id: "a1", title: "Kayak", price: "49.90", location: "Lyon", category: "Sport" },
        ]);

        const start = performance.now();
        const res = await routes.getActivities(
            new NextRequest(new Request("http://localhost/api/activities?page=1&limit=10")),
        );
        const elapsed = performance.now() - start;

        expect(res.status).toBe(200);
        expect((await res.json()).results).toEqual([
            { id: "a1", title: "Kayak", price: 49.9, location: "Lyon", category: "Sport" },
        ]);
        expect(elapsed).toBeLessThan(1000);
        // One attempt, no retry; the circuit breaker then skips the other cache calls
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(res.headers.get("Server-Timing")).toMatch(/^cache;dur=\d+(\.\d)?, db;dur=\d+(\.\d)?$/);
    });

    it("GET /api/filters answers from Postgres in under a second", async () => {
        routes.findMany.mockImplementation(({ select }: { select: Record<string, boolean> }) =>
            Promise.resolve(select.location ? [{ location: "Lyon" }] : [{ category: "Sport" }]),
        );

        const start = performance.now();
        const res = await routes.getFilters();
        const elapsed = performance.now() - start;

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ locations: ["Lyon"], categories: ["Sport"] });
        expect(elapsed).toBeLessThan(1000);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });
});
