import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import mongoose from 'mongoose';
import { OrderModel } from '../src/models/order.model';
import { OutboxEventModel } from '../src/models/outbox-event.model';
import { PickupCounterModel } from '../src/models/pickup-counter.model';
import { StripeWebhookEventModel } from '../src/models/stripe-webhook-event.model';
import { orderRepository } from '../src/repositories/order.repository';
import { outboxEventRepository } from '../src/repositories/outbox-event.repository';
import { pickupNumberRepository } from '../src/repositories/pickup-number.repository';
import { stripeWebhookEventRepository } from '../src/repositories/stripe-webhook-event.repository';

before(async () => {
  const uri = process.env.BURGER_INTEGRATION_URI;
  if (
    !uri ||
    !/^mongodb:\/\/127\.0\.0\.1:\d+\/burger_integration\?replicaSet=burger-integration$/.test(
      uri,
    )
  ) {
    throw new Error('Use npm run test:integration with its isolated runner');
  }
  await mongoose.connect(uri);
  await Promise.all([
    OrderModel.init(),
    OutboxEventModel.init(),
    PickupCounterModel.init(),
    StripeWebhookEventModel.init(),
  ]);
});
beforeEach(async () => {
  await Promise.all([
    OrderModel.deleteMany({}),
    OutboxEventModel.deleteMany({}),
    PickupCounterModel.deleteMany({}),
    StripeWebhookEventModel.deleteMany({}),
  ]);
});
after(async () => {
  await mongoose.disconnect();
});

const userId = new mongoose.Types.ObjectId();
const fixture = (key = 'attempt-A') => ({
  userId,
  checkoutIdempotencyKey: key,
  menuVersion: 1,
  totalCents: 2400,
  items: [
    {
      menuItemId: new mongoose.Types.ObjectId(),
      nameAtPurchase: 'Test Burger',
      priceCentsAtPurchase: 1200,
      quantity: 2,
      subtotalCents: 2400,
    },
  ],
  status: 'pending_payment' as const,
  payment: {
    provider: 'stripe' as const,
    status: 'requires_payment' as const,
    currency: 'aud',
  },
});
const task = (id: unknown) => ({
  eventType: 'order.paid' as const,
  eventKey: `order.paid:${String(id)}`,
  aggregateId: String(id),
  payload: { orderId: String(id) },
});

test('unique index permits only one concurrent order per user and attempt key', async () => {
  const results = await Promise.allSettled(
    Array.from({ length: 12 }, () => OrderModel.create(fixture())),
  );
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  for (const result of results)
    if (result.status === 'rejected') assert.equal(result.reason.code, 11000);
  assert.equal(await OrderModel.countDocuments({}), 1);
});

test('only one concurrent Session creation claim wins', async () => {
  const order = await OrderModel.create(fixture());
  const claims = await Promise.all(
    Array.from({ length: 12 }, (_, i) =>
      orderRepository.claimCheckoutSessionCreationIfPending(
        String(order._id),
        `checkout_creation:${i}`,
      ),
    ),
  );
  assert.equal(claims.filter(Boolean).length, 1);
});

test('expired creation claim can be reclaimed but the old token cannot attach a Session', async () => {
  const order = await OrderModel.create(fixture());
  await orderRepository.claimCheckoutSessionCreationIfPending(
    String(order._id),
    'checkout_creation:old',
  );
  await OrderModel.updateOne(
    { _id: order._id },
    {
      $set: {
        'payment.checkoutSessionCreationClaimedAt': new Date(
          Date.now() - 24 * 60 * 60_000,
        ),
      },
    },
  );
  assert.ok(
    await orderRepository.claimCheckoutSessionCreationIfPending(
      String(order._id),
      'checkout_creation:new',
    ),
  );
  assert.equal(
    await orderRepository.markCheckoutSessionCreatedIfClaimed(
      String(order._id),
      'checkout_creation:old',
      'cs_test_old',
    ),
    null,
  );
  assert.ok(
    await orderRepository.markCheckoutSessionCreatedIfClaimed(
      String(order._id),
      'checkout_creation:new',
      'cs_test_new',
      'https://example.test/checkout',
    ),
  );
  assert.equal(
    (await OrderModel.findById(order._id))?.payment.providerPaymentId,
    'cs_test_new',
  );
});

test('a failed payment with a known Session cannot be overwritten by a creation claim', async () => {
  const order = await OrderModel.create({
    ...fixture(),
    payment: {
      provider: 'stripe',
      status: 'failed',
      currency: 'aud',
      providerPaymentId: 'cs_test_saved',
    },
  });
  assert.equal(
    await orderRepository.claimCheckoutSessionCreationIfPending(
      String(order._id),
      'checkout_creation:new',
    ),
    null,
  );
  assert.equal(
    (await OrderModel.findById(order._id))?.payment.providerPaymentId,
    'cs_test_saved',
  );
});

