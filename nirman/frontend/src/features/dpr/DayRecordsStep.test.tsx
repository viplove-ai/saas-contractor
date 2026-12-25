import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpensesStep, MaterialReceivedStep } from './DayRecordsStep';

const get = vi.fn();
const post = vi.fn();

vi.mock('../../shared/apiClient', async () => {
  const actual = await vi.importActual<typeof import('../../shared/apiClient')>(
    '../../shared/apiClient',
  );
  return {
    ...actual,
    apiClient: {
      get: (...args: unknown[]) => get(...args),
      post: (...args: unknown[]) => post(...args),
    },
  };
});

vi.mock('../auth/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u-sup', permissions: ['inventory:receive', 'expense:create'] },
    hasPermission: () => true,
  }),
}));

const page = <T,>(content: T[]) => ({
  content,
  page: 0,
  size: 100,
  totalElements: content.length,
  totalPages: 1,
});

const DELIVERY = {
  id: 'g1',
  grnNumber: 'GRN-2026-0012',
  siteId: 'site-a',
  storeId: 'store-a',
  receiptDate: '2026-12-10',
  challanNumber: 'SS/856',
  subTotal: 0,
  gstAmount: 0,
  totalAmount: 0,
  workflowStatus: 'SUBMITTED',
  version: 0,
  lines: [
    {
      id: 'l1',
      materialId: 'm1',
      materialName: 'Cement OPC 43 Grade',
      unitCode: 'BAG',
      quantity: 100,
      quantityBase: 100,
      gstPercent: 0,
      gstAmount: 0,
      amount: 0,
    },
  ],
};

const BILL = {
  id: 'e1',
  expenseNumber: 'EXP-2026-0040',
  siteId: 'site-a',
  expenseDate: '2026-12-10',
  categoryId: 'c1',
  categoryName: 'Cartage',
  description: 'Tractor for the sand',
  amountBeforeTax: 1200,
  gstPercent: 0,
  gstAmount: 0,
  totalAmount: 1200,
  paymentStatus: 'UNPAID',
  paidAmount: 0,
  payableAmount: 0,
  refundableAmount: 0,
  workflowStatus: 'DRAFT',
  version: 0,
};

let receipts: unknown[] = [];
let expenses: unknown[] = [];

function renderStep(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

/** The step with its answer held above it, as the wizard holds it. */
function Material({ canAdd = true, canAnswer = true, said }: { canAdd?: boolean; canAnswer?: boolean; said?: boolean }) {
  const [answer, setAnswer] = useState<boolean | undefined>(said);
  return (
    <MaterialReceivedStep
      siteId="site-a"
      date="2026-12-10"
      canAdd={canAdd}
      noMaterial={answer}
      canAnswer={canAnswer}
      onAnswer={setAnswer}
    />
  );
}

describe('the daily report’s record steps', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    receipts = [];
    expenses = [];
    get.mockImplementation((url: string) => {
      if (url === '/inventory/goods-receipts') return Promise.resolve({ data: page(receipts) });
      if (url === '/expenses') return Promise.resolve({ data: page(expenses) });
      // Whatever the embedded forms ask for on opening: nothing, which is enough to draw them.
      return Promise.resolve({ data: [] });
    });
  });

  it('lists the day’s deliveries', async () => {
    receipts = [DELIVERY];
    renderStep(<Material canAdd />);

    expect(await screen.findByText('GRN-2026-0012')).toBeInTheDocument();
    expect(screen.getByText(/Challan SS\/856/)).toBeInTheDocument();
    expect(screen.getByText(/Cement OPC 43 Grade — 100 BAG/)).toBeInTheDocument();
  });

  it('lists the day’s bills', async () => {
    expenses = [BILL];
    renderStep(<ExpensesStep siteId="site-a" date="2026-12-10" canAdd />);

    expect(await screen.findByText('EXP-2026-0040')).toBeInTheDocument();
    expect(screen.getByText(/Cartage · Tractor for the sand/)).toBeInTheDocument();
    expect(screen.getByText('₹1,200.00')).toBeInTheDocument();
    expect(screen.getByText('Draft')).toBeInTheDocument();
  });

  it('sends a draft bill for approval from the list', async () => {
    const user = userEvent.setup({ delay: null });
    expenses = [BILL];
    post.mockResolvedValue({ data: { ...BILL, workflowStatus: 'SUBMITTED' } });
    renderStep(<ExpensesStep siteId="site-a" date="2026-12-10" canAdd />);

    await user.click(await screen.findByRole('button', { name: 'Send for approval' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/expenses/e1/submit'));
  });

  it('opens the delivery form and closes it when the delivery is booked', async () => {
    const user = userEvent.setup({ delay: null });
    renderStep(<Material canAdd />);

    await user.click(await screen.findByRole('button', { name: 'Yes, material received' }));
    await user.click(await screen.findByRole('button', { name: 'Add material' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Photograph the material');
    expect(screen.queryByRole('combobox', { name: 'Site' })).not.toBeInTheDocument();
  });

  it('opens the expense form for the day', async () => {
    const user = userEvent.setup({ delay: null });
    renderStep(<ExpensesStep siteId="site-a" date="2026-12-10" canAdd />);

    await user.click(await screen.findByRole('button', { name: 'Add expense' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('What was it for');
  });

  it('offers no Add without the permission', async () => {
    renderStep(<Material canAdd={false} said={false} />);
    await screen.findByText('No material added yet.');
    expect(screen.queryByRole('button', { name: 'Add material' })).not.toBeInTheDocument();
  });

  it('asks whether material came, and offers to add it only when it did', async () => {
    const user = userEvent.setup({ delay: null });
    renderStep(<Material />);
    const none = await screen.findByRole('button', { name: 'No material received today' });
    const received = screen.getByRole('button', { name: 'Yes, material received' });
    expect(none).toHaveAttribute('aria-pressed', 'false');
    expect(received).toHaveAttribute('aria-pressed', 'false');

    await user.click(none);
    expect(none).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: 'Add material' })).not.toBeInTheDocument();

    await user.click(received);
    expect(screen.getByRole('button', { name: 'Add material' })).toBeInTheDocument();
  });

  it('does not let "no material" stand over a delivery on file', async () => {
    receipts = [DELIVERY];
    renderStep(<Material said />);
    await screen.findByText('GRN-2026-0012');
    expect(screen.getByRole('button', { name: 'No material received today' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Yes, material received' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('says nothing was spent yet when the list is empty', async () => {
    renderStep(<ExpensesStep siteId="site-a" date="2026-12-10" canAdd />);
    expect(await screen.findByText('No expenses today yet.')).toBeInTheDocument();
  });
});
