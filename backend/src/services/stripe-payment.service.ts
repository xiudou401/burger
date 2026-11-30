import { ServiceError } from '../errors/ServiceError';
import type {
  CancellationReason,
  OrderStatus,
  PaymentStatus,
} from '../models/order.model';
import { orderRepository } from '../repositories/order.repository';
import { type PublicOrder, toPublicOrder } from './order.service';
import type { StripeCheckoutCompletedSession } from './checkout.types';
import { emitOrderEvent } from './realtime.service';
import { emitCurrentAnalyticsAlerts } from './admin-alert.service';
import { appLogger } from '../utils/logger';
import { enqueueOrderPaidSideEffects } from './outbox.service';
import mongoose from 'mongoose';
import { pickupNumberRepository } from '../repositories/pickup-number.repository';

const HISTORICAL_TEST_CHECKOUT_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const isPaidOrder = (order: {
  status: OrderStatus;
  payment: {
    status: PaymentStatus;
  };
}) => order.status === 'confirmed' || order.payment.status === 'paid';

const runStripePaymentSideEffect = async (
  event: string,
  orderId: string,
  task: () => Promise<void> | void,
) => {
  try {
    await task();
  } catch (error) {
    appLogger.error(event, { orderId, error });
  }
};

const emitStripeOrderEventIfPossible = (
  event: 'order:updated' | 'order:paid' | 'order:cancelled',
  order: PublicOrder,
  userId: string,
) =>
  runStripePaymentSideEffect(
    'stripe_order_realtime_emit_failed',
    order.id,
    () => emitOrderEvent(event, order, userId),
  );

const emitStripeAnalyticsAlertsIfPossible = (orderId: string) =>
  runStripePaymentSideEffect(
    'stripe_payment_analytics_alert_emit_failed',
    orderId,
    () => emitCurrentAnalyticsAlerts(),
  );

const assertStripeCheckoutMatchesOrder = (
  session: StripeCheckoutCompletedSession,
  order: {
    _id: unknown;
    totalCents: number;
  },
) => {
  const orderId = String(order._id);

  if (session.payment_status !== 'paid') {
    throw new ServiceError('Stripe checkout session is not paid', 400);
  }

  if (session.amount_total !== order.totalCents) {
    throw new ServiceError('Stripe checkout amount does not match order', 400);
  }

  if (session.currency?.toLowerCase() !== 'aud') {
    throw new ServiceError(
      'Stripe checkout currency does not match order',
      400,
    );
  }

  if (session.metadata?.orderId !== orderId) {
    throw new ServiceError(
      'Stripe checkout metadata does not match order',
      400,
    );
  }

  if (session.client_reference_id !== orderId) {
    throw new ServiceError(
      'Stripe checkout client reference does not match order',
      400,
    );
  }
};

