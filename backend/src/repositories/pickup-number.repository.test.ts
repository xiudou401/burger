import type { ClientSession } from 'mongoose';
import { PickupCounterModel } from '../models/pickup-counter.model';
import { pickupNumberRepository } from './pickup-number.repository';

jest.mock('../models/pickup-counter.model', () => ({
  PickupCounterModel: { updateOne: jest.fn(), findOneAndUpdate: jest.fn() },
}));

beforeEach(() => jest.clearAllMocks());

test.each([
  ['2026-11-30T12:59:00Z', '2026-11-30'],
  ['2026-11-30T13:00:00Z', '2026-12-01'],
  ['2026-06-01T13:59:00Z', '2026-06-01'],
  ['2026-06-01T14:00:00Z', '2026-06-02'],
])('initializes the Sydney payment day for %s as %s', async (time, day) => {
  jest
    .mocked(PickupCounterModel.updateOne)
    .mockReturnValue({ exec: jest.fn().mockResolvedValue({}) } as never);
  await expect(pickupNumberRepository.ensureDay(new Date(time))).resolves.toBe(
    day,
  );
  expect(PickupCounterModel.updateOne).toHaveBeenCalledWith(
    { _id: day },
    { $setOnInsert: { value: 100 } },
    { upsert: true },
  );
});

test('increments inside the payment transaction without resetting or wrapping the counter', async () => {
  const session = {} as ClientSession;
  jest.mocked(PickupCounterModel.findOneAndUpdate).mockReturnValue({
    exec: jest.fn().mockResolvedValue({ value: 1000 }),
  } as never);
  await expect(
    pickupNumberRepository.next('2026-12-01', session),
  ).resolves.toBe(1000);
  expect(PickupCounterModel.findOneAndUpdate).toHaveBeenCalledWith(
    { _id: '2026-12-01' },
    { $inc: { value: 1 } },
    { returnDocument: 'after', session },
  );
});

test('does not silently issue a number if the daily counter is missing', async () => {
  jest
    .mocked(PickupCounterModel.findOneAndUpdate)
    .mockReturnValue({ exec: jest.fn().mockResolvedValue(null) } as never);
  await expect(
    pickupNumberRepository.next('2026-12-01', {} as ClientSession),
  ).rejects.toThrow('Pickup counter is not initialized');
});
