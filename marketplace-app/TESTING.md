# Testing

Harbor is covered by **46 automated tests**. They run in GitHub Actions on every push and pull request to `main`, so no change is merged without being checked.

| Test family | What it protects | Tool | Tests |
| --- | --- | --- | --- |
| [Booking rules](#1-booking-rules--36-unit-tests) | Time slots, dates, times, cancellation deadline | Jest | 36 |
| [Cache resilience](#2-cache-resilience--7-tests) | The site stays up, and fast, when Redis is down or never answers | Jest | 7 |
| [User journeys](#3-user-journeys-in-a-real-browser--3-e2e-tests) | Home page and location filter, in a real browser | Playwright | 3 |
| **Total** | | | **46** |

The 43 Jest tests run in about two seconds, with no database or network access. The 3 Playwright tests start the full application and drive a Chrome browser.

## Test pyramid

| Level | Tests | What runs | Speed |
| --- | --- | --- | --- |
| End-to-end | 3 | Real browser, full application (UI, API, cache, database) | Slowest, most realistic |
| Route tests (Redis and Prisma mocked) | 7 | `/api/activities` and `/api/filters` with a Redis that fails or never answers | Fast |
| Unit | 36 | Pure booking functions in isolation | Fastest, most targeted |

A wrong calculation in a booking rule is caught by unit tests in under a second; a page that no longer renders is caught by end-to-end tests.

## 1. Booking rules — 36 unit tests

These tests cover the five functions that decide whether a booking is possible, past or cancellable. A bug here would let a user book a slot that has already started or cancel after the deadline.

File: `__tests__/booking-utils.test.ts` · code under test: `lib/booking-utils.ts`. Every date is fixed in the tests, so results never depend on the day they run.

### 1.1 Is a time slot still bookable? — `isSlotAvailable` (7 tests)

Rule: a slot is only blocked if it is today and its start time has been reached. Reference scenario: it is 11 May 2025, 10:00.

| # | Scenario | Expected |
| --- | --- | --- |
| 1 | No date selected | Not bookable |
| 2 | 09:00 slot tomorrow | Bookable (any slot on a future date is) |
| 3 | 11:00 slot today | Bookable |
| 4 | 09:00 slot today | Not bookable (already past) |
| 5 | 10:00 slot today, exactly now | Not bookable (a starting slot cannot be booked) |
| 6 | Null date and time | Not bookable, no crash |
| 7 | Empty date and time | Not bookable |

### 1.2 Is a booking already in the past? — `computeIsPast` (7 tests)

Rule: a booking is past if its date and start time are strictly before now. Computed in UTC so the result does not depend on the server's time zone.

| # | Scenario | Expected |
| --- | --- | --- |
| 1 | Null date (legacy bookings) | Not past: the caller handles this case |
| 2 | Null start time | Not past |
| 3 | Booking yesterday | Past |
| 4 | Booking tomorrow | Not past |
| 5 | Today at 00:01, it is 10:00 | Past |
| 6 | Today at 23:59, it is midnight | Not past |
| 7 | Today at 10:00, it is exactly 10:00 | Not past (boundary excluded) |

### 1.3 Can the booking still be cancelled? — `computeIsCancellable` (6 tests)

Rule: cancellation is allowed while now is strictly before "activity start minus the cancellation window". All tests use a 24-hour window.

| # | Scenario | Expected |
| --- | --- | --- |
| 1 | Null date | Not cancellable |
| 2 | Null start time | Not cancellable |
| 3 | Activity tomorrow 10:00, it is midnight today (deadline: today 10:00) | Cancellable |
| 4 | Activity today 10:00, it is 12:00 | Not cancellable (deadline passed) |
| 5 | Activity tomorrow 10:00, it is exactly today 10:00 | Not cancellable (boundary excluded) |
| 6 | Activity in 9 days | Cancellable |

### 1.4 Is the start time valid? — `isValidStartTime` (11 tests)

Rule: `HH:MM` format, hours 00–23 and minutes 00–59, always two digits. This guards the API against malformed input.

| # | Input | Expected |
| --- | --- | --- |
| 1 | Null | Rejected |
| 2 | Empty string | Rejected |
| 3 | `10`, `10:`, `10:0`, `24:00`, `12:60` | All rejected |
| 4 | `00:00`, `09:30`, `23:59` | All accepted |
| 5 | A number or an object instead of a string | Rejected |
| 6 | Midnight, `00:00` | Accepted |
| 7 | Noon, `12:00` | Accepted |
| 8 | Last minute, `23:59` | Accepted |
| 9 | `24:00` | Rejected |
| 10 | Single-digit hour, `9:00` | Rejected |
| 11 | Single-digit minute, `09:0` | Rejected |

### 1.5 Is the booking date valid? — `isValidBookingDate` (5 tests)

Rule: the value must be a real date in `YYYY-MM-DD` format.

| # | Input | Expected |
| --- | --- | --- |
| 1 | Null | Rejected |
| 2 | Empty string | Rejected |
| 3 | Month 13, month 00, day 32, `invalid-date` | All rejected |
| 4 | `2025-05-11`, `2026-12-31` | Accepted |
| 5 | `not-a-date` | Rejected |

## 2. Cache resilience — 7 tests

These tests guarantee the site stays up when the Redis cache is unavailable: pages then read Postgres directly, a little slower, instead of returning an error.

**Why they exist.** Harbor caches activity and filter lists in Upstash Redis for 60 seconds to 1 hour. When Upstash deleted the inactive free database, every cache call failed with `fetch failed`, and `/api/activities` and `/api/filters` returned HTTP 500 although the data was intact in Postgres. The fix makes Redis a pure accelerator: on error, log a warning and behave like an empty cache. A cache must also fail fast: each Redis call is limited to one attempt and 500 ms, and after a failure Redis is skipped for 30 s, so a Redis that never answers costs at most 500 ms.

File: `__tests__/cache-fallback.test.ts` · code under test: `lib/redis.ts`, `app/api/activities/route.ts`, `app/api/filters/route.ts`.

**Setup.** Every Redis command (get, set, incr) is mocked to reject like the real outage did. Prisma is mocked too and returns fixed data, so no database is needed.

| # | Test | What it checks |
| --- | --- | --- |
| a | Cache read | `cacheGet` returns `null` without throwing |
| b | Cache write and increment | `cacheSet` and `cacheIncr` complete without throwing |
| c | Warning | `console.warn` logs the command and key (`GET activities:version`) with the original error |
| d | Activities list | `GET /api/activities` answers 200 with activities from Postgres; prices `"49.90"` and `"120"` become numbers 49.9 and 120; Postgres is queried for page 1 (10 results) |
| e | Filters | `GET /api/filters` answers 200 with locations (Lyon, Paris) and categories (Sport, Food) from Postgres |

**Proof the tests matter.** Run against the code before the fix, all 5 tests fail: tests d and e stop on the `fetch failed` error that caused the 500s in production. Against the fixed code, they all pass.

**Redis that never answers.** File: `__tests__/cache-timeout.test.ts`. Here the real Redis client runs, against a network call that hangs until it is cancelled; Prisma is mocked.

| # | Test | What it checks |
| --- | --- | --- |
| f | Activities list | `GET /api/activities` answers 200 from Postgres in under a second; Redis is called once (no retry); the `Server-Timing` header reports cache and database durations |
| g | Filters | `GET /api/filters` answers 200 from Postgres in under a second; Redis is called once |

Removing any part of the fix makes them fail: without the 500 ms limit they hang until the test times out; without the 30 s skip, three successive cache calls take about 1.5 s.

## 3. User journeys in a real browser — 3 E2E tests

These tests open Harbor in a real Chrome browser, as a visitor would, and check what appears on screen. They exercise the whole stack: UI, API, cache and database.

File: `e2e-tests/home.spec.ts` · tool: Playwright · config: `playwright.config.ts`. Playwright starts the app itself: the dev server (`npm run dev`) locally; in CI, the production build from the previous step (`npm run start`), as Vercel serves it.

| # | Journey | What it checks |
| --- | --- | --- |
| 1 | Open the home page | At least one activity card is displayed |
| 2 | Pick a location in the "Location" filter | Every displayed activity shows that location, and the list is not empty |
| 3 | Pick a location while the initial unfiltered request is held back for 3 s | The late unfiltered answer does not replace the filtered results (regression test for a request race) |

These tests need a real database and credentials (environment variables). In CI a failed test is retried once to absorb network hiccups, and whenever an attempt fails, even if the retry passes, the Playwright traces and HTML report are published as an artifact of the run, kept for 14 days.

## 4. Continuous integration (GitHub Actions)

Workflow: `.github/workflows/ci.yml`, at the repository root; every step runs in `marketplace-app/`. Two jobs run in sequence, the second only if the first passes:

1. **Unit and API tests:** install dependencies, then `npm test` (43 Jest tests). No secrets needed: a placeholder `DATABASE_URL` is enough because these tests never connect.
2. **End-to-end tests:** install Chrome, build the app for production, then run the 3 Playwright tests against that build. Database, Redis and GitHub OAuth credentials come from encrypted repository secrets, never from the code.

The Node version (24.x, the same as Vercel) is declared once, in `package.json` (`engines`), and read by both Vercel and CI. Runners are pinned to Ubuntu 24.04 because `ubuntu-latest` (26.04) is not yet supported by Playwright.

## Running the tests

Run every command from `marketplace-app/`, with Node 24.

| Goal | Command | Duration | Requirements |
| --- | --- | --- | --- |
| Install dependencies | `npm ci` | 1–2 min | `DATABASE_URL` set (a placeholder works) |
| Unit and API tests (43) | `npm test -- --no-coverage` | ~2 s | None |
| A single test file | `npx jest __tests__/cache-fallback.test.ts` | < 1 s | None |
| End-to-end tests (3) | `npx playwright test` | ~30 s | Database and keys in `.env.local`; Chrome via `npx playwright install chromium` |

A successful run ends with a line like `Tests: 43 passed, 43 total`. A failing test is marked with a cross, showing the expected and received values.