export const markStripeCheckoutPaid = async (
  session: StripeCheckoutCompletedSession,
  paidAt: Date,
): Promise<PublicOrder> => {
  const order = await orderRepository.findByStripeSessionId(session.id);

  if (!order) {
    throw new ServiceError('Stripe order not found', 404);
  }

  assertStripeCheckoutMatchesOrder(session, order);
  if (!Number.isFinite(paidAt.getTime()) || paidAt.getTime() <= 0) {
    throw new ServiceError('Invalid Stripe payment timestamp', 400);
  }

  const wasAlreadyPaid = order.payment.status === 'paid';

  if (wasAlreadyPaid) {
    if (order.status !== 'cancelled') {
      await enqueueOrderPaidSideEffects(order);
      await emitStripeOrderEventIfPossible(
        'order:paid',
        toPublicOrder(order),
        String(order.userId),
      );
    }
    return toPublicOrder(order);
  }

  const archiveTestCheckout =
    session.livemode === false &&
    typeof session.created === 'number' &&
    session.created * 1000 <= Date.now() - HISTORICAL_TEST_CHECKOUT_AGE_MS;
  const pickupDay = archiveTestCheckout
    ? undefined
    : await pickupNumberRepository.ensureDay(paidAt);
  const paidOrder = await mongoose.connection.transaction(
    async (dbSession) => {
      const updatedOrder =
        await orderRepository.markStripeCheckoutPaidIfPending(
          String(order._id),
          session.id,
          paidAt,
          archiveTestCheckout,
          dbSession,
        );
      if (updatedOrder && !archiveTestCheckout) {
        if (updatedOrder.pickupNumber === undefined) {
          const pickupNumber = await pickupNumberRepository.next(
            pickupDay!,
            dbSession,
          );
          await orderRepository.setPickupNumber(
            String(updatedOrder._id),
            pickupDay!,
            pickupNumber,
            dbSession,
          );
          updatedOrder.pickupNumber = pickupNumber;
          updatedOrder.pickupDay = pickupDay;
        }
        await enqueueOrderPaidSideEffects(updatedOrder, dbSession);
      }
      return updatedOrder;
    },
    { readPreference: 'primary', writeConcern: { w: 'majority' } },
  );

  if (!paidOrder) {
    const reviewOrder = await orderRepository.flagStripePaymentForReview(
      session.id,
      paidAt,
    );
    const latestOrder =
      reviewOrder ?? (await orderRepository.findByStripeSessionId(session.id));

    if (!latestOrder) {
      throw new ServiceError('Stripe order not found', 404);
    }

    const publicOrder = toPublicOrder(latestOrder);

    if (reviewOrder) {
      void emitStripeOrderEventIfPossible(
        'order:updated',
        publicOrder,
        String(reviewOrder.userId),
      );
      void emitStripeAnalyticsAlertsIfPossible(publicOrder.id);
    }

    return publicOrder;
  }

  const publicOrder = toPublicOrder(paidOrder);
  if (!archiveTestCheckout) {
    await emitStripeOrderEventIfPossible(
      'order:paid',
      publicOrder,
      String(paidOrder.userId),
    );
  } else
    void emitStripeOrderEventIfPossible(
      'order:cancelled',
      publicOrder,
      String(paidOrder.userId),
    );

  return publicOrder;
};

export const markStripeCheckoutFailed = async (
  sessionId: string,
  paymentStatus: Extract<PaymentStatus, 'failed' | 'cancelled'>,
  cancellationReason?: CancellationReason,
): Promise<PublicOrder> => {
  const order = await orderRepository.findByStripeSessionId(sessionId);

  if (!order) {
    throw new ServiceError('Stripe order not found', 404);
  }

  if (isPaidOrder(order)) {
    return toPublicOrder(order);
  }

  const failedOrder = await orderRepository.markStripeCheckoutFailedIfNotPaid(
    sessionId,
    paymentStatus,
    cancellationReason,
  );

  if (!failedOrder) {
    const latestOrder = await orderRepository.findByStripeSessionId(sessionId);

    if (!latestOrder) {
      throw new ServiceError('Stripe order not found', 404);
    }

    return toPublicOrder(latestOrder);
  }

  const publicOrder = toPublicOrder(failedOrder);
  void emitStripeOrderEventIfPossible(
    paymentStatus === 'cancelled' ? 'order:cancelled' : 'order:updated',
    publicOrder,
    String(failedOrder.userId),
  );
  void emitStripeAnalyticsAlertsIfPossible(publicOrder.id);

  return publicOrder;
};

export const markStripePaymentFailed = async (
  orderId: string,
): Promise<PublicOrder> => {
  const order = await orderRepository.findById(orderId);

  if (!order) {
    throw new ServiceError('Stripe order not found', 404);
  }

  if (isPaidOrder(order)) {
    return toPublicOrder(order);
  }

  const failedOrder =
    await orderRepository.markStripePaymentFailedIfPending(orderId);

  if (!failedOrder) {
    const latestOrder = await orderRepository.findById(orderId);

    if (!latestOrder) {
      throw new ServiceError('Stripe order not found', 404);
    }

    return toPublicOrder(latestOrder);
  }

  const publicOrder = toPublicOrder(failedOrder);
  void emitStripeOrderEventIfPossible(
    'order:updated',
    publicOrder,
    String(failedOrder.userId),
  );
  void emitStripeAnalyticsAlertsIfPossible(publicOrder.id);

  return publicOrder;
};
