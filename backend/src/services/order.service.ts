import type {
  CancellationReason,
  OrderStatus,
  PaymentStatus,
} from '../models/order.model';
import { ServiceError } from '../errors/ServiceError';
import { sendOrderConfirmationEmail } from './email.service';
import { orderRepository } from '../repositories/order.repository';
import { userRepository } from '../repositories/user.repository';
import { assertCanTransitionOrderStatus } from '../utils/order-status-machine';
import type { AuthenticatedUser } from '../types/auth';
import { hasPermission } from '../types/permissions';
import { recordAuditLog } from './audit-log.service';
import { appLogger } from '../utils/logger';
import { emitOrderEvent } from './realtime.service';
import { emitCurrentAnalyticsAlerts } from './admin-alert.service';

export interface PublicOrderItem {
  menuItemId: string;
  name: string;
  image?: string;
  priceCents: number;
  quantity: number;
  subtotalCents: number;
}

export interface PublicOrder {
  id: string;
  pickupNumber?: number;
  pickupDay?: string;
  items: PublicOrderItem[];
  totalCents: number;
  menuVersion: number;
  status: OrderStatus;
  cancellationReason?: CancellationReason;
  cancelledAt?: Date;
  version: number;
  payment?: {
    provider?: 'stripe';
    providerPaymentId?: string;
    status: PaymentStatus;
    currency: string;
    paidAt?: Date;
    providerPaidAt?: Date;
    requiresReview?: boolean;
    reviewReason?: string;
    reviewCreatedAt?: Date;
  };
  createdAt: Date;
  updatedAt: Date;
}

export interface PaginatedPublicOrders {
  orders: PublicOrder[];
  nextCursor: string | null;
}

interface OrderItemSnapshotInput {
  menuItemId: unknown;
  nameAtPurchase?: string;
  imageAtPurchase?: string;
  priceCentsAtPurchase?: number;
  name?: string;
  image?: string;
  priceCents?: number;
  quantity: number;
  subtotalCents: number;
}

export const toPublicOrder = (order: {
  _id: unknown;
  pickupNumber?: number;
  pickupDay?: string;
  items: OrderItemSnapshotInput[];
  totalCents: number;
  menuVersion: number;
  status: OrderStatus;
  cancellationReason?: CancellationReason;
  cancelledAt?: Date;
  payment?: {
    provider?: 'stripe';
    providerPaymentId?: string;
    status: PaymentStatus;
    currency: string;
    paidAt?: Date;
    providerPaidAt?: Date;
    requiresReview?: boolean;
    reviewReason?: string;
    reviewCreatedAt?: Date;
  };
  __v?: number;
  createdAt: Date;
  updatedAt: Date;
}): PublicOrder => ({
  id: String(order._id),
  ...(order.pickupNumber !== undefined
    ? { pickupNumber: order.pickupNumber, pickupDay: order.pickupDay }
    : {}),
  items: order.items.map((item) => {
    const menuItemId = String(item.menuItemId);
    const name = item.nameAtPurchase ?? item.name ?? '';
    const image = item.imageAtPurchase ?? item.image;
    const priceCents = item.priceCentsAtPurchase ?? item.priceCents ?? 0;

    return {
      menuItemId,
      name,
      image,
      priceCents,
      quantity: item.quantity,
      subtotalCents: item.subtotalCents,
    };
  }),
  totalCents: order.totalCents,
  menuVersion: order.menuVersion,
  status: order.status,
  cancellationReason: order.cancellationReason,
  cancelledAt: order.cancelledAt,
  version: order.__v ?? 0,
  payment: order.payment
    ? {
        provider: order.payment.provider,
        providerPaymentId: order.payment.providerPaymentId,
        status: order.payment.status,
        currency: order.payment.currency,
        paidAt: order.payment.paidAt,
        providerPaidAt: order.payment.providerPaidAt,
        requiresReview: order.payment.requiresReview,
        reviewReason: order.payment.reviewReason,
        reviewCreatedAt: order.payment.reviewCreatedAt,
      }
    : undefined,
  createdAt: order.createdAt,
  updatedAt: order.updatedAt,
});
export const sendOrderConfirmationIfPossible = async (
  userId: string,
  order: PublicOrder,
  { throwOnFailure = false }: { throwOnFailure?: boolean } = {},
) => {
  const user = await userRepository.findLeanById(userId);

  if (!user?.email) {
    return;
  }

  try {
    await sendOrderConfirmationEmail({
      email: user.email,
      orderId: order.id,
      ...(order.pickupNumber !== undefined
        ? { pickupNumber: order.pickupNumber, pickupDay: order.pickupDay }
        : {}),
      createdAt: order.createdAt,
      status: 'confirmed',
      items: order.items,
      totalCents: order.totalCents,
    });
  } catch (error) {
    if (throwOnFailure) {
      throw error;
    }

    appLogger.error('order_confirmation_email_failed', {
      orderId: order.id,
      userId: String(user._id),
      error,
    });
  }
};

