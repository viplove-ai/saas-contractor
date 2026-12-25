import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PickItem, WorkDay, WorkLogPayload } from './types';
import { WorkDoneStep } from './WorkDoneStep';

const saved: WorkLogPayload[] = [];

vi.mock('./api', () => ({
  useSkillCategories: () => ({ data: [] }),
  useUnits: () => ({ data: [{ id: '60000000-0000-0000-0000-000000000001', code: 'SQM', name: 'Square metre' }] }),
  useDeleteWorkLog: () => ({ mutateAsync: vi.fn(), isPending: false, isError: false }),
  useSaveWorkLog: () => ({
    mutateAsync: (payload: WorkLogPayload) => {
      saved.push(payload);
      return Promise.resolve({ outcome: 'SENT' });
    },
    isPending: false,
    isError: false,
  }),
}));

const SITE = '31000000-0000-0000-0000-000000000001';
const RAMESH = 'a0000000-0000-0000-0000-000000000001';
const SURESH = 'a0000000-0000-0000-0000-000000000002';

function item(id: string, number: string, description: string, lastWorkedOn: string | null): PickItem {
  return {
    boqItemId: id,
    itemNumber: number,
    description,
    category: null,
    unitId: null,
    unitCode: 'cum',
    contractQuantity: 1050,
    completedQuantity: 412,
    lastWorkedOn,
  };
}

const ITEMS = [
  item('70000000-0000-0000-0000-000000000021', '2.1', 'Earthwork in excavation', null),
  item('70000000-0000-0000-0000-000000000041', '4.1', 'PCC 1:4:8 in foundation', '2026-12-05'),
];

let day: WorkDay;

function renderStep(readOnly = false) {
  return render(
    <MemoryRouter>
      <WorkDoneStep
        siteId={SITE}
        siteLabel="Site A"
        date="2026-12-06"
        day={day}
        loading={false}
        items={ITEMS}
        itemsLoading={false}
        itemsError={undefined}
        charged={[]}
        readOnly={readOnly}
        measuring={undefined}
      />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  saved.length = 0;
  day = {
    siteId: SITE,
    date: '2026-12-06',
    usesOutsourcedLabour: false,
    signed: false,
    logs: [],
    roll: [
      { workerId: RAMESH, workerName: 'Ramesh', workerCode: 'W-1', skillCategoryId: null, dayUnits: 1, allocated: 0 },
      { workerId: SURESH, workerName: 'Suresh', workerCode: 'W-2', skillCategoryId: null, dayUnits: 1, allocated: 0.5 },
    ],
  };
});

describe('WorkDoneStep', () => {
  it('lists the items worked here lately first, and searches any word', () => {
    renderStep();
    fireEvent.click(screen.getByRole('button', { name: 'Choose item from list' }));

    const groups = screen.getAllByText(/WORKED HERE LATELY|EVERYTHING ELSE/);
    expect(groups[0]).toHaveTextContent('WORKED HERE LATELY');
    fireEvent.change(screen.getByPlaceholderText(/Item number or any word/), { target: { value: 'excav' } });
    expect(screen.queryByText('PCC 1:4:8 in foundation')).not.toBeInTheDocument();
    expect(screen.getByText('Earthwork in excavation')).toBeInTheDocument();
  });

  it('saves an item with its quantity and each man with what is left of his day', async () => {
    renderStep();
    fireEvent.click(screen.getByRole('button', { name: 'Choose item from list' }));
    fireEvent.click(screen.getByText('PCC 1:4:8 in foundation'));
    fireEvent.change(screen.getByLabelText(/Quantity today/), { target: { value: '6.5' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ramesh' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Suresh' }));
    // Suresh is already half a day on another item: no full day is offered for him.
    expect(screen.getAllByRole('button', { name: 'Full day' })).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(await screen.findByText('4.1 recorded.')).toBeInTheDocument();

    expect(saved[0]).toMatchObject({
      siteId: SITE,
      date: '2026-12-06',
      boqItemId: ITEMS[1]!.boqItemId,
      reportedQuantity: 6.5,
      labour: [
        { workerId: RAMESH, dayShare: 1 },
        { workerId: SURESH, dayShare: 0.5 },
      ],
      version: null,
    });
    // Back on the list, ready for the next item.
    expect(screen.getByText('Work done today')).toBeInTheDocument();
  });

  it('keeps a blank quantity blank rather than zero', async () => {
    renderStep();
    fireEvent.click(screen.getByRole('button', { name: 'Choose item from list' }));
    fireEvent.click(screen.getByText('Earthwork in excavation'));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await screen.findByText('2.1 recorded.');
    expect(saved[0]!.reportedQuantity).toBeNull();
  });

  it('records ad hoc work in its own words, with no item behind it', async () => {
    renderStep();
    fireEvent.click(screen.getByRole('button', { name: 'Ad hoc work' }));
    expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('What was the work'), { target: { value: ' Site clearance ' } });
    fireEvent.change(screen.getByLabelText(/Quantity today/), { target: { value: '40' } });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    expect(await screen.findByText('Site clearance recorded.')).toBeInTheDocument();
    expect(saved[0]).toMatchObject({
      boqItemId: null,
      adhocDescription: 'Site clearance',
      adhocUnitId: null,
      reportedQuantity: 40,
    });
  });

  it('offers ad hoc work from the item list too', () => {
    renderStep();
    fireEvent.click(screen.getByRole('button', { name: 'Choose item from list' }));
    fireEvent.click(screen.getByRole('button', { name: 'Not in the list: ad hoc work' }));
    expect(screen.getByLabelText('What was the work')).toBeInTheDocument();
  });

  it('offers nothing to add once the day is signed', () => {
    day = { ...day, signed: true };
    renderStep();
    expect(screen.queryByRole('button', { name: /Choose item from list/ })).not.toBeInTheDocument();
    expect(screen.getByText(/signed, so its work is claimed/)).toBeInTheDocument();
  });
  it('has no Save item button, only Done and Discard', () => {
    renderStep();
    fireEvent.click(screen.getByRole('button', { name: 'Choose item from list' }));
    fireEvent.click(screen.getByText('PCC 1:4:8 in foundation'));
    expect(screen.queryByRole('button', { name: /Save/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Discard' })).toBeInTheDocument();
  });
});
