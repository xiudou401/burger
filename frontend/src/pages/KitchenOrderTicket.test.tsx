import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { Order } from '../types/order';
import KitchenOrderTicket from './KitchenOrderTicket';

const now = new Date('2026-11-10T02:00:00Z').getTime();
const order: Order = {
  id: 'order-123456',
  status: 'ready',
  version: 1,
  items: [
    {
      menuItemId: 'meal-1',
      name: 'Classic Burger',
      quantity: 2,
      priceCents: 1200,
      subtotalCents: 2400,
    },
  ],
  totalCents: 2400,
  menuVersion: 1,
  createdAt: '2026-11-10T01:40:00Z',
  updatedAt: '2026-11-10T01:59:00Z',
};
const renderTicket = (overrides = {}) => {
  const props = {
    order,
    now,
    nextStatuses: ['completed'] as Array<'completed' | 'cancelled'>,
    isUpdating: false,
    isOnline: true,
    onAdvance: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  };
  const view = render(
    <MemoryRouter>
      <KitchenOrderTicket {...props} />
    </MemoryRouter>,
  );
  return { props, ...view };
};

test('emphasizes age and fulfillment action without showing kitchen prices', () => {
  const { props } = renderTicket();
  expect(screen.getByText('20 min since ordered')).toBeInTheDocument();
  expect(screen.getByText('Long wait')).toBeInTheDocument();
  expect(screen.queryByText('$24.00')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Mark collected' }));
  expect(props.onAdvance).toHaveBeenCalledWith('completed');
});

test('prioritizes the pickup number while preserving reference and day for older tickets', () => {
  renderTicket({
    order: { ...order, pickupNumber: 102, pickupDay: '2026-11-10' },
  });
  expect(screen.getByRole('link', { name: 'Pickup #102' })).toHaveAttribute(
    'href',
    `/admin/orders/${order.id}`,
  );
  expect(
    screen.getByText('Reference #123456 / 2026-11-10'),
  ).toBeInTheDocument();
});

test('renders the original placement timestamp and includes a date for overnight tickets', () => {
  const { container, rerender, props } = renderTicket();
  expect(container.querySelector('time')).toHaveAttribute(
    'datetime',
    order.createdAt,
  );
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  rerender(
    <MemoryRouter>
      <KitchenOrderTicket
        {...props}
        order={{ ...order, createdAt: yesterday.toISOString() }}
      />
    </MemoryRouter>,
  );
  expect(container.querySelector('time')?.textContent).toContain('2026');
});

test.each([
  [0, '0 min'],
  [59, '59 min'],
  [60, '1h'],
  [80, '1h 20m'],
  [120, '2h'],
  [1439, '23h 59m'],
  [1440, '1 day'],
  [2880, '2 days'],
  [257387, '178 days'],
])('formats %i elapsed minutes as %s', (minutes, expected) => {
  renderTicket({
    order: {
      ...order,
      createdAt: new Date(now - minutes * 60_000).toISOString(),
    },
  });
  expect(screen.getByText(`${expected} since ordered`)).toBeInTheDocument();
  if (minutes >= 1440) {
    expect(screen.getByText('Overdue')).toBeInTheDocument();
    expect(screen.queryByText('Long wait')).not.toBeInTheDocument();
  } else if (minutes >= 15)
    expect(screen.getByText('Long wait')).toBeInTheDocument();
  else expect(screen.queryByText('Long wait')).not.toBeInTheDocument();
});

test('handles invalid and future placement times without displaying invalid durations', () => {
  const { rerender, props } = renderTicket({
    order: { ...order, createdAt: 'invalid' },
  });
  expect(screen.getAllByText('Order time unavailable').length).toBeGreaterThan(
    0,
  );
  expect(screen.queryByText('Overdue')).not.toBeInTheDocument();
  rerender(
    <MemoryRouter>
      <KitchenOrderTicket
        {...props}
        order={{ ...order, createdAt: new Date(now + 60_000).toISOString() }}
      />
    </MemoryRouter>,
  );
  expect(screen.getByText('0 min since ordered')).toBeInTheDocument();
});

test('only disables the ticket that is submitting or offline', () => {
  const { rerender, props } = renderTicket({ isUpdating: true });
  expect(screen.getByRole('button', { name: 'Updating...' })).toBeDisabled();
  rerender(
    <MemoryRouter>
      <KitchenOrderTicket {...props} isUpdating={false} isOnline={false} />
    </MemoryRouter>,
  );
  expect(screen.getByRole('button', { name: 'Mark collected' })).toBeDisabled();
});

test('keeps cancellation behind an accessible disclosure and closes on Escape', () => {
  const { props } = renderTicket({ nextStatuses: ['completed', 'cancelled'] });
  const options = screen.getByRole('button', {
    name: 'Options for order 123456',
  });
  expect(
    screen.queryByRole('button', { name: 'Cancel order' }),
  ).not.toBeInTheDocument();
  fireEvent.click(options);
  fireEvent.keyDown(options, { key: 'Escape' });
  expect(options).toHaveFocus();
  expect(
    screen.queryByRole('button', { name: 'Cancel order' }),
  ).not.toBeInTheDocument();
  fireEvent.click(options);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel order' }));
  expect(props.onCancel).toHaveBeenCalledTimes(1);
});