const isVersionConflictError = (error: unknown) =>
  error instanceof Error && error.name === 'VersionError';

const throwOrderVersionConflict = () => {
  throw new ServiceError(
    'Order has changed since it was loaded. Please refresh and try again.',
    409,
  );
};

export const listOrdersForUser = async (
  userId: string,
  limit = 5,
): Promise<PublicOrder[]> => {
  const safeLimit = Math.min(Math.max(Math.floor(limit), 1), 20);
  const orders = await orderRepository.listForUser(userId, safeLimit);

  return orders.map(toPublicOrder);
};

interface AdminOrderCursor {
  createdAt: Date;
  id: string;
}

const encodeAdminOrderCursor = (order: PublicOrder) => {
  return Buffer.from(
    JSON.stringify({
      createdAt: order.createdAt.toISOString(),
      id: order.id,
    }),
  ).toString('base64url');
};

const isObjectId = (value: string) => /^[0-9a-fA-F]{24}$/.test(value);

const decodeAdminOrderCursor = (
  cursor?: string,
): AdminOrderCursor | undefined => {
  if (!cursor) return undefined;

  try {
    const decoded = JSON.parse(
      Buffer.from(cursor, 'base64url').toString('utf8'),
    ) as { createdAt?: unknown; id?: unknown };
    const createdAt =
      typeof decoded.createdAt === 'string'
        ? new Date(decoded.createdAt)
        : null;

    if (
      !createdAt ||
      Number.isNaN(createdAt.getTime()) ||
      typeof decoded.id !== 'string' ||
      !isObjectId(decoded.id)
    ) {
      throw new Error('Invalid cursor');
    }

    return { createdAt, id: decoded.id };
  } catch {
    throw new ServiceError('Invalid orders cursor', 400);
  }
};

export const listAdminOrders = async ({
  search,
  limit = 20,
  cursor,
  view = 'all',
  from,
  to,
}: {
  search?: string;
  limit?: number;
  cursor?: string;
  view?:
    | 'all'
    | 'kitchen'
    | 'awaiting_payment'
    | 'past'
    | 'completed'
    | 'cancelled';
  from?: string;
  to?: string;
} = {}): Promise<PaginatedPublicOrders> => {
  if (!search && view === 'kitchen') {
    const orders = await orderRepository.listKitchen();
    return { orders: orders.map(toPublicOrder), nextCursor: null };
  }
  const safeLimit = Math.min(Math.max(Math.floor(limit), 1), 100);
  const decodedCursor = decodeAdminOrderCursor(cursor);
  const listView = view === 'kitchen' ? 'all' : view;
  const orders = search
    ? await orderRepository.listAll(safeLimit + 1, decodedCursor, 'all', {
        search,
      })
    : from || to
      ? await orderRepository.listAll(safeLimit + 1, decodedCursor, listView, {
          start: from ? new Date(from) : undefined,
          end: to ? new Date(to) : undefined,
        })
      : view === 'all'
        ? await orderRepository.listAll(safeLimit + 1, decodedCursor)
        : await orderRepository.listAll(safeLimit + 1, decodedCursor, listView);
  const hasMore = orders.length > safeLimit;
  const visibleOrders = orders.slice(0, safeLimit).map(toPublicOrder);

  return {
    orders: visibleOrders,
    nextCursor:
      hasMore && visibleOrders.length > 0
        ? encodeAdminOrderCursor(visibleOrders[visibleOrders.length - 1])
        : null,
  };
};

