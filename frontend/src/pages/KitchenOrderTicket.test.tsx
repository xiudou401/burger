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
  expect(screen.getByText('20 min')).toHaveAttribute(
    'aria-label',
    '20 min since ordered',
  );
  expect(screen.getByText('20 min').title).toContain('Long wait');
  expect(screen.queryByText('$24.00')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Mark collected' }));
  expect(props.onAdvance).toHaveBeenCalledWith('completed');
});

test('shows only the pickup number and age on current-day tickets', () => {
  renderTicket({
    order: { ...order, pickupNumber: 102, pickupDay: '2026-11-10' },
  });
  expect(screen.getByRole('link', { name: '#102' })).toHaveAttribute(
    'href',
    `/admin/orders/${order.id}`,
  );
  expect(screen.queryByText(/Reference/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Placed/)).not.toBeInTheDocument();
  expect(screen.queryByText('2026-11-10')).not.toBeInTheDocument();
});

test('keeps the full timestamp in a tooltip and displays a date for overnight tickets', () => {
  const { container, rerender, props } = renderTicket();
  expect(container.querySelector('time')).toBeNull();
  expect(screen.getByText('20 min').title).toContain('Placed');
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
  expect(screen.getByText('Overdue')).toBeInTheDocument();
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
  expect(screen.getByText(expected)).toHaveAttribute(
    'aria-label',
    `${expected} since ordered`,
  );
  if (minutes >= 1440) {
    expect(screen.getByText('Overdue')).toBeInTheDocument();
  }
  if (minutes >= 15)
    expect(screen.getByText(expected).title).toContain('Long wait');
});

test('handles invalid and future placement times without displaying invalid durations', () => {
  const { rerender, props } = renderTicket({
    order: { ...order, createdAt: 'invalid' },
  });
  expect(screen.getByLabelText('Order time unavailable')).toHaveTextContent(
    'Time unavailable',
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
  expect(screen.getByText('0 min')).toBeInTheDocument();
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

test('keeps every meal visible without truncating a large order', () => {
  const items = Array.from({ length: 12 }, (_, index) => ({
    ...order.items[0],
    menuItemId: `meal-${index}`,
    name: `Meal ${index}`,
  }));
  renderTicket({ order: { ...order, items } });
  expect(screen.getAllByRole('listitem')).toHaveLength(12);
  expect(screen.getByText('Meal 11')).toBeVisible();
});

test('retains the pickup day across Sydney midnight even for a short wait', () => {
  renderTicket({
    now: Date.parse('2026-11-10T13:02:00Z'),
    order: {
      ...order,
      pickupNumber: 101,
      pickupDay: '2026-11-10',
      createdAt: '2026-11-10T12:58:00Z',
    },
  });
  expect(screen.getByText('4 min')).toBeInTheDocument();
  expect(screen.getByText('2026-11-10')).toBeInTheDocument();
  expect(screen.getByText('Overdue')).toBeInTheDocument();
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
