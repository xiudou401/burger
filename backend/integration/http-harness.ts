import mongoose from 'mongoose';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

export async function startTestApi(frontendOrigin = 'http://127.0.0.1:5173') {
  const uri = process.env.BURGER_INTEGRATION_URI;
  if (
    !uri ||
    !/^mongodb:\/\/127\.0\.0\.1:\d+\/burger_integration\?replicaSet=burger-integration$/.test(
      uri,
    )
  ) {
    throw new Error('Use the isolated integration runner');
  }
  Object.assign(process.env, {
    NODE_ENV: 'test',
    MONGO_URI: uri,
    JWT_SECRET: randomUUID() + randomUUID(),
    FRONTEND_URL: frontendOrigin,
    TRUSTED_ORIGINS: frontendOrigin,
    API_URL: 'http://127.0.0.1:5001',
    RESEND_API_KEY: '',
    EMAIL_FROM: '',
    OPENAI_API_KEY: '',
    GOOGLE_CLIENT_ID: '',
    GOOGLE_CLIENT_SECRET: '',
    STRIPE_SECRET_KEY:
      process.env.BURGER_INTEGRATION_SUITE === 'stripe'
        ? process.env.STRIPE_TEST_SECRET_KEY
        : '',
    STRIPE_WEBHOOK_SECRET: `whsec_${randomUUID()}`,
    STRIPE_SUCCESS_URL: `${frontendOrigin}/payment/return?payment=success`,
    STRIPE_CANCEL_URL: `${frontendOrigin}/payment/return?payment=cancelled`,
    S3_MENU_IMAGES_BUCKET: '',
  });
  await mongoose.connect(uri);
  const { default: app } = await import('../src/app');
  const { initializeRealtimeServer } =
    await import('../src/services/realtime.service');
  const server = createServer(app);
  const io = initializeRealtimeServer(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('API port missing');
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: async () => {
      await new Promise<void>((resolve) => io.close(() => resolve()));
      if (server.listening)
        await new Promise<void>((resolve) => server.close(() => resolve()));
      await mongoose.disconnect();
    },
  };
}
