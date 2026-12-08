import { test, expect } from "@playwright/test";

test.describe("Home Page", () => {
    test("loads activity cards", async ({ page }) => {
        await page.goto("/");
        await expect(page.locator(".activity-card")).not.toHaveCount(0);
    });

    test("filter by location shows only matching activities", async ({ page }) => {
        await page.goto("/");

        // FiltersBar renders a <select> inside a <label> containing the text "Location"
        const locationSelect = page
            .locator("label")
            .filter({ hasText: "Location" })
            .locator("select");

        // index 0 = "All locations", index 1 = first real location
        const locationName = (await locationSelect.locator("option").nth(1).textContent())!.trim();
        await locationSelect.selectOption({ index: 1 });

        // ActivityCard renders location in .booking-pill — every visible badge must match
        const locationBadges = page.locator(".booking-pill");
        await expect(locationBadges).not.toHaveCount(0);
        const count = await locationBadges.count();
        for (let i = 0; i < count; i++) {
            await expect(locationBadges.nth(i)).toHaveText(locationName);
        }
    });

    test("a late answer to the unfiltered request does not overwrite filtered results", async ({ page }) => {
        // Hold the initial unfiltered request (location="", 6 per page) for 3 s,
        // so the filtered request answers first.
        let initialRequestReleased!: () => void;
        const released = new Promise<void>((resolve) => (initialRequestReleased = resolve));

        await page.route(
            (url) => url.pathname === "/api/activities" && url.searchParams.get("location") === "",
            async (route) => {
                await new Promise((resolve) => setTimeout(resolve, 3000));
                // The page may already have cancelled this request: continuing it then throws
                await route.continue().catch(() => {});
                initialRequestReleased();
            },
            { times: 1 },
        );

        await page.goto("/");

        const locationSelect = page
            .locator("label")
            .filter({ hasText: "Location" })
            .locator("select");
        const locationName = (await locationSelect.locator("option").nth(1).textContent())!.trim();
        await locationSelect.selectOption({ index: 1 });

        // Let the late unfiltered answer arrive and be processed by the page
        await released;
        await page.waitForLoadState("networkidle");

        const locationBadges = page.locator(".booking-pill");
        await expect(locationBadges).not.toHaveCount(0);
        const count = await locationBadges.count();
        for (let i = 0; i < count; i++) {
            await expect(locationBadges.nth(i)).toHaveText(locationName);
        }
    });
});
