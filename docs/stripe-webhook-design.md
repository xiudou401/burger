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

## Testing Strategy

- Controller tests verify signature handling and duplicate event skipping.
- Repository tests verify event claiming and processed status updates.
- Order service tests verify amount/currency/order matching and terminal-state
  guards for late failed events.