test('concurrent paid conditional updates have exactly one winner', async () => {
  const order = await OrderModel.create({
    ...fixture(),
    payment: { ...fixture().payment, providerPaymentId: 'cs_test_paid' },
  });
  const results = await Promise.all(
    Array.from({ length: 12 }, () =>
      orderRepository.markStripeCheckoutPaidIfPending(
        String(order._id),
        'cs_test_paid',
        new Date(),
      ),
    ),
  );
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal((await OrderModel.findById(order._id))?.status, 'confirmed');
});

async function persistPaid(orderId: string, abort: boolean) {
  const day = await pickupNumberRepository.ensureDay(
    new Date('2026-12-14T12:00:00+11:00'),
  );
  await mongoose.connection.transaction(async (session) => {
    assert.ok(
      await orderRepository.markStripeCheckoutPaidIfPending(
        orderId,
        'cs_test_tx',
        new Date(),
        false,
        session,
      ),
    );
    const number = await pickupNumberRepository.next(day, session);
    await orderRepository.setPickupNumber(orderId, day, number, session);
    await outboxEventRepository.enqueue(task(orderId), session);
    if (abort) throw new Error('injected failure after all three writes');
  });
}

test('transaction commits paid order, pickup allocation and one idempotent Outbox task', async () => {
  const order = await OrderModel.create({
    ...fixture(),
    payment: { ...fixture().payment, providerPaymentId: 'cs_test_tx' },
  });
  await persistPaid(String(order._id), false);
  const stored = await OrderModel.findById(order._id);
  assert.equal(stored?.payment.status, 'paid');
  assert.equal(stored?.pickupNumber, 101);
  await mongoose.connection.transaction(async (session) => {
    await outboxEventRepository.enqueue(task(order._id), session);
  });
  assert.equal(await OutboxEventModel.countDocuments({}), 1);
  assert.equal((await PickupCounterModel.findById('2026-12-14'))?.value, 101);
});

test('failure after Outbox write rolls back order, pickup increment and task together', async () => {
  const order = await OrderModel.create({
    ...fixture(),
    payment: { ...fixture().payment, providerPaymentId: 'cs_test_tx' },
  });
  await assert.rejects(
    persistPaid(String(order._id), true),
    /injected failure/,
  );
  const stored = await OrderModel.findById(order._id);
  assert.equal(stored?.status, 'pending_payment');
  assert.equal(stored?.payment.status, 'requires_payment');
  assert.equal(stored?.pickupNumber, undefined);
  assert.equal(await OutboxEventModel.countDocuments({}), 0);
  assert.equal((await PickupCounterModel.findById('2026-12-14'))?.value, 100);
  await persistPaid(String(order._id), false);
  assert.equal((await OrderModel.findById(order._id))?.pickupNumber, 101);
});

test('Webhook lease takeover fences old completion and failure updates', async () => {
  const claims = await Promise.all(
    Array.from({ length: 12 }, () =>
      stripeWebhookEventRepository.claim(
        'evt_test',
        'checkout.session.completed',
      ),
    ),
  );
  const first = claims.find((c) => c.shouldProcess);
  assert.ok(first?.shouldProcess);
  assert.equal(claims.filter((c) => c.shouldProcess).length, 1);
  await StripeWebhookEventModel.updateOne(
    { stripeEventId: 'evt_test' },
    { $set: { updatedAt: new Date(Date.now() - 6 * 60_000) } },
    { timestamps: false },
  );
  const second = await stripeWebhookEventRepository.claim(
    'evt_test',
    'checkout.session.completed',
  );
  assert.ok(second.shouldProcess);
  assert.notEqual(first.claimToken, second.claimToken);
  assert.equal(
    await stripeWebhookEventRepository.markProcessed(
      'evt_test',
      first.claimToken,
    ),
    null,
  );
  assert.equal(
    await stripeWebhookEventRepository.markFailed(
      'evt_test',
      first.claimToken,
      new Error('old worker'),
    ),
    null,
  );
  assert.ok(
    await stripeWebhookEventRepository.markProcessed(
      'evt_test',
      second.claimToken,
    ),
  );
});

test('Outbox unique key and lease token prevent duplicate tasks and stale completion', async () => {
  await Promise.all(
    Array.from({ length: 12 }, () =>
      outboxEventRepository.enqueue(task('order-test')),
    ),
  );
  assert.equal(await OutboxEventModel.countDocuments({}), 1);
  const claims = await Promise.all(
    Array.from({ length: 12 }, () => outboxEventRepository.claimNext()),
  );
  assert.equal(claims.filter(Boolean).length, 1);
  const first = claims.find(Boolean)!;
  await OutboxEventModel.updateOne(
    { _id: first.event._id },
    { $set: { updatedAt: new Date(Date.now() - 6 * 60_000) } },
    { timestamps: false },
  );
  const second = await outboxEventRepository.claimNext();
  assert.ok(second);
  assert.equal(
    await outboxEventRepository.markProcessed(
      first.event._id,
      first.claimToken,
    ),
    null,
  );
  assert.equal(
    await outboxEventRepository.markFailed(
      first.event._id,
      first.claimToken,
      new Error('old worker'),
    ),
    null,
  );
  assert.ok(
    await outboxEventRepository.markProcessed(
      second.event._id,
      second.claimToken,
    ),
  );
});
