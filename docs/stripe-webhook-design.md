# Stripe Webhook Design

## Problem

Payment redirects are not reliable proof of payment. A customer can close the
browser, refresh the success page, or return before Stripe webhook processing is
complete.

The backend must treat Stripe webhooks as the source of truth while protecting
against duplicate events, out-of-order events, and mismatched payment details.

## Checkout Flow

```mermaid
sequenceDiagram
  participant User
  participant Frontend
  participant API
  participant Stripe
  participant MongoDB

  User->>Frontend: Click Pay with Stripe
  Frontend->>API: POST /api/orders/checkout
  API->>MongoDB: Validate cart and create pending order snapshot
  API->>Stripe: Create Checkout Session
  API->>MongoDB: Store stripeSessionId
  API-->>Frontend: checkoutUrl
  Frontend->>Stripe: Redirect customer
  Stripe-->>API: Signed webhook
  API->>MongoDB: Mark order paid if event matches order
```

## Checkout Concurrency and Recovery

```mermaid
flowchart TD
  prepare["prepareCheckout"] --> reusable{"Reusable saved checkout?"}
  reusable -->|Yes| check["Query Stripe; require open and unexpired Session"]
  check --> result["Return saved checkout"]
  reusable -->|No| eligible["Assert order can start checkout"]
  eligible --> claim["Atomic creation claim with token and lease"]
  claim --> won{"Claim acquired?"}
  won -->|No| reread["Reload order; reuse completed checkout if available"]
  reread --> blocked["Otherwise report paid, ended, preparing or unavailable state"]
  won -->|Yes| window["Enforce safe creation retry window"]
  window --> create["Create Session with original Stripe idempotency key"]
  create --> attach["Attach Session only while claim token matches"]
  attach --> fresh["Query current Stripe Session before returning URL"]
  create -->|Unknown outcome| retain["Keep recovery information for safe retry"]
  create -->|Definite validation rejection| fail["Release claim through conditional failure update"]
```

Superseded checkouts are handled before the new attempt is resumed or created.
A known open Session is expired, then the unpaid order is conditionally
cancelled. If expiration races with payment, the backend queries Stripe again
and stops the replacement when payment was submitted. Missing Session IDs do
not prove that no external Session exists: pending attempts use the original
key and bounded recovery path rather than blindly cancelling the order.
Unresolved or unsafe recovery blocks replacement. Closing a Stripe Session and
creating a new MongoDB order are not one rollbackable transaction.

## Webhook Verification

The webhook route uses `express.raw()` before JSON parsing so Stripe signature
verification receives the exact raw body. Events with missing or invalid
signatures are rejected before any order mutation.

## Idempotency

Stripe can send the same event more than once. The backend records each event in
a Stripe event collection:

- `stripeEventId`
- `eventType`
- `status`
- `orderId`
- `processingClaimToken`
- `createdAt`
- `updatedAt`
- `attempts`
- `processedAt`
- `lastError`

Processing flow:

1. Verify the Stripe signature.
2. Atomically claim the event id for processing.
3. If it was already processed, return `200`. If another request holds an active
   processing lease, return `409` so delivery is not acknowledged as complete.
4. Commit the conditional paid-order update and unique Outbox task in the same
   MongoDB transaction, then attempt realtime notification after commit.
5. Mark the event as processed.
6. If processing fails, mark the event failed and return through error handling.

The claim step uses a conditional database update so only one request can move a
retryable event into `processing`. Failed events can be retried, and
`processing` events older than the lease window can be reclaimed. This prevents
a worker crash from leaving an event permanently stuck while still avoiding
duplicate work for fresh in-flight deliveries.

Webhook and reconciliation use the same payment transaction. No Stripe API,
email delivery, or Socket.IO notification runs inside its callback. Transaction
failures propagate so the caller can retry; existing paid orders retain the
idempotent missing-task repair path. The transaction does not make external
email delivery exactly-once.

## Payment Matching

For `checkout.session.completed`, the backend checks that:

- `payment_status` is `paid`.
- `amount_total` matches `order.totalCents`.
- `currency` is `aud`.
- `metadata.orderId` matches the order.
- `client_reference_id` matches the order.

This prevents a valid Stripe event from updating the wrong order or the wrong
amount.

## Out-Of-Order Events

Stripe events can arrive late or out of order. The order service protects paid
orders from being downgraded by later failed or expired events. For example,
when an order is already paid, a late `checkout.session.expired` event does not
change it to cancelled.

## Frontend Return Experience

The frontend success redirect is treated as a user experience signal only. A
payment return route sends the customer to the relevant order page. Confirmed
payments clear only a matching saved checkout and unchanged cart, preserving
newer purchases. Payment state comes from the backend, not the redirect URL.

## Reconciliation and Session Recovery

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

## Pickup Number Allocation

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

## Outbox Email Retry Limits

Order confirmation emails use a stable Resend `Idempotency-Key` derived from
the order ID. Worker retries reuse that key, the original order snapshot, a
fixed confirmation status, and an explicit Sydney timestamp. This reduces
duplicate email sends if the provider accepts a message before the worker
persists completion. [Resend retains idempotency keys for 24 hours](https://resend.com/docs/dashboard/emails/idempotency-keys),
so this is not an unlimited exactly-once delivery guarantee. Changing the
recipient, template, or sender during retries can also produce a provider
payload-conflict error; failures remain retryable rather than using a new key.

## Testing Strategy

- Controller tests verify signature handling and duplicate event skipping.
- Repository tests verify event claiming and processed status updates.
- Order service tests verify amount/currency/order matching and terminal-state
  guards for late failed events.
