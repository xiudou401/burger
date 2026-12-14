import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import { startTestApi } from './http-harness';
import { UserModel } from '../src/models/user.model';
import { MenuItemModel } from '../src/models/menu-item.model';
import { MenuModel } from '../src/models/menu.model';
import { OrderModel } from '../src/models/order.model';
import { StripeWebhookEventModel } from '../src/models/stripe-webhook-event.model';

let api: Awaited<ReturnType<typeof startTestApi>>;
let stripe: InstanceType<typeof Stripe>;
let session: Awaited<ReturnType<typeof stripe.checkout.sessions.retrieve>>;
let orderId: string;
let customerId: string;
let itemId: string;
const sessionIds = new Set<string>();

before(async () => {
  const key = process.env.STRIPE_TEST_SECRET_KEY;
  if (!key?.startsWith('sk_test_'))
    throw new Error('Only explicit Stripe test keys are allowed');
  api = await startTestApi();
  stripe = new Stripe(key);
  await Promise.all([OrderModel.init(), StripeWebhookEventModel.init()]);
  const user = await UserModel.create({
    name: 'Stripe Integration',
    email: `stripe-${randomUUID()}@integration.invalid`,
    role: 'customer',
    status: 'active',
    emailVerified: true,
  });
  const item = await MenuItemModel.create({
    name: 'Integration Test Burger',
    priceCents: 1200,
    category: 'burger',
    isAvailable: true,
  });
  await MenuModel.create({ _id: 'main', version: 1 });
  customerId = String(user._id);
  itemId = String(item._id);
});
after(async () => {
  for (const id of sessionIds) {
    try {
      const current = await stripe.checkout.sessions.retrieve(id);
      if (current.status === 'open') await stripe.checkout.sessions.expire(id);
    } catch {
      console.error(
        'A test Session could not be cleaned up; inspect test-mode Checkout Sessions.',
      );
    }
  }
  await api?.close();
});

test(
  'real Stripe test Checkout creates an open Session and same attempt reuses it',
  { timeout: 60000 },
  async () => {
    const { createCheckoutOrder } =
      await import('../src/services/checkout-order.service');
    const key = `integration-${randomUUID()}`;
    const first = await createCheckoutOrder(
      customerId,
      [{ id: itemId, quantity: 2 }],
      1,
      key,
    );
    const id = first.order.payment?.providerPaymentId;
    assert.ok(typeof id === 'string' && id.startsWith('cs_test_'));
    sessionIds.add(id);
    const second = await createCheckoutOrder(
      customerId,
      [{ id: itemId, quantity: 2 }],
      1,
      key,
    );
    assert.equal(first.order.id, second.order.id);
    assert.equal(second.order.payment?.providerPaymentId, id);
    assert.equal(await OrderModel.countDocuments({}), 1);
    session = await stripe.checkout.sessions.retrieve(id);
    assert.equal(session.livemode, false);
    assert.equal(session.status, 'open');
    assert.equal(session.amount_total, 2400);
    assert.equal(session.currency, 'aud');
    assert.equal(session.metadata?.orderId, first.order.id);
    assert.equal(session.client_reference_id, first.order.id);
    orderId = first.order.id;
  },
);

test('real HTTP webhook route rejects an invalid signature before claiming any event', async () => {
  const result = await fetch(`${api.origin}/api/stripe/webhook`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'stripe-signature': 'invalid',
    },
    body: JSON.stringify({
      id: 'evt_invalid',
      type: 'checkout.session.expired',
    }),
  });
  assert.equal(result.status, 400);
  assert.equal(await StripeWebhookEventModel.countDocuments({}), 0);
});

test(
  'real Session expiry plus locally signed fixture cancels local order and duplicate is acknowledged',
  { timeout: 60000 },
  async () => {
    assert.ok(session?.id, 'Checkout creation must succeed first');
    const expired = await stripe.checkout.sessions.expire(session.id);
    assert.equal(expired.status, 'expired');
    const eventId = `evt_local_${randomUUID()}`;
    // This is a locally signed fixture using a real expired Session, NOT Stripe delivery.
    const body = JSON.stringify({
      id: eventId,
      object: 'event',
      type: 'checkout.session.expired',
      created: Math.floor(Date.now() / 1000),
      livemode: false,
      data: { object: expired },
    });
    const signature = stripe.webhooks.generateTestHeaderString({
      payload: body,
      secret: process.env.STRIPE_WEBHOOK_SECRET!,
    });
    const send = () =>
      fetch(`${api.origin}/api/stripe/webhook`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'stripe-signature': signature,
        },
        body,
      });
    assert.equal((await send()).status, 200);
    assert.equal((await OrderModel.findById(orderId))?.status, 'cancelled');
    const duplicate = await send();
    assert.equal(duplicate.status, 200);
    assert.equal((await duplicate.json()).duplicate, true);
    assert.equal(
      (await StripeWebhookEventModel.findOne({ stripeEventId: eventId }))
        ?.status,
      'processed',
    );
    assert.equal(await StripeWebhookEventModel.countDocuments({}), 1);
  },
);
