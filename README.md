# Sydney Burger (Burger Club)

[![CI](https://github.com/xiudou401/burger/actions/workflows/ci.yml/badge.svg?branch=main&event=push)](https://github.com/xiudou401/burger/actions/workflows/ci.yml?query=branch%3Amain+event%3Apush)

Sydney Burger is an independently built full-stack restaurant ordering portfolio
project, branded Burger Club in the application. It
models a realistic local burger shop workflow: customers browse an AUD menu,
validate cart totals against the backend, pay with Stripe Checkout, and track
recent orders while staff manage orders and menu changes.

- **Live Demo (AWS):** [https://www.sydneyburger.com](https://www.sydneyburger.com)
- **Backend API (AWS):** [https://api.sydneyburger.com/api/health](https://api.sydneyburger.com/api/health)

**587 automated tests and integration checks passed** - 573 baseline tests,
9 real MongoDB integration tests, 2 browser E2E tests, and 3 Stripe integration
checks. Verified locally on 14-15 December 2026.

The AWS-hosted Stripe Sandbox Checkout-to-kitchen flow was also manually verified.
[Testing and verification details](#testing-and-verification).

> **Demo, not a trading business:** Stripe is in test mode. Analytics includes
> explicitly marked synthetic orders and simulated revenue, not commercial
> customers or sales. Staff and admin views require authorised access; local
> seed credentials are not published live-demo credentials.

![Sydney Burger storefront with menu search, categories, AUD prices and cart controls](docs/screenshots/home.png)

[Kitchen Board](docs/screenshots/kitchen-board.jpg) ·
[Order History](docs/screenshots/admin-order-history.jpg) ·
[Admin & AI Brief](docs/screenshots/ai-daily-brief.jpg)

## Contents

- [Project Walkthrough](#project-walkthrough)
- [Portfolio Highlights](#portfolio-highlights)
- [Engineering Challenges](#engineering-challenges)
- [Checkout and Payment Flows](#checkout-and-payment-flows)
- [Tech Stack](#tech-stack)
- [System Architecture](#system-architecture)
- [Core Features](#core-features)
- [Frontend Highlights](#frontend-highlights)
- [Admin Order Console](#admin-order-console)
- [Admin Analytics Foundation](#admin-analytics-foundation)
- [Payment Reliability](#payment-reliability)
- [Realtime Operations](#realtime-operations)
- [AI Operations Insight Agent](#ai-operations-insight-agent)
- [Testing and Verification](#testing-and-verification)
- [Screenshots](#screenshots)
- [Local Setup](#local-setup)
- [Environment Configuration](#environment-configuration)
- [AWS Deployment](#aws-deployment)
- [Technical Design Docs](#technical-design-docs)
- [Test Commands](#test-commands)
- [Local Demo Accounts](#local-demo-accounts)
- [Stripe Test Card](#stripe-test-card)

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
- **AI Operations Intelligence:** Built an evidence-grounded AI analytics
  assistant using deterministic MongoDB aggregations, bounded read-only tools,
  structured output validation, fallback logic, and execution logging.

## Engineering Challenges

| Problem                                                 | Approach                                                                                         | Design / automated evidence                                                                                                                              |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Concurrent or interrupted checkout preparation          | Persisted keys, conditional creation claims, leases and bounded Session recovery                 | [Design](docs/stripe-webhook-design.md#checkout-concurrency-and-recovery) / [service tests](backend/src/services/order.service.test.ts)                  |
| Duplicate Webhooks or missed payment updates            | Token-scoped event claims and periodic order reconciliation                                      | [Design](docs/stripe-webhook-design.md#idempotency) / [claim tests](backend/src/repositories/stripe-webhook-event.repository.test.ts)                    |
| Payment updates and notification tasks diverge          | Commit paid order, pickup number and unique Outbox task together; retry notifications separately | [Design](docs/stripe-webhook-design.md#reconciliation-and-session-recovery) / [Outbox tests](backend/src/repositories/outbox-event.repository.test.ts)   |
| Async UI results no longer match user intent            | Request cancellation, stale-response guards, menu deduplication and single-flight auth refresh   | [Menu tests](frontend/src/hooks/useInfiniteMenuItems.test.tsx) / [refresh tests](frontend/src/api/request.test.ts)                                       |
| Staff overwrite another employee's order change         | Version-checked conditional updates and explicit conflict handling                               | [State machine](docs/order-state-machine.md) / [service tests](backend/src/services/order.service.test.ts)                                               |
| Socket disconnects hide newer order state               | REST refresh on events/reconnect and disconnected polling                                        | [Flow](#order-synchronisation-and-connection-recovery) / [customer page tests](frontend/src/pages/hooks/useOrderDetailsPage.test.tsx)                    |
| Menu prices change during cart validation               | MongoDB snapshot transaction, version-aware quotes and explicit price-change review              | [Snapshot tests](backend/src/services/cart.service.test.ts) / [quote validation tests](frontend/src/store/cart/hooks/useQuoteValidationRequest.test.tsx) |
| AI-generated insights may be unreliable                 | Deterministic analytics, bounded read-only tools, Zod validation and fallback                    | [AI design](#ai-operations-insight-agent) / [insight tests](backend/src/services/admin-insight.service.test.ts)                                          |
| Unnecessary service deployments and superseded releases | Per-service deployment baselines, independent jobs, CI gates and stale-release protection        | [AWS deployment design](docs/aws-deployment.md) / [deployment-planner tests](.github/scripts/deployment-targets.test.mjs)                                |

The linked tests exercise specific cases, often with mocked dependencies.
[Real MongoDB integration tests](docs/mongodb-integration-tests.md) additionally
verify database uniqueness, claim races, token fencing and transaction rollback.
See
the [verification record](docs/verification-2026-12-14.md#reliability-evidence-in-the-existing-suite)
for evidence boundaries; this table does not claim live concurrency benchmarks
or exactly-once external delivery.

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
  lease --> claimed{"Claim acquired?"}
  claimed -->|Yes| stripe["Create or recover with stable Stripe idempotency key"]
  claimed -->|No| reread["Reload order; check for a reusable Session"]
  reread --> recovered{"Reusable Session found?"}
  recovered -->|Yes| open
  recovered -->|No| blocked["Return preparing, ended, paid or unavailable state"]
  stripe --> verify["Persist association and verify current Session state"]
  verify --> saved
```

The database unique key handles concurrent order insertion; conditional claims
coordinate Session creation. Existing Sessions are checked with Stripe before
reuse. Checkout preparation does not itself confirm payment.

### Payment Confirmation and Recovery

```mermaid
flowchart TD
  stripe["Stripe checkout.session.completed webhook"] --> signature["Verify signature against raw body"]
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

This diagram follows payment completion for a normal payable order, not expired
Session or failed PaymentIntent events. Already-paid orders can repair a
missing Outbox task, while exceptional payments require separate handling.
Reconciliation acts on orders independently of Webhook Event claims. Email
deduplication is bounded by the provider's idempotency window, not an unlimited
exactly-once guarantee. See the [Stripe design notes](docs/stripe-webhook-design.md)
for concurrency and recovery branches.

## Tech Stack

| Area                        | Stack                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------- |
| Frontend                    | React 19, TypeScript, React Router, CSS Modules, Vite, Socket.IO client               |
| Backend                     | Node.js, Express, TypeScript, Mongoose, Zod                                           |
| Database                    | MongoDB                                                                               |
| Payments                    | Stripe Checkout, Stripe webhook signature verification                                |
| Auth                        | Email/password, Google OAuth, JWT access tokens, HttpOnly refresh-cookie sessions     |
| AI/Ops                      | OpenAI gpt-4o-mini, Zod response validation, deterministic fallback, AgentRun logging |
| Assets                      | AWS S3 private origin, CloudFront menu image CDN                                      |
| Unit & Component Testing    | Jest, Vitest, React Testing Library                                                   |
| Integration & E2E Testing   | Playwright, MongoDB replica-set integration tests, Stripe test-mode API checks        |
| Infrastructure & Deployment | AWS ECS Fargate, ECR, ALB, S3, CloudFront, Docker, GitHub Actions                     |
| Tooling                     | Stripe CLI, npm scripts                                                               |

## System Architecture

```mermaid
flowchart TD
  user["Customer / Staff / Admin"] --> frontend["React frontend<br/>S3 + CloudFront"]
  frontend -->|"REST and Socket.IO via CloudFront / ALB"| api
  subgraph backend["Node.js backend - same ECS task / process"]
    api["Express API + Socket.IO"]
    reconciliation["Reconciliation Worker"]
    outbox["Outbox Worker"]
    agent["AI Insight Agent<br/>bounded tools / validation / fallback"]
    analytics["Deterministic analytics tools"]
    api -->|Insight requests| agent
    agent --> analytics
  end
  api --> mongo["MongoDB Atlas"]
  api --> stripe["Stripe Checkout"]
  stripe -->|Signed webhooks| api
  reconciliation -->|Query Sessions| stripe
  reconciliation -->|Recover payment state / enqueue tasks| mongo
  outbox -->|Claim / complete tasks| mongo
  outbox -->|Confirmation email| resend["Resend Email"]
  outbox -->|Order notifications| api
  api -->|Auth emails| resend
  analytics -->|Read aggregates| mongo
  agent -->|Grounded prompts / structured output| openai["OpenAI API"]
  agent -->|Execution logs| mongo
  api --> google["Google OAuth"]
  api -->|Presigned uploads| s3Images["Private S3 menu images"]
  frontend -->|Image URLs| cdn["CloudFront image CDN"]
  cdn --> s3Images
  github["GitHub Actions"] -->|Frontend release| frontend
  github -->|Docker / ECR release| api
```

Workers and the AI agent are backend modules, not independently deployed
microservices. Both workers run only while the backend process is running;
the agent's tools are read-only and model output is validated before use.

The frontend separates UI components, page hooks, API clients, and auth/cart
providers. The backend separates routes, controllers, services, repositories,
and Zod validation. MongoDB remains authoritative for prices, permissions and
order state; all monetary values use integer AUD cents. See the
[architecture design](docs/architecture.md) for layering, security and tradeoffs.

## Core Features

### Customer

- Browse and search burgers, sides, drinks, desserts and combos, with AUD prices
  and sold-out availability.
- Build a persistent cart, review price changes and pay through Stripe test-mode
  Checkout after signing in.
- View order history, pickup numbers and progress from payment through collection.

### Staff

- Work through New, Preparing and Ready queues, advance kitchen orders and
  look up orders across statuses and dates.
- Maintain menu items, prices, images, categories and sold-out availability,
  subject to the staff member's permissions.

### Admin

- Invite and manage staff, control role-based access and manage customer accounts.
- Review sales and product performance, investigate alerts and use AI daily
  briefs and follow-up questions to identify operational checks.

## Frontend Highlights

- **Infinite-scroll menu:** Combines debounced search, IntersectionObserver-based
  prefetching, in-flight request deduplication, cancellation, stale-response
  guards, and ID-based page merging to prevent duplicate entries and discard
  results from superseded queries.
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
computed by the backend rather than the AI layer, providing a deterministic
data foundation for the AI operations insight agent.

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

Synthetic orders support the analytics and kitchen demo without creating Stripe
payments or sending notifications. Daily batches append data rather than
replacing earlier orders; simulated revenue is not commercial revenue.
See [demo data operations](docs/demo-data.md) for local seeding, scheduled
batches, duplicate protection and replacement safeguards.

## Payment Reliability

Recovery workers run only while the backend is running; unresolved payments
require review rather than automatic cancellation. Email deduplication is bounded
by the provider's retention window, not an unlimited exactly-once guarantee.
See [payment recovery and notification details](docs/stripe-webhook-design.md#reconciliation-and-session-recovery)
for recovery windows, cursor scanning, pickup-number allocation and email retry limits.

## Realtime Operations

Public menu subscribers and authenticated customer/backoffice rooms receive
small change notifications. REST remains authoritative; disconnected clients
use 30-second fallback polling, and reconnects trigger a fresh read. Disabling
a customer also disconnects their active user-room sockets. The sequence below
shows staff-to-customer synchronisation and the customer recovery path.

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

**Known limitation:** Model output can still violate the response schema,
including the four-card limit. Validation rejects invalid output, but tighter
provider output constraints remain an outstanding reliability improvement.
Insights explain portfolio data, not proven causes of customer behaviour.

## Testing and Verification

On 14 December 2026, local automated checks passed: **343 backend tests across
55 suites**, **220 frontend tests across 40 files**, and **10 deployment-planner
tests**. Both applications passed type checking, lint, formatting and production
builds. See the [reproducible verification record](docs/verification-2026-12-14.md)
for commands, environment, test sources and limitations. These checks use mocks
and do not establish live Stripe, MongoDB transaction, email or browser E2E results.

A separate [MongoDB integration suite](docs/mongodb-integration-tests.md) passed
9 tests on 14 December 2026 using a real temporary replica set. It verifies
unique-index races, conditional claims, lease-token fencing, and atomic
order/pickup/Outbox commit and rollback. It does not verify Stripe or browser E2E.
The `MongoDB integration` CI job runs this suite on pull requests and `main`
pushes using an isolated temporary replica set, without production secrets.
The independent `Browser E2E` job also runs the two local browser tests on those
events; real Stripe API checks remain explicitly invoked local tests.

On 15 December 2026, [2 local Browser E2E tests and 3 Stripe integration checks](docs/browser-stripe-integration-tests.md)
passed. The browser exercises real local UI/API/database and Socket.IO flows.
Stripe checks use real test-mode Session APIs plus locally signed Webhook
fixtures. A separate [manual AWS-hosted checkout verification](docs/stripe-checkout-e2e-2026-12-15.md)
confirmed Sandbox payment, official completed Event processing, AWS Webhook HTTP
200 and the same paid order in Kitchen New. This is one dated manual result,
not automated full-payment coverage or a live-money sale.

Historical deployment, authentication and AI checks are retained in the
[28 October production record](docs/production-check-2026-10-28.md), with synthetic
data and AI validation results in the [dataset record](docs/demo-month-dataset-2026-10-28.md).

## Screenshots

| Login                                       | Admin dashboard                                          |
| ------------------------------------------- | -------------------------------------------------------- |
| ![Login screen](docs/screenshots/login.png) | ![Admin dashboard](docs/screenshots/admin-dashboard.png) |

![Admin menu management](docs/screenshots/admin-menu.png)

### Orders Console

Kitchen, Order History, AI Daily Brief, and AI Operations Follow-Up were
captured in the same 1440 × 1000 Chrome viewport using local synthetic orders.

#### Kitchen Board

![Desktop kitchen board with New, Preparing, and Ready tickets and their next actions](docs/screenshots/kitchen-board.jpg)

#### Order History

![Desktop order history with global search, order status, and date filters](docs/screenshots/admin-order-history.jpg)

<details>
<summary>Kitchen Board on a narrow screen</summary>

![Narrow kitchen layout with pickup tickets stacked vertically](docs/screenshots/kitchen-pickup-tickets.jpg)

</details>

### AI Daily Brief

The dashboard combines prior-day metrics with operational attention cards. The
local demo used the app's deterministic fallback to generate the focus areas
and next checks.

![Daily brief over synthetic orders with revenue, order count and next checks](docs/screenshots/ai-daily-brief.jpg)

### AI Operations Follow-Up

The local demo used the app's deterministic fallback to summarize cancelled
orders. The panel shows the selected payment and order tools, run latency,
order evidence, and a suggested next check.

![Desktop AI operations follow-up with selected payment and order tools and cancelled order evidence](docs/screenshots/ai-operations-insights.png)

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

### CI and Deployment Gates

```mermaid
flowchart TD
  trigger["Pull request / push to main"] --> backend["Backend build<br/>343 tests"]
  trigger --> frontend["Frontend test and build<br/>222 frontend + 10 planner tests"]
  trigger --> mongo["MongoDB integration<br/>9 real database tests"]
  trigger --> browser["Browser E2E<br/>2 cross-layer tests"]
  backend --> result{"Entire CI workflow succeeded?"}
  frontend --> result
  mongo --> result
  browser --> result
  result -->|No| stop["No automatic deployment"]
  result -->|Yes| eligible{"Push to latest main commit?"}
  eligible -->|No: PR or superseded commit| stop
  eligible -->|Yes| planner["Plan changed services against deployment baselines"]
  planner --> release["Deploy selected services to AWS; skip unchanged services"]
```

The four CI jobs have no dependencies on one another and can run in parallel,
subject to runner availability. The configured suites currently total **586
tests/checks**: 343 backend, 222 frontend, 10 deployment-planner, 9 MongoDB and
2 Browser E2E. The three Stripe API checks remain local, explicitly invoked
tests. This count describes the configured suites, not a completed hosted run;
the new integration jobs still need their first GitHub Actions verification.

Automatic deployment requires the entire CI workflow to succeed, so a failed
MongoDB or Browser E2E job blocks it. Preventing a PR from merging is a separate
repository setting: configure all four job names as required status checks in
the branch rules after their first successful run.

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
  webhook claims, payment transactions, Session recovery, reconciliation,
  pickup allocation, and notification retry limits.
- [`docs/demo-data.md`](docs/demo-data.md) covers local seeds, daily synthetic
  batches, duplicate protection, and historical replacement safeguards.
- [`docs/mongodb-integration-tests.md`](docs/mongodb-integration-tests.md) records
  isolated real-database tests, reproduction steps and evidence boundaries.
- [`docs/browser-stripe-integration-tests.md`](docs/browser-stripe-integration-tests.md)
  records local Browser E2E and test-mode Stripe checks, with provider-delivery limitations.
- [`docs/stripe-checkout-e2e-2026-12-15.md`](docs/stripe-checkout-e2e-2026-12-15.md)
  records a manual hosted Sandbox payment, official Webhook processing and kitchen receipt.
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

For real database integration tests, install local `mongod` and run
`npm --prefix backend run test:integration` from the repository root. The runner
creates and removes its own isolated replica set; it never uses the production URI.

Browser E2E and Stripe integration checks also require local `mongod`. Run from
the repository root:

```bash
# Install the browser once, then run local browser E2E tests.
cd backend
npx playwright install chromium
cd ..
npm --prefix backend run test:e2e

# Requires STRIPE_TEST_SECRET_KEY supplied securely in the environment.
npm --prefix backend run test:stripe
```

Stripe checks call real test-mode APIs; the runner rejects missing or live keys
and does not automatically load a key from `.env`. See the
[Browser and Stripe testing guide](docs/browser-stripe-integration-tests.md)
for prerequisites, the installed-Chrome alternative and verification boundaries.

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
