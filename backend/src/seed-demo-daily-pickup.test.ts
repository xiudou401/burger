import mongoose from 'mongoose';
import { appendDemoDailyOrders } from '../scripts/seedDemoMonth';
import { OrderModel } from './models/order.model';
import { pickupNumberRepository } from './repositories/pickup-number.repository';

describe('daily demo pickup numbers', () => {
  const session = {} as mongoose.ClientSession;
  const makeOrders = () =>
    ['paid', 'paid', 'cancelled', 'requires_payment'].map((status, index) => ({
      userId: new mongoose.Types.ObjectId('507f1f77bcf86cd799439011'),
      items: [
        {
          menuItemId: new mongoose.Types.ObjectId(),
          nameAtPurchase: 'Burger',
          priceCentsAtPurchase: 1200,
          quantity: 1,
          subtotalCents: 1200,
        },
      ],
      totalCents: 1200,
      menuVersion: 1,
      checkoutIdempotencyKey: `demo-daily-v1-2026-12-01-${String(index).padStart(2, '0')}`,
      status:
        status === 'paid'
          ? 'confirmed'
          : status === 'cancelled'
            ? 'cancelled'
            : 'pending_payment',
      payment: {
        provider: 'stripe',
        providerPaymentId: `demo_daily_2026-12-01_${index}`,
        status,
        currency: 'aud',
      },
      createdAt: new Date('2026-11-30T22:00:00Z'),
      updatedAt: new Date('2026-11-30T22:00:00Z'),
    })) as Parameters<typeof appendDemoDailyOrders>[0];

  beforeEach(() => {
    jest
      .spyOn(mongoose.connection, 'transaction')
      .mockImplementation(async (work) => work(session));
    jest
      .spyOn(OrderModel, 'countDocuments')
      .mockReturnValue({ session: jest.fn().mockResolvedValue(0) } as never);
    jest.spyOn(OrderModel, 'insertMany').mockResolvedValue([] as never);
    jest
      .spyOn(pickupNumberRepository, 'ensureDay')
      .mockResolvedValue('2026-12-01');
    jest
      .spyOn(pickupNumberRepository, 'next')
      .mockResolvedValueOnce(103)
      .mockResolvedValueOnce(104);
  });
  afterEach(() => jest.restoreAllMocks());

  test('uses the shared counter and insertion transaction only for paid orders', async () => {
    const orders = makeOrders();
    await expect(appendDemoDailyOrders(orders)).resolves.toEqual({
      inserted: 4,
      stored: 4,
      skipped: false,
    });
    expect(pickupNumberRepository.next).toHaveBeenCalledTimes(2);
    expect(pickupNumberRepository.next).toHaveBeenCalledWith(
      '2026-12-01',
      session,
    );
    const inserted = jest.mocked(OrderModel.insertMany).mock
      .calls[0][0] as unknown as typeof orders;
    expect(inserted[0]).toMatchObject({
      pickupNumber: 103,
      pickupDay: '2026-12-01',
    });
    expect(inserted[1]).toMatchObject({
      pickupNumber: 104,
      pickupDay: '2026-12-01',
    });
    expect(inserted[2].pickupNumber).toBeUndefined();
    expect(inserted[3].pickupNumber).toBeUndefined();
    expect(OrderModel.insertMany).toHaveBeenCalledWith(inserted, {
      session,
      timestamps: false,
    });
    expect(orders[0].pickupNumber).toBeUndefined();
  });

  test('skips an existing daily batch without consuming any numbers', async () => {
    jest
      .mocked(OrderModel.countDocuments)
      .mockReturnValue({ session: jest.fn().mockResolvedValue(12) } as never);
    await expect(appendDemoDailyOrders(makeOrders())).resolves.toEqual({
      inserted: 0,
      stored: 12,
      skipped: true,
    });
    expect(pickupNumberRepository.next).not.toHaveBeenCalled();
    expect(OrderModel.insertMany).not.toHaveBeenCalled();
  });

  test('rebuilds numbered copies when a transaction callback is retried', async () => {
    const orders = makeOrders();
    jest
      .mocked(pickupNumberRepository.next)
      .mockResolvedValueOnce(105)
      .mockResolvedValueOnce(106);
    jest
      .mocked(OrderModel.insertMany)
      .mockRejectedValueOnce(new Error('Retry transaction'));
    jest
      .mocked(mongoose.connection.transaction)
      .mockImplementationOnce(async (work) => {
        await expect(work(session)).rejects.toThrow('Retry transaction');
        return work(session);
      });
    await appendDemoDailyOrders(orders);
    const second = jest.mocked(OrderModel.insertMany).mock
      .calls[1][0] as unknown as typeof orders;
    expect(second[0].pickupNumber).toBe(105);
    expect(second[1].pickupNumber).toBe(106);
    expect(orders[0].pickupNumber).toBeUndefined();
  });
});
