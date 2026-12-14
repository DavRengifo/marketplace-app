import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
    testDir: "./e2e-tests",
    timeout: 30 * 1000,
    retries:  process.env.CI ? 1 : 0,
    // In CI, also write an HTML report (uploaded as an artifact when the job fails)
    reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
    use: {
        baseURL: "http://localhost:3000",
        trace: "retain-on-failure",
    },
    projects: [
        {
            name: "chromium",
            use: { ...devices["Desktop Chrome"] },
        },
    ],
    webServer: {
        // CI tests the production build (built in the previous step), like Vercel serves it
        command: process.env.CI ? "npm run start" : "npm run dev",
        // Ready means the API answers, not the static home page: waiting on a
        // route that reads the database moves the cold start (Prisma, Neon,
        // Redis) into this wait, up to 60 s, instead of the first test's 5 s.
        url: "http://localhost:3000/api/activities?limit=1",
        stdout: "ignore",
        stderr: "pipe",
        reuseExistingServer: !process.env.CI,
    },
});