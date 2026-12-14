// Measures where a request spends its time and reports it in a Server-Timing
// header (e.g. "cache;dur=12.3, db;dur=48.0"), visible in browser dev tools
// and Playwright traces, in production too.
export function createServerTiming() {
    const totals = new Map<string, number>();

    return {
        async time<T>(name: "cache" | "db", run: () => Promise<T>): Promise<T> {
            const start = performance.now();
            try {
                return await run();
            } finally {
                totals.set(name, (totals.get(name) ?? 0) + performance.now() - start);
            }
        },
        headers(): HeadersInit {
            const value = [...totals].map(([name, ms]) => `${name};dur=${ms.toFixed(1)}`).join(", ");
            return { "Server-Timing": value };
        },
    };
}
