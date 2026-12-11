# Sydney Burger (Burger Club)

Sydney Burger is an independently built full-stack restaurant ordering portfolio
project, branded Burger Club in the application. It
models a realistic local burger shop workflow: customers browse an AUD menu,
validate cart totals against the backend, pay with Stripe Checkout, and track
recent orders while staff manage orders and menu changes.

- **Live Demo (AWS):** [https://www.sydneyburger.com](https://www.sydneyburger.com)
- **Backend API (AWS):** [https://api.sydneyburger.com/api/health](https://api.sydneyburger.com/api/health)

> **Demo, not a trading business:** Stripe is in test mode. Analytics includes
> explicitly marked synthetic orders and simulated revenue, not commercial
> customers or sales. Staff and admin views require authorised access; local
> seed credentials are not published live-demo credentials.

## Project Walkthrough

1. **Customer:** browse the menu, build a cart, validate current prices, enter
   test-mode Checkout, and view order history.
2. **Staff:** manage orders through the kitchen workflow and maintain menu
   availability using role-based permissions.
3. **Admin:** inspect sales, product mix, payment outcomes and cancellations
   over 7 or 30 days, then generate an AI brief or ask a follow-up question.

The core engineering work connects these workflows: server-owned pricing,
payment reconciliation, session recovery, realtime updates, analytics and
bounded AI explanations. See the screenshots below for restricted admin views.

## Portfolio Highlights

- **Full-Stack Development:** Developed a restaurant ordering platform using
  React, TypeScript, Node.js, and MongoDB, integrating customer checkout, order
  tracking, kitchen workflows, and administrative analytics into one application.
- **Checkout Concurrency:** Engineered a recoverable Stripe Checkout workflow
  using persisted idempotency keys, MongoDB atomic conditional updates, claim
  tokens, and time-bound leases to coordinate concurrent Session creation and
  handle superseded checkouts without blindly cancelling unknown payments.
- **Payment Reliability:** Implemented signature-verified, idempotent Stripe
  webhook processing with atomic event claims, processing leases, and claim
  tokens. Periodic reconciliation recovers missed payment updates; paid-order
  updates and Outbox tasks commit in one MongoDB transaction, and a retryable
  worker handles downstream notifications with provider-bounded email deduplication.
- **Real-Time Operations:** Built authenticated Socket.IO rooms for kitchen
  staff and customers to receive order updates and trigger analytics refreshes,
  with HTTP polling fallback and reconnection-based data synchronisation.
- **Cart & UI Consistency:** Built version-aware cart validation with
  server-authoritative quotes and price-change review. Request deduplication,
  cancellation, and stale-response guards keep asynchronous results aligned
  with the current cart state.
- **AWS Deployment & CI/CD:** Automated testing, build validation, and AWS
  releases using GitHub Actions, Docker, and Amazon ECR. Independent deployment
  jobs publish the frontend to S3/CloudFront and the backend to ECS Fargate,
  with CI gates and per-service deployment baselines reducing manual release work.

## Checkout and Payment Flows

### Checkout Preparation

```mermaid
flowchart TD
  cart["Customer clicks Pay with Stripe"] --> quote["Validate or reuse current cart quote"]
  quote --> review{"Price change needs review?"}
  review -->|Yes| pause["Show updated quote; wait for customer"]
  review -->|No| attempt["Get persisted attempt key and superseded keys"]
  attempt --> old["Close superseded unpaid checkouts; stop if paid or unresolved"]
  old --> existing{"Order exists for this user and key?"}
  existing -->|Yes| resume["Check cart matches saved order snapshot"]
  existing -->|No| snapshot["Validate cart on backend; create pending order snapshot"]
  resume --> prepare{"Reusable saved Session?"}
  snapshot --> prepare
  prepare -->|Yes| open["Verify saved Session is open and unexpired"]
  open --> saved["Review saved quote if needed; redirect to Stripe"]
  prepare -->|No| lease["Conditionally claim Session creation lease"]
  lease --> stripe["Create or recover with stable Stripe idempotency key"]
  stripe --> verify["Persist association and verify current Session state"]
  verify --> saved
```

The database unique key handles concurrent order insertion; conditional claims
coordinate Session creation. Existing Sessions are checked with Stripe before
reuse. Checkout preparation does not itself confirm payment.

### Payment Confirmation and Recovery

```mermaid
flowchart TD
  stripe["Stripe webhook"] --> signature["Verify signature against raw body"]
  signature --> claim["Claim Event with lease and claim token"]
  claim --> state{"Claim result"}
  state -->|Already processed| duplicate["HTTP 200; no event reprocessing"]
  state -->|Active processing lease| busy["HTTP 409; allow later delivery retry"]
  state -->|Claimed payment completion| match["Validate paid Session against order"]
  reconcile["Periodic reconciliation queries Stripe"] --> match
  match --> transaction["MongoDB transaction: conditional paid update, pickup number, unique Outbox"]
  transaction --> committed["Commit; attempt realtime notification"]
  committed --> done["Webhook path: mark Event processed using token; HTTP 200"]
  transaction -->|Failure: rollback| retry["Webhook error / reconciliation retry"]
  transaction -.->|Committed task| outbox["Outbox worker claims notification task"]
  outbox --> notify["Realtime refresh and confirmation email"]
  notify -->|Success| processed["Mark Outbox processed using claim token"]
  notify -->|Failure| later["Record failure; retry when available"]
  later --> outbox
```

This diagram follows a normal payable order; already-paid orders can repair a
missing Outbox task, while exceptional payments require separate handling.
Reconciliation acts on orders independently of Webhook Event claims. Email
deduplication is bounded by the provider's idempotency window, not an unlimited
exactly-once guarantee. See the [Stripe design notes](docs/stripe-webhook-design.md)
for concurrency and recovery branches.

## Tech Stack

| Area     | Stack                                                                                 |
| -------- | ------------------------------------------------------------------------------------- |
| Frontend | React 19, TypeScript, React Router, CSS Modules, Vite, Socket.IO client               |
| Backend  | Node.js, Express, TypeScript, Mongoose, Zod                                           |
| Database | MongoDB                                                                               |
| Payments | Stripe Checkout, Stripe webhook signature verification                                |
| Auth     | Email/password, Google OAuth, JWT access tokens, HttpOnly refresh-cookie sessions     |
| AI/Ops   | OpenAI gpt-4o-mini, Zod response validation, deterministic fallback, AgentRun logging |
| Assets   | AWS S3 private origin, CloudFront menu image CDN                                      |
| Testing  | Jest, Vitest, React Testing Library, ts-jest                                          |
| Tooling  | Stripe CLI, npm scripts, GitHub Actions                                               |

## System Architecture

```text
React customer app
  |-- REST API: menu, cart validation, checkout, profile orders
  |-- Socket.IO: menu updates, customer order status updates
  v
Express API
  |-- Auth/RBAC: customer, staff, admin permissions
  |-- Order state machine: pending_payment -> confirmed -> preparing -> ready -> completed
  |-- Stripe webhook reconciliation
  |-- Outbox worker for paid-order email and realtime notifications
  |-- MongoDB aggregation for dashboard analytics
  |-- AI operations insight agent over verified backend data
  |-- S3 presigned uploads and CloudFront image URLs
  v
MongoDB Atlas
  |-- menu items
  |-- order snapshots
  |-- users, sessions, staff invites
  |-- audit logs and agent runs
  |-- webhook claims and outbox events

Stripe Checkout -> signed webhook -> Express -> MongoDB -> outbox worker -> email / Socket.IO
Staff Kitchen Board -> status update -> Express -> MongoDB -> customer/admin events
```

## Core Features

- Sydney-local restaurant ordering experience with AUD pricing.
- Categorized infinite-scroll menu feed with search, availability states,
  pagination, realtime menu versions, and polling fallback.
- Realistic restaurant menu coverage across burgers, sides, drinks, desserts,
  and combos, including featured and sold-out availability states.
- Menu images stored as CloudFront URLs backed by private S3 objects.
- Backend cart validation so checkout totals are calculated server-side before
  order creation.
- Cart validation reads the menu version and product data in one MongoDB
  snapshot transaction, preventing a quote from mixing an old version with
  concurrently updated prices or availability.
- Stripe Checkout flow with signed webhook handling and order-snapshot line
  items.
- Payment lifecycle updates for success, failed, cancelled, and repeated webhook events.
- Checkout recovery across reloads using per-user persisted idempotency keys;
  changed carts send previous attempt keys so the backend can close older
  unpaid Stripe Sessions before preparing a replacement.
- Order history and payment-return handling that treats Stripe webhooks as the
  source of payment truth.
- Authenticated WebSocket admin events for order and menu changes, allowing the
  staff dashboard to refresh without manual reloads.
- Realtime kitchen board with New, Preparing, and Ready queues, plus a separate
  order history view for completed, cancelled, and awaiting-payment orders.
- Customer authentication with Google OAuth and refresh-token recovery.
- Production security headers, API rate limiting, and stricter authentication
  throttling.
- Staff/admin order console and menu management, including category and
  availability updates.
- Staff invitation flow with token validation.
- Email workflows for verification, reset password, and order confirmation.
- AI daily brief, analytics alerts, alert investigation, admin chat, and
  read-only analytics tools for evidence-grounded operational recommendations.
- Seed scripts for local menu and demo users.

## Frontend Highlights

- In-memory access token storage, with refresh tokens kept out of JavaScript in
  HttpOnly cookies.
- API wrapper compatible with refresh-cookie sessions, CSRF headers, request
  timeouts, retry handling, and automatic refresh-and-retry on eligible `401`
  responses.
- Single-flight refresh logic so concurrent expired requests share one refresh
  request instead of racing the rotated refresh token.
- Debounced background cart quote refreshes that keep displayed totals aligned
  with backend-calculated AUD cents.
- Explicit user-action quote validation before checkout, with menu-version
  conflict handling and price-change notices.
- Local cart persistence so customers can leave and return without losing their
  basket.
- Checkout reuses a valid cart quote and refreshes it when necessary. Price
  changes pause payment for review; restored checkouts retain their original
  order snapshot and require review if it differs from the displayed quote.
- Confirmed payments clear only the matching saved checkout and unchanged cart,
  preserving newer carts and attempts. An older paid checkout is acknowledged
  on its order page before the customer continues with their current cart.
- Role-aware customer/admin routing and auth state managed through a dedicated
  auth provider.

## Admin Order Console

- **Kitchen:** touch-friendly New, Preparing, and Ready queues, ordered oldest
  first. Staff advance orders with Start preparing, Mark ready, and Complete
  order. Status updates validate the current order version to prevent stale
  actions from overwriting another staff member's changes.
- **Order history:** defaults to completed orders placed today in the Sydney
  store timezone. A compact toolbar combines separate Completed, Cancelled,
  and Awaiting payment filters with an expandable date range.
  Historical results are grouped by placement date; older results load on demand.
- **Order search:** accepts the six-character order reference or a full
  24-character order ID, not the short daily pickup number. Searches cover all statuses and dates, independently
  of the history filters. Clearing search restores the selected view and date
  range. The shared Find order field sits above Kitchen and Order history;
  submitted searches show a separate all-status results view.
- **Payment review:** awaiting-payment records remain outside the kitchen
  queues. Payment warnings surface records needing investigation rather than
  treating every old unpaid order as safe to cancel.

## Admin Analytics Foundation

The admin dashboard includes deterministic analytics over saved order records.
`GET /api/admin/dashboard/analytics?range=7d` uses MongoDB aggregation to
calculate revenue, order counts, average order value, category sales, top
items, lower-selling items, and payment status counts. These metrics are
computed by the backend rather than the AI layer, giving future admin AI
insights a verified data foundation to explain.

Analytics uses the restaurant's `Australia/Sydney` business day for today
metrics. Revenue, paid order counts, category sales, and item sales are
attributed by `payment.paidAt`, while order-count and payment-status funnel
metrics remain based on order creation time. Order item snapshots include
`categoryAtPurchase` so historical category reporting is not affected by later
menu edits, and lower-selling items include current menu items with zero sales.
The dashboard also tracks attachment rates such as burger orders with sides or
drinks, using item category snapshots instead of current menu category lookup.

The dashboard also exposes deterministic analytics alerts for high cancellation
rate, low paid-order rate, and revenue drops versus the previous period. Order
events can trigger `analytics:alert` over the authenticated admin WebSocket
channel so staff can see operational risks without refreshing the page.
Admins can then investigate an alert with the AI insight agent, which reloads
trusted analytics and active alert context before generating an evidence-based
recommendation. Follow-up questions reuse the same grounded alert investigation
endpoint instead of relying on unbounded chat memory. When a manager asks to see
orders by status, the agent can call a restricted `getOrders` tool that returns
only operational order evidence, not customer private data.

The daily brief is productized for a restaurant owner rather than exposed as a
generic model response. The backend combines deterministic daily metrics,
active alerts, and model output into a structured `dailyBrief` payload with a
headline, priority, focus areas, and next checks. This lets the dashboard show
what deserves attention today without asking the owner to interpret raw charts.

Local demos can run `ALLOW_DEMO_ORDER_SEED=true npm run seed:demo-orders`
after seeding users and menu items to create realistic 30-day order history
for the analytics dashboard. The script replaces only orders whose
`checkoutIdempotencyKey` starts with `demo-order-`. Existing older order
records can be snapshot-backfilled by adding
`BACKFILL_EXISTING_ORDER_SNAPSHOTS=true`, which fills missing
`categoryAtPurchase`, `payment.paidAt`, `cancellationReason`, and
`cancelledAt` fields from existing order and menu data.

The `Refresh Demo Orders` workflow appends 12-24 randomized synthetic orders
around 09:00 Sydney time each day, including three kitchen samples (New,
Preparing, and Ready) and completed/cancelled samples. Earlier orders are
retained; this daily task never deletes or replaces them.
Two UTC schedules and a Sydney-hour guard handle daylight saving; GitHub
Actions scheduling can be delayed. Scheduled workflows must be on `main`.
The workflow requires the production `MONGO_URI` secret and an existing disabled
`customer@burgerclub.test` account. Manual runs default to a dry run.

`ALLOW_DEMO_ORDER_SEED=true npm run seed:demo-month -- --daily --apply`
performs the same append. A transaction checks the dedicated account's
`demo-daily-v1-YYYY-MM-DD-` keys before inserting, so rerunning for the same
Sydney date does not append another random batch. Daily mode rejects
`--replace`. The separate manual historical replacement mode remains explicit
and is not used by the scheduled task. No Stripe payments, emails, or realtime
events are triggered; refresh an already-open console to see new data. Synthetic sales affect
the demo analytics and must not be interpreted as commercial revenue.

## Realtime Operations Flow

The backend also starts a Stripe reconciliation worker when a Stripe secret
key is configured. It runs immediately and every five minutes, checking up to
25 known-Session orders and up to 25 incomplete creations per tick with a rotating
ID cursor. Pending checkouts at least 15
minutes old are checked against Stripe: paid sessions use the existing order,
amount and currency validation; expired unpaid sessions are cancelled.
Open sessions and failed lookups are not cancelled. Demo checkout attempts
are excluded from automatic creation recovery. Missing Session IDs and stale
creation locks use the same 23-hour retry window as the request path; missing
keys, malformed records or older attempts are marked for review. Temporary
unknown outcomes retain their creation tokens and reconciliation retry marker.
Administrators cannot cancel a pending Stripe checkout by changing only its
local order status; the external checkout must be reconciled/closed first.
An already-cancelled superseded checkout without a saved `cs_` Session ID
blocks replacement through the normal checkout state check without adding a
review flag or clearing the current payment attempt. It never replays Session creation, even inside the recovery
window. Already-cancelled orders with a known Session ID are still checked
against Stripe and closed when possible. A confirmed expired Session clears
only the unknown-session review marker. Automatic creation recovery is reserved
for pending-payment orders, using a 23-hour window based on order creation
time and the original idempotency key. Stripe retains those keys for at least
24 hours. The recovery token is not discarded on an unknown outcome.
Existing `cs_` Session IDs are never replaced by creation claims, including
after card-payment failures. Creation responses are followed by a fresh Stripe
lookup before returning a payment URL. Only definite provider validation
rejections clear creation claims; network errors and persistence failures do not.
Both Webhook and reconciliation payment confirmation update the order and
ensure its unique Outbox task in one MongoDB transaction. An enqueue or commit
failure leaves neither change committed; realtime notifications run only after
commit. Already-paid historical orders can still have missing tasks repaired.
A persistent retry marker also keeps interrupted reconciliation eligible.
This worker only runs while the backend process is running;
it supplements Webhooks rather than replacing them.

New payable Stripe orders receive a persisted pickup number when payment is
confirmed. Numbers start at 101 for each Sydney calendar payment day and keep
increasing without wrapping at 999. Counter increments, the paid order and its
Outbox task commit in the same transaction; repeated notifications retain the
original number. A unique `(pickupDay, pickupNumber)` index prevents collisions.
Kitchen tickets emphasize the short pickup number and elapsed wait time;
today's tickets omit the placement date, while tickets from other days show it.
Order details and confirmation emails include the pickup number and day.
The original six-character reference remains available for cross-date
search and support. Daily synthetic batches also allocate numbers from this
counter for paid orders in the same insertion transaction, without Stripe calls
or email tasks. Re-running an existing day's batch consumes no extra numbers.
Historical and previously seeded orders without a pickup number continue
displaying their original reference; no automatic backfill is performed.

Order confirmation emails use a stable Resend `Idempotency-Key` derived from
the order ID. Worker retries reuse that key, the original order snapshot, a
fixed confirmation status, and an explicit Sydney timestamp. This reduces
duplicate email sends if the provider accepts a message before the worker
persists completion. [Resend retains idempotency keys for 24 hours](https://resend.com/docs/dashboard/emails/idempotency-keys),
so this is not an unlimited exactly-once delivery guarantee. Changing the
recipient, template, or sender during retries can also produce a provider
payload-conflict error; failures remain retryable rather than using a new key.

The backend exposes Socket.IO channels for public menu subscribers,
authenticated customers, and authenticated staff/admin users. Realtime events
use small payloads such as `order:paid`, `order:updated`, `order:cancelled`,
`menu:updated`, and `analytics:alert`.

```text
Customer checkout
  -> Stripe Checkout
  -> signed Stripe webhook
  -> backend commits confirmed / paid and its order.paid outbox task atomically
  -> backend attempts order:paid notification after commit, independently of email
  -> worker retries the notification, then sends the confirmation email
  -> admins and the order owner's user room receive the update
  -> Kitchen Board updates and customer order page updates

Staff Kitchen Board
  -> Start preparing / Mark ready / Complete order
  -> backend validates the order state transition and version
  -> MongoDB order is updated
  -> order:updated emitted to admins and the customer

Admin disables customer
  -> user status becomes disabled
  -> active sockets in user:<id> are disconnected
```

Customer order details refetch on realtime order events and reconnect, and use
30-second fallback polling while disconnected. Superseded requests and payment
confirmation waits are cancelled so stale responses cannot replace newer data.

The Kitchen Board, customer order details, and aggregate admin dashboard use
realtime events to trigger REST refreshes so MongoDB and backend analytics
remain the source of truth. Admin Orders and Admin Dashboard fall back to
30-second polling only when the authenticated realtime connection disconnects
or cannot be established. Public menu clients keep the same behavior for menu
version changes.

### Order Synchronisation and Connection Recovery

```mermaid
sequenceDiagram
  participant Staff as Kitchen staff
  participant API as Express REST API
  participant DB as MongoDB
  participant IO as Socket.IO server
  participant Kitchen as Connected kitchen pages
  participant Customer as Order owner's details page

  Note over IO,Customer: Authenticated connections join permitted backoffice / user rooms
  Staff->>API: Mark ready with current order version
  API->>DB: Conditional update after permission and transition checks
  DB-->>API: Updated order and version
  API->>IO: Emit order:updated with order ID, version and status
  IO-->>Kitchen: Notify backoffice room
  IO-->>Customer: Notify order owner's user room
  API-->>Staff: Updated order response
  Kitchen->>API: Debounced REST refresh of kitchen queue
  Customer->>API: Refetch matching order details
  API->>DB: Read authoritative records
  DB-->>API: Latest data
  API-->>Kitchen: Updated queue
  API-->>Customer: Updated order

  opt Customer Socket.IO connection is unavailable
    loop Every 30 seconds after the previous poll completes
      Customer->>API: HTTP fallback refresh
      API-->>Customer: Latest order or request error
    end
    Note over IO,Customer: Socket.IO reconnects successfully
    Customer->>Customer: Stop polling and cancel its active request
    Customer->>API: Immediately refetch latest order
    API-->>Customer: Current state, including updates missed while disconnected
  end
```

Socket.IO carries change notifications, not a durable event replay. Kitchen and
customer details reload authoritative REST data instead of trusting event arrival
order. The admin dashboard also refreshes on relevant events; history/search
views show an updates indicator rather than automatically replacing results.
Kitchen and dashboard use their own disconnected polling and reconnect refresh
paths. A version conflict rejects a stale staff action rather than overwriting
another staff member's update. If HTTP is also unreachable, polling cannot
recover data until connectivity returns.

## AI Operations Insight Agent

The admin dashboard includes an AI operations insight agent that turns verified
analytics into operational attention, not unbounded chat. The backend first
computes metrics with MongoDB aggregation, detects active alerts, and exposes
restricted read-only tools such as `getPaymentStats`, `getItemPerformance`,
`getOrders`, and `getAttachmentRates`. The model can then explain what
happened, cite the evidence, describe a likely explanation only when the data
supports it, and recommend what the manager should check next.

Tool selection is application-controlled, not an unrestricted model-driven
agent loop. The backend calculates the metrics; the model explains them. A
recorded model name and tool list make the execution inspectable, but do not
by themselves prove every generated explanation is correct.

```text
Orders in MongoDB
  -> deterministic aggregation tools
  -> analytics summary and active alerts
  -> selected read-only tools
  -> AI insight agent
  -> evidence-grounded operational attention cards
  -> productized daily brief or alert investigation
  -> follow-up alert, order, item, payment, and attachment-rate checks
  -> AgentRun logging for model, tool, latency, status, and cost estimate
```

Cancellation alert investigation uses a bounded V2 workflow. It always starts
with the analytics summary and cancelled order evidence, builds a cancellation
breakdown, then records a `branchDecision` before selecting the next focused
tool: payment outcome check, item/category concentration check, time-window
check, or insufficient-signal. This keeps the agent explainable and prevents an
unbounded autonomous loop.

Each insight run is recorded in an `AgentRun` document with the agent name,
prompt, selected backend tools, latency, status, and optional cost estimate.
The agent is intentionally constrained: it may recommend checks, but it does
not automatically change menu items, prices, payments, refunds, or orders. If
`OPENAI_API_KEY` is not configured, deterministic fallback insights still use
the same verified analytics and run logging, so the demo remains usable without
external AI spend.

## Live Demo Notes

- Stripe runs in test mode and does not create real charges.
- Google sign-in and session persistence after refresh were manually verified
  on the official www/api domains.
- On 28 October 2026, 392 marked synthetic orders were added for the preceding
  30 complete Sydney dates. All 84 pre-existing orders were preserved; repeat
  application inserted and modified nothing. See the
  [dataset record](docs/demo-month-dataset-2026-10-28.md) for its boundaries.
- AI monthly analysis, daily briefs and an admin follow-up were verified using
  `gpt-4o-mini`. These demonstrate analysis of a portfolio dataset, not real
  business performance or proven causes of customer behaviour.
- Full signed Stripe Checkout-to-order reconciliation, email delivery and
  authenticated realtime notification flows were not reverified in the latest
  production check. Unit tests are not a substitute for those integration checks.
- One live AI brief exceeded the four-card response limit and was rejected by
  schema validation; a retry succeeded. Tighter provider output constraints
  remain a known reliability improvement, not a completed fix.

## Verification Snapshot

The backend suite passed 240 tests across 44 suites on 28 October 2026, including
six tests for the deterministic monthly dataset. Backend type checking, lint
and formatting checks passed. Unit tests explicitly disable the real AI key.

AWS ECS revision 108 completed a stable rollout and the official API health
endpoint returned HTTP 200. The API key is injected from AWS Secrets Manager,
not embedded in the frontend or plaintext task-definition environment.
See the [production check record](docs/production-check-2026-10-28.md) for
verified results and outstanding integration checks.

## Screenshots

| Storefront menu                               | Login                                       | Admin dashboard                                          |
| --------------------------------------------- | ------------------------------------------- | -------------------------------------------------------- |
| ![Storefront menu](docs/screenshots/home.png) | ![Login screen](docs/screenshots/login.png) | ![Admin dashboard](docs/screenshots/admin-dashboard.png) |

![Admin menu management](docs/screenshots/admin-menu.png)

### Orders Console

Historical responsive views, captured on 12 November 2026 using the demo dataset.
These screenshots predate the compact pickup-number tickets and separate global
order search. Kitchen separates New, Preparing, and Ready queues; order history
provides status filters and Sydney placement-date ranges.

<details>
<summary>Kitchen queue (responsive view)</summary>

![Kitchen queue with order actions](docs/screenshots/admin-orders.jpg)

</details>

<details>
<summary>Order history and filters (responsive view)</summary>

![Order history with search, status and date filters](docs/screenshots/admin-order-history.jpg)

</details>

### AI Operations Follow-Up

Actual admin result over synthetic orders: model, selected tools, latency and
metric-backed attention cards. Recommendations remain hypotheses to check,
not proof of a checkout or payment-system defect.

![AI operations follow-up showing gpt-4o-mini, payment and order tools, and cancellation evidence](docs/screenshots/ai-operations-insights.png)

## Local Setup

### 1. Install dependencies

Run these commands from the repository root. Node.js 22 and a running local
MongoDB replica set or MongoDB Atlas connection are required. Menu mutations
and menu-version increments commit in one transaction; standalone MongoDB
without transaction support is not supported for menu management.

```bash
npm --prefix shared ci
npm --prefix shared run build
npm --prefix backend ci
npm --prefix frontend ci
```

### 2. Configure environment variables

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

Update `backend/.env` with your MongoDB URI and a `JWT_SECRET` containing at
least 32 characters. Add Stripe test keys when testing the payment flow.
The examples use `http://localhost:5173` for the frontend and
`http://localhost:5001` for the API. Keep `FRONTEND_URL`, `TRUSTED_ORIGINS`, and
Stripe return URLs aligned with the frontend origin; `VITE_API_URL` should be
the backend origin without `/api`.

For local Stripe webhooks, run this in a separate terminal:

```bash
stripe listen --forward-to localhost:5001/api/stripe/webhook
```

Copy the printed `whsec_...` value into `STRIPE_WEBHOOK_SECRET`, then restart
the backend.

### 3. Seed local data

```bash
cd backend
npm run seed:meals
npm run seed:demo-users
ALLOW_DEMO_ORDER_SEED=true npm run seed:demo-orders
```

### 4. Run the app

Terminal 1:

```bash
cd backend
npm run dev
```

Terminal 2:

```bash
cd frontend
npm start
```

Open [http://localhost:5173](http://localhost:5173).

## Environment Configuration

Use [`backend/.env.example`](backend/.env.example) as the source of truth for
backend configuration. Local development requires `MONGO_URI` and a
`JWT_SECRET` with at least 32 characters. Backend URL settings have local
defaults and can be overridden when needed.

Stripe Checkout requires `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`.
Google sign-in requires `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Email
delivery through Resend is optional.

Menu images are stored in AWS S3 and served through CloudFront. The backend uses
S3 presigned URLs for admin image uploads when `AWS_REGION` and
`S3_MENU_IMAGES_BUCKET` are set, then stores a CloudFront image URL in MongoDB.
`S3_MENU_IMAGES_PUBLIC_BASE_URL` can override the default CloudFront domain,
for example when moving to a custom CDN domain.

The frontend should set `VITE_API_URL` to the backend origin, for example
`https://api.sydneyburger.com`, when WebSocket admin events are enabled.
REST requests can still be routed through relative `/api` rewrites, but the
Socket.IO client needs a stable backend origin for the realtime connection.

## AWS Deployment

The live demo uses AWS. The deployment is documented
in [`docs/aws-deployment.md`](docs/aws-deployment.md), with the frontend
to S3 + CloudFront and the backend to ECS Fargate through ECR and an Application
Load Balancer.

The `Deploy AWS` GitHub Actions workflow automatically selects changed services
after the push-triggered `CI` workflow succeeds on the latest `main` commit.
It compares each service with its own last recorded deployed commit. Frontend
and backend jobs run independently in parallel; only backend deployment waits
for ECS stability. Shared changes deploy both services. Documentation/test-only
changes skip deployment when both baselines are available. Failed CI and
superseded automatic releases do not deploy. Missing or expired deployment
records conservatively trigger deployment, including the first optimized run.
The manual entry point on `main` still supports `frontend` (default), `backend`,
or `both`, and requires successful CI for the selected commit.
Frontend deployment uploads `frontend/dist` to S3 and
invalidates CloudFront. Backend deployment pushes a Docker image to ECR and
updates an existing ECS service and task definition. Provision the required
AWS resources separately; this workflow does not create an ALB, VPC, or ECS
service. Running ECS tasks and an ALB incur costs independently of workflow runs.

## Technical Design Docs

The project includes design notes for the main engineering decisions:

- [`docs/architecture.md`](docs/architecture.md) explains the frontend/backend
  structure, permission model, data integrity rules, and observability approach.
- [`docs/auth-design.md`](docs/auth-design.md) covers refresh-token rotation,
  OAuth state handling, email verification, and permission-based access.
- [`docs/order-state-machine.md`](docs/order-state-machine.md) documents order
  transitions, permission rules, optimistic concurrency, and failure cases.
- [`docs/stripe-webhook-design.md`](docs/stripe-webhook-design.md) explains
  webhook signature verification, idempotency, payment matching, and late event
  handling.
- [`docs/deployment.md`](docs/deployment.md) summarizes the production topology,
  domains, environment variables, webhooks, and operational checks.

## Test Commands

```bash
cd backend
npm run lint
npm run typecheck
npm run format:check
npm test
npm run build

cd ../frontend
npm run lint
npm run typecheck
npm run format:check
npm test
npm run build
```

Run `npm run format` in either project to format its source files, or
`npm run format:check` to check formatting without changing files.

## Architecture

```mermaid
flowchart TD
  user["Customer / Staff / Admin"] --> frontend["React frontend<br/>S3 + CloudFront"]
  frontend -->|"/api and /socket.io requests via ALB"| api["Express API<br/>ECS Fargate"]
  api --> mongo["MongoDB Atlas"]
  api --> stripe["Stripe Checkout<br/>+ Webhooks"]
  api --> resend["Resend Email"]
  api --> google["Google OAuth"]
  api --> s3Images["AWS S3<br/>private menu image origin"]
  cloudfront["CloudFront CDN<br/>menu images"] --> s3Images
  frontend -->|menu image URLs| cloudfront

  github["GitHub Actions<br/>AWS deploy"] --> aws["AWS S3 + CloudFront<br/>ECR + ECS Fargate"]
```

The frontend is split around pages, domain stores, API clients, and reusable UI
components. Cart state lives in a dedicated cart provider, while silent quote
refreshes, user-triggered quote validation, and menu-version polling are handled
through cart-specific hooks. Profile and auth pages keep request orchestration
inside page hooks so UI components stay focused on rendering.

The backend follows a route-controller-service-repository shape. Controllers
handle HTTP input and status codes, services own business rules, repositories
wrap MongoDB access, and Zod schemas validate request bodies. Stripe webhooks are
mounted before JSON parsing with `express.raw()` so signature verification uses
the original request body.

The backend applies Helmet security headers, limits JSON request bodies to
100 KB, and rate-limits the general API. Login and verification attempts use a
stricter limiter, while higher-cost actions such as signup, password recovery,
and email verification use the strictest limiter. Stripe webhooks remain outside
the general limiter so valid provider retries are not blocked.

Payment truth comes from Stripe webhooks, not the frontend success redirect. The
frontend payment-return page validates the returned order id format and only
routes the user to the relevant order page; order status is read back from the
backend.

Menu images are stored as CloudFront HTTPS URLs on each menu item. S3 keeps the
original image objects, CloudFront serves public image traffic, and the React
frontend renders the URL returned by the backend. The ECS API signs uploads and
never stores image files on its local filesystem. Menu image source backups live
in `docs/assets/menu-image-originals`; they are outside `frontend/public` and
are not included in the frontend build.

All monetary values are stored and transferred as integer AUD cents
(`priceCents`, `subtotalCents`, and `totalCents`). Stripe receives
the validated integer `priceCents` value directly as its minor-unit amount.

## Local Demo Accounts

For local development only, run `npm run seed:demo-users` in `backend` first.
The seed refuses to run in production. These credentials do not grant access
to the deployed admin console; do not enable predictable seed passwords in a
public environment. Live administrator access is managed separately.

| Role     | Email                      | Password      |
| -------- | -------------------------- | ------------- |
| Customer | `customer@burgerclub.test` | `Burger#2026` |
| Admin    | `admin@burgerclub.test`    | `Burger#2026` |

## Stripe Test Card

Use Stripe test mode card `4242 4242 4242 4242` with any future expiry date and
any three-digit CVC.
