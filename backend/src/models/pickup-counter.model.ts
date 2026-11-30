import { model, Schema } from 'mongoose';

const schema = new Schema<{ _id: string; value: number }>({
  _id: { type: String, required: true },
  value: { type: Number, required: true, min: 100 },
});

export const PickupCounterModel = model('PickupCounter', schema);
