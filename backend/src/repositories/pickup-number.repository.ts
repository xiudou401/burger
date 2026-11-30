import type { ClientSession } from 'mongoose';
import { PickupCounterModel } from '../models/pickup-counter.model';

const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Australia/Sydney',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export const pickupNumberRepository = {
  async ensureDay(paidAt: Date) {
    const parts = dayFormatter.formatToParts(paidAt);
    const part = (type: string) =>
      parts.find((entry) => entry.type === type)!.value;
    const day = `${part('year')}-${part('month')}-${part('day')}`;
    // Initialize outside the payment transaction to avoid concurrent first-insert races.
    await PickupCounterModel.updateOne(
      { _id: day },
      { $setOnInsert: { value: 100 } },
      { upsert: true },
    ).exec();
    return day;
  },

  async next(day: string, session: ClientSession) {
    const counter = await PickupCounterModel.findOneAndUpdate(
      { _id: day },
      { $inc: { value: 1 } },
      { returnDocument: 'after', session },
    ).exec();
    if (!counter) throw new Error('Pickup counter is not initialized');
    return counter.value;
  },
};
