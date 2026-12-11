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
        url: "http://localhost:3000",
        stdout: "ignore",
        stderr: "pipe",
        reuseExistingServer: !process.env.CI,
    },
});