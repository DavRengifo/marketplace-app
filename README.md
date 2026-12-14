# Harbor — Activity Marketplace

A fullstack marketplace portfolio built with Next.js 16, Prisma, PostgreSQL, Redis, and Auth.js. Users can browse curated experiences, save favorites, book activities, and simulate a Stripe payment flow.

**Live demo:** [harbor on Vercel](https://marketplace-app-kappa-khaki.vercel.app)

---

## Tech stack

| Layer | Technology | Why |
|---|---|---|
| Framework | Next.js 16 (App Router) | Server Components, API Routes, file-based routing |
| Language | TypeScript | Type safety across the full stack |
| ORM | Prisma 6 | Type-safe DB queries, schema migrations |
| Database | Neon (PostgreSQL) | Serverless Postgres, free tier, instant branching |
| Cache | Upstash Redis | Serverless Redis, versioned cache keys |
| Auth | Auth.js v5 + GitHub OAuth | Session management, PrismaAdapter for DB persistence |
| Styling | Tailwind CSS 4 + custom CSS | Utility base + design tokens for a consistent UI |
| Map | Leaflet + React-Leaflet | Lightweight interactive map, no API key required |
| Testing | Jest + Playwright | Unit tests on pure logic, E2E on critical user paths |
| Deployment | Vercel | Native Next.js support, zero-config |

---

## Architecture

```mermaid
graph TD
    Browser["Browser"] --> Vercel["Vercel / Next.js 16"]

    subgraph "Next.js"
        SC["Server Components\n(Activity detail — direct Prisma)"]
        CC["Client Components\n(Home, Bookings, Checkout)"]
        API["API Routes"]
    end

    Vercel --> SC
    Vercel --> CC
    CC --> API
    API --> Redis[("Upstash Redis\nCache layer")]
    API --> Prisma["Prisma ORM"]
    SC --> Prisma
    Prisma --> Neon[("Neon PostgreSQL")]
    API --> AuthJS["Auth.js v5\nGitHub OAuth"]
```

**Key architectural choices:**
- The activity detail page is a **Server Component** — it fetches Prisma directly without going through an API route, which reduces latency and avoids an unnecessary round-trip.
- API routes serve **Client Components** (home page, bookings, checkout) where interactivity requires client-side fetching.
- Redis caching uses a **versioned key strategy**: a `activities:version` counter is incremented on any write, making all previous cache keys instantly stale without requiring explicit deletion.

---

## Data model

```mermaid
erDiagram
    User ||--o{ Booking : "makes"
    User ||--o{ Favorite : "saves"
    User ||--o{ Payment : "pays with"
    Activity ||--o{ Booking : "receives"
    Activity ||--o{ Favorite : "saved in"
    Booking ||--o| Payment : "paid via"

    User {
        string id
        string name
        string email
        string image
    }
    Activity {
        int id
        string title
        string location
        string category
        decimal price
        int bookingCount
    }
    Booking {
        int id
        string userId
        int activityId
        date bookingDate
        string startTime
        enum status "pending | confirmed | cancelled"
    }
    Payment {
        int id
        int bookingId
        string stripeSessionId
        decimal amount
        enum status "pending | paid"
    }
```

---

## Booking and payment flow

```mermaid
sequenceDiagram
    participant User
    participant App as Next.js App
    participant API as API Routes
    participant DB as Neon PostgreSQL
    participant Cache as Upstash Redis

    User->>App: Select date + time slot
    User->>API: POST /api/activities/[id]/book
    API->>DB: Create Booking (status: pending)
    API->>Cache: incr activities:version
    API-->>App: booking created

    User->>App: /checkout/[bookingId] — click Pay now
    User->>API: POST /api/checkout
    API->>DB: Upsert Payment (status: pending, stripeSessionId)
    API-->>App: { stripeSessionId }

    App->>API: POST /api/webhook { stripeSessionId }
    API->>DB: Transaction — Payment → paid, Booking → confirmed
    API-->>App: { success: true }
    App->>User: Redirect to /bookings
```

**Note on the payment simulation:** in production this would use `stripe.webhooks.constructEvent()` to verify the request signature. The current implementation simulates the flow so the full UX can be demonstrated without real card credentials.

---

## Cache strategy

```mermaid
flowchart LR
    R["GET /api/activities\nor /api/filters"] --> Check{"Cache hit?\nactivities:vN:..."}
    Check -->|Yes| Return["Return cached\nJSON"]
    Check -->|No| DB["Query Neon DB"]
    DB --> Store["redis.set key response\nTTL: 60s activities\nTTL: 1h filters"]
    Store --> Return2["Return response"]

    Write["Book / Cancel / Seed"] --> Incr["redis.incr activities:version"]
    Incr --> Stale["All previous keys\nbecome unreachable"]
```

---

## Dev vs production

| | Development | Production |
|---|---|---|
| App server | `npm run dev` on `localhost:3000` | Vercel (auto-deploy from `main`) |
| Functions region | Your machine | Frankfurt (`fra1`), next to Neon and Upstash (`regions` in `vercel.json`) |
| Database | Neon — same instance | Neon — same instance |
| Redis | Upstash — same instance | Upstash — same instance |
| Auth callback | `http://localhost:3000` | Vercel deployment URL |
| Env variables | `.env.local` (gitignored) | Vercel Environment Variables |
| Build | Turbopack hot reload | `next build` (optimised, static where possible) |

> For a production app, dev and prod would use separate Neon branches and Upstash databases to avoid polluting production data during development.

---

## Performance

Both API routes return a `Server-Timing` header (`cache;dur=…, db;dur=…`), visible in the browser dev tools. Measured in production, from France, in December 2026:

| Path | Server time |
|---|---|
| Postgres query (Neon) | 4–6 ms |
| Cached response: 2 Redis calls (version + read) | ~6 ms, with occasional spikes (139 ms seen once) |
| Uncached response: 3 Redis calls + 1 Postgres query | 15–52 ms |

Moving the Vercel functions from Washington (`iad1`) to Frankfurt (`fra1`), next to Neon and Upstash, cut the response time seen from France (median of 5 requests):

| Request | `iad1` | `fra1` |
|---|---|---|
| `/api/activities`, not cached | 514 ms | 71 ms |
| `/api/activities`, cached | 345 ms | 65 ms |
| `/api/filters`, cached | 326 ms | 59 ms |

At this data volume, the cache does not reduce latency: a cached response costs about as much as the Postgres query it replaces, and an uncached one pays for both. It stays because it would pay off with heavier queries or more traffic, and it reduces the load on Neon. If Redis fails or stalls, the routes stop waiting for it after 500 ms and answer from Postgres (see [TESTING.md](marketplace-app/TESTING.md)).

---

## Running locally

**Prerequisites:** Node.js 24, a Neon account, an Upstash account, a GitHub OAuth app.

```bash
# 1. Clone and install
git clone https://github.com/DavRengifo/marketplace-app.git
cd marketplace-app/marketplace-app
npm install

# 2. Configure environment — copy and fill in your values
cp .env.example .env.local

# 3. Push the schema to your database
npx prisma db push

# 4. Seed activities
curl -X POST http://localhost:3000/api/activities \
  -H "x-admin-key: YOUR_ADMIN_SEED_KEY"

# 5. Start the dev server
npm run dev
```

**Required environment variables** (see `.env.example`):

| Variable | Source | `.env.local` | Vercel | GitHub Secrets |
|---|---|---|---|---|
| `DATABASE_URL` | Neon — Connection string | ✅ | ✅ | ✅ |
| `AUTH_SECRET` | Generate: `openssl rand -hex 32` | ✅ | ✅ | ✅ |
| `AUTH_URL` | — | `http://localhost:3000` | `https://your-app.vercel.app` | `http://localhost:3000` |
| `AUTH_GITHUB_ID` | GitHub OAuth App | ✅ | ✅ | ✅ |
| `AUTH_GITHUB_SECRET` | GitHub OAuth App | ✅ | ✅ | ✅ |
| `UPSTASH_REDIS_REST_URL` | Upstash — REST API tab | ✅ | ✅ | ✅ |
| `UPSTASH_REDIS_REST_TOKEN` | Upstash — REST API tab | ✅ | ✅ | ✅ |
| `ADMIN_SEED_KEY` | Generate: `openssl rand -hex 32` | ✅ | ✅ | ✅ |

> `AUTH_URL` is the only variable with a different value per environment.

---

## Testing

```bash
# Unit + API tests (Jest)
npm test

# E2E tests (Playwright — requires dev server running)
npm run dev           # in one terminal
npx playwright test   # in another
```

**Unit tests** cover 5 pure functions in `lib/booking-utils.ts`: slot availability, past booking detection, cancellation deadline, and input validation.

**Cache fallback tests** simulate a full Redis outage and check that the cache helpers never throw and that `GET /api/activities` and `GET /api/filters` still answer 200 from Postgres.

**E2E tests** cover the unauthenticated happy path: home page loads with activity cards, and the location filter correctly narrows results, even when requests answer out of order.

**CI:** GitHub Actions runs every test on every push and pull request to `main`: Jest first, then Playwright against the production build if Jest passes.

See [TESTING.md](marketplace-app/TESTING.md) for every test case, the test pyramid, the CI pipeline and how to run each suite.

---

## Project structure

The Next.js app lives in `marketplace-app/`; paths below are relative to it.

```
app/
  page.tsx                        # Home — activity grid, filters, map, favorites
  activity/[id]/page.tsx          # Activity detail — Server Component
  bookings/page.tsx               # My bookings — upcoming / past tabs
  checkout/[bookingId]/page.tsx   # Simulated payment page
  api/
    activities/                   # GET list (cached) + POST seed (admin-protected)
    activities/[id]/              # GET detail + POST book
    bookings/                     # GET list + DELETE cancel + PATCH modify
    checkout/                     # POST create payment session
    webhook/                      # POST confirm payment (atomic transaction)
    favorites/                    # GET / POST / DELETE
    filters/                      # GET distinct locations + categories (cached)
components/
  ActivityCard.tsx                # Card with favorite toggle
  ActivityDetailActions.tsx       # Booking panel (date, time slot, confirm)
  BookingCard.tsx                 # Booking card with modify / cancel actions
  FiltersBar.tsx                  # Category, location, sort selectors
  Header.tsx                      # Sticky nav with auth state
  Map.tsx                         # Leaflet map with activity markers
  Providers.tsx                   # SessionProvider wrapper
lib/
  booking-utils.ts                # Pure utility functions (unit tested)
  prisma.ts                       # Prisma singleton
  redis.ts                        # Upstash Redis client
__tests__/
  booking-utils.test.ts           # Jest unit tests: booking rules
  cache-fallback.test.ts          # Jest tests: Redis outage fallback
e2e-tests/
  home.spec.ts                    # Playwright E2E tests
```