export const getOrderForUser = async (
  userId: string,
  orderId: string,
): Promise<PublicOrder> => {
  const order = await orderRepository.findForUser(userId, orderId);

  if (!order) {
    throw new ServiceError('Order not found', 404);
  }

  return toPublicOrder(order);
};

export const getOrderById = async (orderId: string): Promise<PublicOrder> => {
  const order = await orderRepository.findByIdLean(orderId);

  if (!order) {
    throw new ServiceError('Order not found', 404);
  }

  return toPublicOrder(order);
};

export const updateOrderStatus = async (
  orderId: string,
  nextStatus: OrderStatus,
  expectedVersion: number,
  actor: Pick<AuthenticatedUser, 'id' | 'role' | 'permissions'>,
  options: {
    cancellationReason?: CancellationReason;
  } = {},
): Promise<PublicOrder> => {
  const order = await orderRepository.findById(orderId);

  if (!order) {
    throw new ServiceError('Order not found', 404);
  }

  if ((order.__v ?? 0) !== expectedVersion) {
    throwOrderVersionConflict();
  }

  const previousStatus = order.status;

  assertCanTransitionOrderStatus(previousStatus, nextStatus);

  if (!hasPermission(actor, 'manage_orders')) {
    const isStaffFulfillmentTransition =
      (order.status === 'confirmed' && nextStatus === 'preparing') ||
      (order.status === 'preparing' && nextStatus === 'ready') ||
      (order.status === 'ready' && nextStatus === 'completed');

    if (!isStaffFulfillmentTransition) {
      throw new ServiceError(
        'Staff can only advance order fulfillment status',
        403,
      );
    }
  }

  if (nextStatus === 'confirmed' && order.payment?.provider === 'stripe') {
    throw new ServiceError('Stripe payments must be confirmed by webhook', 400);
  }

  if (
    nextStatus === 'cancelled' &&
    order.status === 'pending_payment' &&
    order.payment?.provider === 'stripe'
  ) {
    throw new ServiceError(
      'Pending Stripe checkouts must be closed through Stripe before cancellation. Please reconcile the checkout first.',
      409,
      { code: 'CHECKOUT_REVIEW_REQUIRED', orderId },
    );
  }

  order.status = nextStatus;

  if (nextStatus === 'confirmed') {
    order.payment = order.payment ?? {
      status: 'unpaid',
      currency: 'aud',
    };
    order.payment.status = 'paid';
    order.payment.paidAt = order.payment.paidAt ?? new Date();
  }

  if (nextStatus === 'cancelled') {
    if (!options.cancellationReason) {
      throw new ServiceError('Cancellation reason is required', 400);
    }

    order.cancellationReason = options.cancellationReason;
    order.cancelledAt = order.cancelledAt ?? new Date();
  }

  try {
    await orderRepository.save(order);
  } catch (error) {
    if (isVersionConflictError(error)) {
      throwOrderVersionConflict();
    }

    throw error;
  }

  const publicOrder = toPublicOrder(order);

  await recordAuditLog({
    actorId: actor.id,
    actorRole: actor.role,
    action: 'order.status_changed',
    entityType: 'order',
    entityId: publicOrder.id,
    before: { status: previousStatus },
    after: {
      status: nextStatus,
      cancellationReason:
        nextStatus === 'cancelled' ? options.cancellationReason : undefined,
    },
  });

  if (nextStatus === 'confirmed') {
    await sendOrderConfirmationIfPossible(String(order.userId), publicOrder);
  }

  emitOrderEvent(
    nextStatus === 'cancelled' ? 'order:cancelled' : 'order:updated',
    publicOrder,
    String(order.userId),
  );
  void emitCurrentAnalyticsAlerts();

  return publicOrder;
};
