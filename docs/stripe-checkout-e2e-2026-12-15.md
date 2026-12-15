# Hosted Stripe Checkout to Kitchen - 15 December 2026

## Result

**One manual end-to-end test passed** on the AWS-hosted Sydney Burger site:
customer checkout -> hosted Stripe Sandbox card payment -> official completed
Event -> AWS Webhook HTTP 200 -> confirmed/paid order -> kitchen New queue.

This is a dated manual verification, not an automated test or a live-money sale.
The user completed login and submitted Stripe's test card in hosted Checkout.
No locally signed fixture, CLI trigger, manual Event replay, direct paid-state
database write or reconciliation invocation was used to make this order paid.

## Correlation Identifiers

- Site: `https://www.sydneyburger.com`.
- Order: `6b20593608818d34c2a571af`; reference: `A571AF`.
- Pickup: `101`, Sydney payment day `2026-12-15`.
- Contents: one Old School Cheese Burger, **AUD 14.90** (`1490` cents).
- Stripe Session: a `cs_test_` Session associated with the order above;
  `livemode: false` was checked before and after payment.
- Official Stripe Event: `evt_1UmgQbDels0YMY2mW156fkC6`,
  `checkout.session.completed`, `livemode: false`.
- AWS backend: ECS task definition `burger-club-api:137`.
- Enabled AWS Webhook endpoint:
  `https://d37gxrym542prf.cloudfront.net/api/stripe/webhook`.

Customer email, card-entry details, API keys, signing secrets and the complete
Checkout payment URL are intentionally omitted from this record.

## Observed Timeline

All displayed times below use Australia/Sydney (UTC+11).

| Time / checkpoint | Observation                                                                                           |
| ----------------- | ----------------------------------------------------------------------------------------------------- |
| 08:01:42.476      | Order created as `pending_payment / requires_payment`, AUD 1490 cents                                 |
| Before payment    | Stripe Session `open / unpaid`; no matching completed Event or Outbox task                            |
| 08:05:01.000      | Official Stripe `checkout.session.completed` Event created after hosted payment                       |
| 08:05:02.341      | Stored order `confirmed / paid`, same Session ID, pickup number 101                                   |
| 08:05:02.371      | Same official Event ID recorded as `processed`, attempts 1, linked to this order                      |
| 08:05:02.380      | AWS CloudWatch records `POST /api/stripe/webhook`, HTTP 200, duration 141 ms                          |
| 08:05:04.123      | Unique `order.paid:<orderId>` Outbox task recorded as `processed`, attempts 1                         |
| After admin login | Kitchen New queue contains the exact order link, pickup 101, matching item and Start preparing action |

The CloudWatch request ID was `406cae9b-ec2f-4b2f-aceb-0b8bd150c9f0` in
`/ecs/burger-club-api`. That HTTP log does not itself contain the Stripe Event ID;
it correlates by endpoint and processing time with the persisted Event record.
Stripe's Event API also reported `pending_webhooks: 0` when inspected. Combined
with the signed-route processing record and the AWS request log, this supports
official notification delivery to AWS rather than only local fixture handling.
These observed timings are not a latency or recovery-time guarantee.

## UI Evidence

Customer page returned to `www.sydneyburger.com` and displayed Payment received,
Confirmed, Pickup 101 and AUD 14.90 without requiring another customer login.

![Customer paid order](screenshots/stripe-e2e-customer.jpg)

The matching link was observed under **New** in the actual kitchen queue. The
crop below preserves its item, pickup number and next action; it does not show
the entire older-order backlog or customer identity.

![Matched kitchen New ticket](screenshots/stripe-e2e-kitchen.jpg)

No kitchen status button was clicked. The test order remains in New and affects
demo order counts/revenue; it was not deleted or disguised as a real sale.

## Reproduce Safely

1. Confirm the deployed key/Checkout page are in Stripe test mode and official
   Webhook delivery is enabled. Never use a real card or live key for this test.
2. Log in as a customer, add one known item, review amount and create Checkout.
3. Record the order ID and verify Session `livemode: false`, `open / unpaid`.
4. Manually submit Stripe's test card through hosted Sandbox Checkout.
5. Retrieve the real Session and official completed Event from the same Stripe
   test account. Match Session metadata/reference to the order; verify paid
   status, amount and currency.
6. Read the matching Event processing record and AWS Webhook request log.
   Do not manually change the order or inject a fixture to manufacture success.
7. Log in as staff/admin and find the exact order in Kitchen New, matching the
   permanent reference/order ID as daily pickup numbers can repeat across dates.

## Limits and Existing Configuration

- One successful test does not establish every failure, race or retry path.
- The kitchen page was opened after payment. This run verifies queue membership,
  not automatic arrival on a previously open kitchen screen; the separate local
  [Browser E2E suite](browser-stripe-integration-tests.md) covers realtime updates.
- Outbox completion does not prove mailbox delivery or inbox placement. Those
  were not independently checked.
- Public delivery failures, Stripe retry schedules, delayed methods, refunds,
  3DS challenges and real-money payments were not tested here.
- A legacy Render Webhook endpoint was also enabled in the Stripe test account.
  It was not modified; AWS receipt was checked independently in CloudWatch.
- This test is not run by the CI badge or counted as an additional automated test.
