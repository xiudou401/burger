import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import OrderDetails from './OrderDetails';
import { useOrderDetailsPage } from './hooks/useOrderDetailsPage';
import type { Order } from '../types/order';

vi.mock('./hooks/useOrderDetailsPage', () => ({
  useOrderDetailsPage: vi.fn(),
  isConfirmedStripeOrder: () => true,
}));
vi.mock('../components/Auth/AccountBar', () => ({ default: () => null }));
vi.mock('../store/cart/hooks/useCartActions', () => ({
  useCartActions: () => ({ clearCart: vi.fn() }),
}));
vi.mock('../store/cart/hooks/useCartSelector', () => ({
  useCartSelector: () => [],
}));
vi.mock('../store/auth/hooks/useAuth', () => ({ useAuth: () => null }));

const order: Order = {
  id: '507f1f77bcf86cd799439012',
  version: 1,
  status: 'confirmed',
  items: [],
  totalCents: 2400,
  menuVersion: 1,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
  payment: { status: 'paid', currency: 'aud' },
};

test('shows the pickup number prominently with its day and permanent reference', () => {
  vi.mocked(useOrderDetailsPage).mockReturnValue({
    order: { ...order, pickupNumber: 102, pickupDay: '2026-12-01' },
    isLoading: false,
    error: null,
  });
  render(
    <MemoryRouter>
      <OrderDetails />
    </MemoryRouter>,
  );
  expect(
    screen.getByRole('heading', { name: 'Pickup #102' }),
  ).toBeInTheDocument();
  expect(screen.getByText('Pickup date: 2026-12-01')).toBeInTheDocument();
  expect(screen.getByText('Order #439012')).toBeInTheDocument();
});

test('keeps old orders readable without inventing a pickup number', () => {
  vi.mocked(useOrderDetailsPage).mockReturnValue({
    order,
    isLoading: false,
    error: null,
  });
  render(
    <MemoryRouter>
      <OrderDetails />
    </MemoryRouter>,
  );
  expect(
    screen.getByRole('heading', { name: 'Order details' }),
  ).toBeInTheDocument();
  expect(screen.queryByText(/Pickup #/)).not.toBeInTheDocument();
});
