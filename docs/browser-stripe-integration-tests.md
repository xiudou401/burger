# Browser and Stripe Integration Verification

Verified locally on **15 December 2026**. These checks extend the separate
[MongoDB integration suite](mongodb-integration-tests.md), not replace it.
Environment: Node.js 22.6.0, MongoDB 7.0.11, Playwright 1.66.0 and
Google Chrome 158.0.8127.108 on macOS ARM64.

## Browser E2E

The independent `Browser E2E` job in [CI](../.github/workflows/ci.yml) runs the
two existing tests on pull requests and pushes to `main`. It installs the locked
Playwright Chromium browser with Linux dependencies and uses a temporary MongoDB
7.0.11 replica set plus local Express/Vite servers. No production secrets are
supplied. The job has a 20-minute timeout and retains failure logs and available
screenshots for seven days. Final open-page screenshots are captured before
teardown on a best-effort basis, including after test failures; a hard process
termination may prevent capture. Both browser tests passed in the
[18 December 2026 Linux run on main](https://github.com/xiudou401/burger/actions/runs/50288992003).
Stripe API checks are not run in CI.

Local recheck on 17 December 2026: both browser tests passed with installed
Chrome 159.0.8154.59 after fixing a StrictMode permission-guard revalidation
subscription that could leave the admin page stuck restoring its session.
Focused component tests cover successful and failed revalidation under
StrictMode. Staff navigation now uses the real Orders link, and teardown saves
final page screenshots before closing contexts. The separate Linux result is
recorded in the linked 18 December GitHub Actions run.

Prerequisites: repository dependencies, local `mongod`, and a Playwright browser.

```bash
cd backend
npx playwright install chromium
npm run test:e2e
```

On the verification machine (macOS 13 ARM64), Playwright's current bundled
Chromium was unsupported. The tests instead used installed Google Chrome in a
new, isolated headless profile:

```bash
PLAYWRIGHT_CHANNEL=chrome npm run test:e2e
```

The runner creates a temporary local MongoDB replica set. The suite seeds local
fixtures, starts the real Express API/Socket.IO server and Vite frontend, and
drives the application with Playwright. API responses, authentication and order
updates are not mocked; unrelated external asset requests are blocked. Temporary
services and database files are cleaned up afterwards. No production database,
OAuth provider, Stripe payment, email service or AI service is used.

**Result: 2 E2E tests passed.**

1. Search the real menu, add an item, open checkout with server-validated AUD
   totals, reload and confirm the cart is retained.
2. Log in as customer and staff through the UI, check the HttpOnly refresh
   cookie and session restoration, advance New -> Preparing -> Ready ->
   Completed, and verify customer rendering and stored state. The test observes
   a real `order:updated` WebSocket frame. During customer offline mode, staff
   changes the order to Ready while the customer still sees Preparing; restoring
   connectivity brings the page to Ready before final collection.

The fulfilment order starts as a deliberately seeded paid fixture: this does
not prove payment-to-kitchen delivery. Screenshots are written to ignored
`backend/test-results/e2e/` for cart, kitchen-ready and customer-completed views.
These are execution artifacts, not pixel-diff visual regression tests.

## Stripe Test-Mode Integration

Supply `STRIPE_TEST_SECRET_KEY` through a secure local environment, then run:

```bash
npm --prefix backend run test:stripe
```

The runner refuses missing keys and anything not starting with `sk_test_`
before starting a database. It does not automatically load a test key from
`.env`, use AWS secrets, or fall back to a live key. The verification run supplied
the existing local test key in memory without printing or committing it.

**Result: 3 tests passed.**

1. The production checkout service creates a real Stripe test-mode Session for
   the isolated cart. Reusing the same attempt returns the same order/Session;
   retrieval verifies AUD amount, metadata, reference and `livemode: false`.
2. The real local raw-body Webhook HTTP route rejects an invalid signature with
   HTTP 400 before recording an Event claim.
3. A real Stripe API call expires the test Session. A **locally generated,
   locally signed Event fixture** containing that Session is posted to the
   local route: the order becomes cancelled, the Event becomes processed, and
   duplicate delivery receives HTTP 200 with `duplicate: true`.

Known open Sessions created by the suite are expired during cleanup. No card
payment is submitted or confirmed. Test-mode Session records remain in the
Stripe account; the temporary local orders are removed with the database.

## Boundaries

- These automated suites do not perform hosted Checkout card-entry/paid completion.
  A separate [manual verification on 15 December 2026](stripe-checkout-e2e-2026-12-15.md)
  covers one hosted Sandbox payment, official notification and kitchen receipt.
- Locally signed fixtures do not prove Stripe-originated Webhook delivery,
  provider retry schedules, forwarding configuration or production endpoint setup.
- Browser E2E does not cover Google OAuth, Resend delivery, every permission,
  the full 30-second fallback interval, load or production AWS networking.
- The three suites are explicit local commands, not currently required CI jobs.
  The CI badge alone is not evidence that they ran.
- Original 9 MongoDB integration tests also passed after the runner was extended.
  Keep the 14 December unit-test counts separate from these dated results.
