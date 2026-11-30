export interface OrderItem {
  menuItemId: string;
  name: string;
  image?: string;
  priceCents: number;
  quantity: number;
  subtotalCents: number;
}

export interface Order {
  id: string;
  pickupNumber?: number;
  pickupDay?: string;
  items: OrderItem[];
  totalCents: number;
  menuVersion: number;
  status: OrderStatus;
  cancellationReason?: CancellationReason;
  cancelledAt?: string;
  version: number;
  payment?: {
    provider?: 'stripe';
    providerPaymentId?: string;
    status: PaymentStatus;
    currency: string;
    paidAt?: string;
    providerPaidAt?: string;
    requiresReview?: boolean;
    reviewReason?: string;
  };
  createdAt: string;
  updatedAt: string;
}

export type OrderStatus =
  | 'pending_payment'
  | 'confirmed'
  | 'preparing'
  | 'ready'
  | 'completed'
  | 'cancelled';

export type CancellationReason =
  | 'archived_test_checkout'
  | 'payment_failed'
  | 'customer_abandoned_checkout'
  | 'staff_cancelled'
  | 'item_unavailable'
  | 'duplicate_order'
  | 'checkout_superseded'
  | 'other';

export type PaymentStatus =
  | 'unpaid'
  | 'requires_payment'
  | 'paid'
  | 'failed'
  | 'cancelled'
  | 'refunded';
