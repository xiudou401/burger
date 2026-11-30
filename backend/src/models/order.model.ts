import { model, Schema, Types } from 'mongoose';
import { MENU_ITEM_CATEGORIES, type MenuItemCategory } from './menu-item.model';

export type OrderStatus =
  | 'pending_payment'
  | 'confirmed'
  | 'preparing'
  | 'ready'
  | 'completed'
  | 'cancelled';

export type PaymentStatus =
  | 'unpaid'
  | 'requires_payment'
  | 'paid'
  | 'failed'
  | 'cancelled'
  | 'refunded';

export type PaymentReviewReason =
  | 'stripe_paid_after_order_not_payable'
  | 'stripe_checkout_session_unknown'
  | 'stripe_paid_charge_unverified';

export type CancellationReason =
  | 'archived_test_checkout'
  | 'payment_failed'
  | 'customer_abandoned_checkout'
  | 'staff_cancelled'
  | 'item_unavailable'
  | 'duplicate_order'
  | 'checkout_superseded'
  | 'other';

export interface OrderItem {
  menuItemId: Types.ObjectId;
  nameAtPurchase: string;
  imageAtPurchase?: string;
  categoryAtPurchase?: MenuItemCategory;
  priceCentsAtPurchase: number;
  quantity: number;
  subtotalCents: number;
}

export interface Order {
  pickupNumber?: number;
  pickupDay?: string;
  userId: Types.ObjectId;
  items: OrderItem[];
  totalCents: number;
  menuVersion: number;
  checkoutIdempotencyKey?: string;
  checkoutUrl?: string;
  status: OrderStatus;
  cancellationReason?: CancellationReason;
  cancelledAt?: Date;
  payment: {
    provider?: 'stripe';
    providerPaymentId?: string;
    status: PaymentStatus;
    currency: string;
    paidAt?: Date;
    reconciliationRequired?: boolean;
    checkoutSessionCreationClaimedAt?: Date;
    providerPaidAt?: Date;
    requiresReview?: boolean;
    reviewReason?: PaymentReviewReason;
    reviewCreatedAt?: Date;
  };
  __v?: number;
  createdAt: Date;
  updatedAt: Date;
}

const orderItemSchema = new Schema<OrderItem>(
  {
    menuItemId: {
      type: Schema.Types.ObjectId,
      ref: 'MenuItem',
      required: true,
    },
    nameAtPurchase: {
      type: String,
      required: true,
      trim: true,
    },
    imageAtPurchase: String,
    categoryAtPurchase: {
      type: String,
      enum: MENU_ITEM_CATEGORIES,
    },
    priceCentsAtPurchase: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: 'Order item priceCentsAtPurchase must be an integer',
      },
    },
    quantity: {
      type: Number,
      required: true,
      min: 1,
    },
    subtotalCents: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: 'Order item subtotalCents must be an integer',
      },
    },
  },
  { _id: false },
);

const orderSchema = new Schema<Order>(
  {
    pickupNumber: { type: Number, min: 101, validate: Number.isSafeInteger },
    pickupDay: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    items: {
      type: [orderItemSchema],
      required: true,
      validate: {
        validator: (items: OrderItem[]) => items.length > 0,
        message: 'Order must include at least one item',
      },
    },
    totalCents: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: 'Order totalCents must be an integer',
      },
    },
    menuVersion: {
      type: Number,
      required: true,
    },
    checkoutIdempotencyKey: {
      type: String,
      trim: true,
    },
    checkoutUrl: {
      type: String,
      trim: true,
    },
    status: {
      type: String,
      enum: [
        'pending_payment',
        'confirmed',
        'preparing',
        'ready',
        'completed',
        'cancelled',
      ],
      required: true,
      default: 'pending_payment',
    },
    cancellationReason: {
      type: String,
      enum: [
        'payment_failed',
        'customer_abandoned_checkout',
        'archived_test_checkout',
        'staff_cancelled',
        'item_unavailable',
        'duplicate_order',
        'checkout_superseded',
        'other',
      ],
    },
    cancelledAt: Date,
    payment: {
      reconciliationRequired: Boolean,
      provider: {
        type: String,
        enum: ['stripe'],
      },
      providerPaymentId: {
        type: String,
        trim: true,
        index: true,
      },
      status: {
        type: String,
        enum: [
          'unpaid',
          'requires_payment',
          'paid',
          'failed',
          'cancelled',
          'refunded',
        ],
        required: true,
        default: 'unpaid',
      },
      currency: {
        type: String,
        required: true,
        trim: true,
        lowercase: true,
        default: 'aud',
      },
      paidAt: Date,
      checkoutSessionCreationClaimedAt: Date,
      providerPaidAt: Date,
      requiresReview: {
        type: Boolean,
        default: false,
      },
      reviewReason: {
        type: String,
        enum: [
          'stripe_paid_after_order_not_payable',
          'stripe_checkout_session_unknown',
          'stripe_paid_charge_unverified',
        ],
      },
      reviewCreatedAt: Date,
    },
  },
  { timestamps: true, optimisticConcurrency: true },
);

orderSchema.index({ userId: 1, createdAt: -1 });
orderSchema.index(
  { pickupDay: 1, pickupNumber: 1 },
  {
    unique: true,
    partialFilterExpression: {
      pickupDay: { $type: 'string' },
      pickupNumber: { $type: 'number' },
    },
  },
);
orderSchema.index({ status: 1, createdAt: 1, _id: 1 });
orderSchema.index(
  { userId: 1, checkoutIdempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: {
      checkoutIdempotencyKey: { $type: 'string' },
    },
  },
);

export const OrderModel = model<Order>('Order', orderSchema);
