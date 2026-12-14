# Demo Data Operations

## Screenshot Dataset Refresh - 14 December 2026

At the owner's request, a one-off transaction replaced 404 old synthetic orders
belonging to the disabled `customer@burgerclub.test` account. Deletion required
matching pairs of attempt/provider markers: `demo-month-v1-` / `demo_month_`,
`demo-order-` / `cs_demo_`, or `demo-daily-v1-` / `demo_daily_`.
It inserted 400 orders for the preceding 30 complete Sydney dates and 15 for
today, including one New, Preparing and Ready example. Today's paid samples
allocated pickup numbers through the existing counter. Other 50 orders were
preserved; older active records outside this scope remain visible in Kitchen.
Counts were checked inside the transaction. No Stripe requests, Outbox tasks
or emails were created by the refresh. The temporary runner was removed.

## Regular Seeding and Scheduled Batches

Synthetic data exists only for portfolio demonstrations and changes the demo analytics.
It is not evidence of real customers or revenue. The workflows below write directly
to MongoDB rather than exercising the Stripe payment flow.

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
