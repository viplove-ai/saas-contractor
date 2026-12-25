import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DprWizardPage } from './DprWizardPage';
import type { WorkDay, WorkLog } from '../worklog/types';
import type { BoqItem, Dpr, DprPrefill, DprWorkflow, Site } from './types';

const get = vi.fn();
const post = vi.fn();
const put = vi.fn();
const del = vi.fn();

vi.mock('../../shared/apiClient', async () => {
  const actual = await vi.importActual<typeof import('../../shared/apiClient')>(
    '../../shared/apiClient',
  );
  return {
    ...actual,
    apiClient: {
      get: (...args: unknown[]) => get(...args),
      post: (...args: unknown[]) => post(...args),
      put: (...args: unknown[]) => put(...args),
      delete: (...args: unknown[]) => del(...args),
    },
  };
});

/** A supervisor: he records what the day was, and may name a material at the gate. */
const SUPERVISOR = ['dpr:draft', 'dpr:delete', 'inventory:receive', 'masterdata:provisional'];
/** The engineer, who owns the half of the report that claims work — and the signature. */
const ENGINEER = [...SUPERVISOR, 'dpr:verify'];

/**
 * Who is looking at the screen, set per test.
 *
 * <p>The wizard is two screens now, and which one it is turns entirely on {@code dpr:verify}.
 * Read at render rather than at import, so a test can change it.</p>
 */
let permissions: string[] = SUPERVISOR;

vi.mock('../auth/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u-sup', permissions },
    hasPermission: (code: string) => permissions.includes(code),
  }),
}));

const SITES: Site[] = [{ id: 'site-a', code: 'KSN-A', name: 'Kausani Main Block' }];

const BOQ_ITEMS: BoqItem[] = [
  {
    id: 'boq-brick',
    projectId: 'p1',
    itemNumber: 'B-003',
    description: 'Brickwork 1:4 in superstructure',
    synthetic: false,
  },
];

/** The seeded 10 June: three men on the muster, unverified, and a cartage bill. */
function prefill(overrides: Partial<DprPrefill> = {}): DprPrefill {
  return {
    siteId: 'site-a',
    siteName: 'Kausani Main Block',
    reportDate: '2025-06-10',
    reportExists: false,
    outsourcedLabour: { enabled: false, headCount: 0, manHours: 0, lines: [] },
    labour: {
      presentCount: 3,
      absentCount: 0,
      regularHours: 21,
      overtimeHours: 1,
      cost: 1875,
      unverifiedCost: 1875,
      recordCount: 3,
      unverifiedCount: 3,
      lines: [
        {
          skillCategoryName: 'Mason',
          labourSupplierName: 'Nainital Labour Suppliers',
          headCount: 2,
          regularHours: 14,
          overtimeHours: 1,
        },
      ],
    },
    material: {
      receivedValue: 41000,
      consumedValue: 3200,
      receiptCount: 1,
      issueCount: 2,
      lines: [],
    },
    expense: {
      totalBooked: 1800,
      costIncurred: 1800,
      materialPurchases: 0,
      labourDisbursements: 0,
      refundableDeposits: 0,
      expenseCount: 1,
      unapprovedCount: 1,
    },
    labourCostProvisional: true,
    suggestedWorkItems: [
      {
        boqItemId: 'boq-brick',
        itemNumber: 'B-003',
        description: 'Brickwork 1:4 in superstructure',
        because: 'material issued',
      },
    ],
    caveat: 'Material received is inventory; only material consumed is cost.',
    ...overrides,
  };
}

/** A day where nothing at all was recorded — no muster, no material, no bill. */
function quietDay(overrides: Partial<DprPrefill> = {}): DprPrefill {
  const base = prefill(overrides);
  return {
    ...base,
    labour: { ...base.labour, presentCount: 0, recordCount: 0, unverifiedCount: 0, lines: [] },
    material: { ...base.material, receiptCount: 0, issueCount: 0, lines: [] },
    expense: { ...base.expense, expenseCount: 0, unapprovedCount: 0 },
    labourCostProvisional: false,
    suggestedWorkItems: [],
    ...overrides,
  };
}

/** A draft left half-written: one work line, the day written up, nothing sent. */
function existingDraft(status: DprWorkflow = 'DRAFT', overrides: Partial<Dpr> = {}): Dpr {
  return {
    id: 'dpr-existing',
    dprNumber: 'DPR-2025-0006',
    siteId: 'site-a',
    siteName: 'Kausani Main Block',
    projectId: 'p1',
    reportDate: '2025-06-10',
    siteOperational: true,
    workflowStatus: status,
    snapshotFrozen: status !== 'DRAFT',
    instructionsReceived: 'The junior engineer asked for the sill course to be re-checked',
    version: 3,
    revision: 0,
    workItems: [
      {
        id: 'wi-1',
        activity: 'Brickwork on the north wall',
        sortOrder: 0,
        measured: false,
      },
    ],
    labour: [],
    machinery: [],
    photos: [],
    ...overrides,
  };
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <DprWizardPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/** The day's work log, item by item — what the report's first step lists. Empty by default. */
let workDay: WorkDay;

function emptyWorkDay(): WorkDay {
  return {
    siteId: 'site-a',
    date: '2025-06-10',
    usesOutsourcedLabour: false,
    signed: false,
    logs: [],
    roll: [
      { workerId: 'w-1', workerName: 'Karam Singh', workerCode: 'W-101', skillCategoryId: null, dayUnits: 1, allocated: 0 },
    ],
  };
}

/** The brickwork, logged by the site at 4.5 cum with one man on it all day. */
function brickworkLog(overrides: Partial<WorkLog> = {}): WorkLog {
  return {
    id: 'log-brick',
    siteId: 'site-a',
    date: '2025-06-10',
    boqItemId: 'boq-brick',
    itemNumber: 'B-003',
    description: 'Brickwork 1:4 in superstructure',
    unitId: null,
    unitCode: 'cum',
    reportedQuantity: 4.5,
    workLocation: 'North wall',
    remarks: null,
    labour: [{ workerId: 'w-1', workerName: 'Karam Singh', workerCode: 'W-101', dayShare: 1 }],
    trades: [],
    menOnItem: 1,
    version: 0,
    ...overrides,
  };
}

/** The muster the third step embeds: nobody on it, which is enough to draw it. */
const EMPTY_ROSTER = {
  siteId: 'site-a',
  date: '2025-06-10',
  standardShiftHours: 8,
  overtimeReasonRequiredAboveHours: 4,
  periodLocked: false,
  reportApproved: false,
  markableFrom: '2024-12-01',
  entries: [],
};

function mockGets(data: DprPrefill = prefill(), report: Dpr = existingDraft()) {
  get.mockImplementation((url: string) => {
    if (url === '/work-logs') return Promise.resolve({ data: workDay });
    if (url === '/attendance/roster') return Promise.resolve({ data: EMPTY_ROSTER });
    if (url === '/inventory/goods-receipts' || url === '/expenses') {
      return Promise.resolve({ data: { content: [], page: 0, size: 100, totalElements: 0, totalPages: 0 } });
    }
    if (url === '/work-logs/items') return Promise.resolve({ data: [] });
    if (url === '/skill-categories') return Promise.resolve({ data: [] });
    if (url === '/sites') return Promise.resolve({ data: SITES });
    if (url === '/boq-items') return Promise.resolve({ data: BOQ_ITEMS });
    if (url === '/dprs/prefill') return Promise.resolve({ data });
    if (url === `/dprs/${report.id}`) return Promise.resolve({ data: report });
    return Promise.reject(new Error(`unexpected GET ${url}`));
  });
}

/** Small enough to pass the compressor straight through, which is all jsdom can manage. */
function sitePhoto(): File {
  return new File([new Uint8Array([1, 2, 3])], 'work-face.jpg', { type: 'image/jpeg' });
}

/** Once the day has loaded the steps can be moved through; until then Next waits. */
async function ready() {
  await waitFor(() => expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled());
}

/** Taps a step on the step bar, which saves the step being left, like Next does. */
async function openStep(user: ReturnType<typeof userEvent.setup>, label: string) {
  await user.click(screen.getByRole('button', { name: label }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: label })).toHaveAttribute('aria-current', 'step'),
  );
}

/** The body of the first POST to a path. */
function posted(url: string): Record<string, unknown> {
  const call = post.mock.calls.find((one) => one[0] === url);
  expect(call, `no POST to ${url}`).toBeDefined();
  return call![1] as Record<string, unknown>;
}

const NEW_DRAFT = {
  id: 'dpr-1',
  dprNumber: 'DPR-2025-0007',
  workflowStatus: 'DRAFT',
  siteOperational: true,
  version: 1,
  photos: [],
  machinery: [],
  workItems: [],
};

describe('DprWizardPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    permissions = SUPERVISOR;
    workDay = emptyWorkDay();
    // jsdom has no object URLs, and the photograph card draws thumbnails off them.
    URL.createObjectURL = vi.fn(() => 'blob:photo');
    URL.revokeObjectURL = vi.fn();
    mockGets();
    // Attaching a photograph answers with the report, now carrying it and a new version.
    post.mockImplementation((url: string) =>
      Promise.resolve({
        data:
          url === '/attachments'
            ? { id: 'att-1' }
            : url === '/dprs/dpr-1/photos'
              ? { ...NEW_DRAFT, version: 3, photos: [{ id: 'ph-1', attachmentId: 'att-1', sizeBytes: 3, sortOrder: 0 }] }
              : NEW_DRAFT,
      }),
    );
    put.mockResolvedValue({ data: { ...NEW_DRAFT, version: 2 } });
  });

  // ---------------------------------------------------------------- the five steps

  it('shows the same five steps to supervisor and engineer', async () => {
    for (const who of [SUPERVISOR, ENGINEER]) {
      permissions = who;
      const { unmount } = renderPage();
      await ready();
      for (const label of [
        'Material received',
        'Expenses',
        'Did the site work?',
        'Work done',
        'Photographs',
      ]) {
        expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
      }
      unmount();
    }
  });

  it('skips Work done on a day the site did not work', async () => {
    const user = userEvent.setup({ delay: null });
    mockGets(quietDay());
    renderPage();
    await ready();
    await openStep(user, 'Did the site work?');
    await user.click(screen.getByRole('button', { name: 'No work today' }));
    expect(screen.queryByRole('button', { name: 'Work done' })).not.toBeInTheDocument();
  });

  it('opens on the day’s deliveries, then its bills', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await ready();
    await user.click(screen.getByRole('button', { name: 'Yes, material received' }));
    expect(screen.getByRole('button', { name: 'Add material' })).toBeInTheDocument();
    await openStep(user, 'Expenses');
    expect(await screen.findByText('No expenses today yet.')).toBeInTheDocument();
  });

  it('saves when Next is pressed', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await ready();
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(post.mock.calls[0]![0]).toBe('/dprs');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Expenses' })).toHaveAttribute(
        'aria-current',
        'step',
      ),
    );
  });

  it('saves when a step is tapped', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await ready();
    await openStep(user, 'Photographs');
    expect(posted('/dprs')).toMatchObject({ siteId: 'site-a', siteOperational: true });
  });

  it('saves again, over the same report, when he moves on a second time', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await ready();
    await openStep(user, 'Did the site work?');
    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    await openStep(user, 'Material received');
    await user.click(screen.getByRole('button', { name: 'No material received today' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() => expect(put).toHaveBeenCalledOnce());
    expect(put.mock.calls[0]![0]).toBe('/dprs/dpr-1');
    expect(put.mock.calls[0]![1]).toMatchObject({ version: 1, noMaterialReceived: true });
  });

  /*
    Every move used to send a save, changed or not, and on a report two people are writing
    each empty save moved the version under the other one's screen.
  */
  it('sends no save when nothing on the report changed since the last one', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await ready();
    await openStep(user, 'Expenses');
    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    await openStep(user, 'Photographs');
    await openStep(user, 'Material received');

    expect(put).not.toHaveBeenCalled();
  });

  it('saves what was typed when the phone puts the app away', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await ready();
    await openStep(user, 'Did the site work?');
    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    await openStep(user, 'Material received');
    await user.click(screen.getByRole('button', { name: 'No material received today' }));

    const visibility = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    try {
      fireEvent(document, new Event('visibilitychange'));
      await waitFor(() => expect(put).toHaveBeenCalledOnce());
      expect(put.mock.calls[0]![1]).toMatchObject({ noMaterialReceived: true, version: 1 });
    } finally {
      if (visibility) Object.defineProperty(document, 'visibilityState', visibility);
      else delete (document as { visibilityState?: unknown }).visibilityState;
    }
  });

  it('asks before the page is closed with something typed and not yet saved', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await ready();
    await openStep(user, 'Did the site work?');
    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    const settled = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(settled);
    expect(settled.defaultPrevented).toBe(false);

    await openStep(user, 'Material received');
    await user.click(screen.getByRole('button', { name: 'No material received today' }));
    const closing = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(closing);
    expect(closing.defaultPrevented).toBe(true);
  });

  it('saves what was typed when he leaves the report for another screen', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await ready();
    await openStep(user, 'Did the site work?');
    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    await openStep(user, 'Material received');
    await user.click(screen.getByRole('button', { name: 'No material received today' }));
    cleanup();

    await waitFor(() => expect(put).toHaveBeenCalledOnce());
    expect(put.mock.calls[0]![1]).toMatchObject({ noMaterialReceived: true });
  });

  it('after a clash with another save, picks up the report again and keeps what he typed', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await ready();
    await openStep(user, 'Did the site work?');
    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    await openStep(user, 'Material received');
    await user.click(screen.getByRole('button', { name: 'No material received today' }));
    put.mockRejectedValueOnce(refusal(409, 'Somebody else changed this report'));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByText('Somebody else changed this report');

    const answer = get.getMockImplementation()!;
    get.mockImplementation((url: string, ...rest: unknown[]) =>
      url === '/dprs/dpr-1'
        ? Promise.resolve({ data: { ...NEW_DRAFT, version: 7 } })
        : answer(url, ...rest),
    );
    await user.click(screen.getByRole('button', { name: 'Keep my changes' }));
    await waitFor(() =>
      expect(screen.queryByText('Somebody else changed this report')).not.toBeInTheDocument(),
    );
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() => expect(put).toHaveBeenCalledTimes(2));
    expect(put.mock.calls[1]![1]).toMatchObject({ version: 7, noMaterialReceived: true });
  });

  it('does not ask for the weather, the temperature or the hours lost', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await ready();
    await openStep(user, 'Did the site work?');
    expect(screen.queryByLabelText('Weather')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Temperature/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Working hours lost')).not.toBeInTheDocument();
  });

  it('keeps the weather already on a report it saves over', async () => {
    const user = userEvent.setup({ delay: null });
    mockGets(
      prefill({ reportExists: true, existingDprId: 'dpr-existing' }),
      existingDraft('DRAFT', { weather: 'RAIN', temperatureC: 24, workingHoursLost: 2 }),
    );
    renderPage();
    await user.click(await screen.findByRole('button', { name: /Carry on|Continue|Resume/ }));
    await ready();
    await user.click(screen.getByRole('button', { name: 'No material received today' }));
    await openStep(user, 'Expenses');
    await waitFor(() => expect(put).toHaveBeenCalledOnce());
    expect(put.mock.calls[0]![1]).toMatchObject({
      noMaterialReceived: true,
      weather: 'RAIN',
      temperatureC: 24,
      workingHoursLost: 2,
    });
  });

  it('puts ad hoc work on the engineer’s report in its own words and unit', async () => {
    const user = userEvent.setup({ delay: null });
    permissions = ENGINEER;
    workDay = {
      ...emptyWorkDay(),
      logs: [
        brickworkLog({
          boqItemId: null,
          itemNumber: null,
          description: 'Site clearance',
          unitId: 'u-sqm',
          unitCode: 'SQM',
          reportedQuantity: 40,
        }),
      ],
    };
    mockGets(
      prefill({ reportExists: true, existingDprId: 'dpr-existing' }),
      existingDraft('SUBMITTED', {
        workItems: [
          { id: 'wi-1', activity: 'Site clearance', quantity: 35, unitId: 'u-sqm', sortOrder: 0, measured: false },
        ],
      }),
    );
    put.mockResolvedValue({ data: existingDraft('SUBMITTED', { version: 4 }) });
    renderPage();
    await screen.findByText(/is waiting on you/);
    await ready();
    await openStep(user, 'Work done');
    // One line, his own saved figure, not a second row under "also on this report".
    expect(screen.queryByText('ALSO ON THIS REPORT')).not.toBeInTheDocument();
    const measured = screen.getByRole('spinbutton', { name: 'Measured' });
    expect(measured).toHaveValue(35);
    await user.clear(measured);
    await user.type(measured, '38');
    await openStep(user, 'Photographs');

    const last = put.mock.calls.at(-1)![1] as { workItems: Record<string, unknown>[] };
    expect(last.workItems).toHaveLength(1);
    expect(last.workItems[0]).toMatchObject({ activity: 'Site clearance', quantity: 38, unitId: 'u-sqm' });
    expect(last.workItems[0]!.boqItemId).toBeUndefined();
  });

  it('has no Save draft button on any step', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await ready();
    for (const label of ['Expenses', 'Did the site work?', 'Work done', 'Photographs']) {
      await openStep(user, label);
      expect(screen.queryByRole('button', { name: /^Save/ })).not.toBeInTheDocument();
    }
  });

  it('labels the last button Hand over for the supervisor and Sign for the engineer', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await ready();
    await openStep(user, 'Photographs');
    expect(screen.getByRole('button', { name: 'Hand over' })).toBeInTheDocument();

    cleanup();
    permissions = ENGINEER;
    mockGets(
      prefill({ reportExists: true, existingDprId: 'dpr-existing' }),
      existingDraft('SUBMITTED'),
    );
    put.mockResolvedValue({ data: existingDraft('SUBMITTED', { version: 4 }) });
    renderPage();
    await screen.findByText(/DPR-2025-0006 is waiting on you/);
    await ready();
    await openStep(user, 'Photographs');
    expect(screen.getByRole('button', { name: 'Sign' })).toBeInTheDocument();
  });

  // ---------------------------------------------------------------- saving by moving

  it('moves on when the save gets no answer', async () => {
    const user = userEvent.setup({ delay: null });
    post.mockRejectedValueOnce(new AxiosError('Network Error', 'ERR_NETWORK'));
    renderPage();
    await ready();
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Expenses' })).toHaveAttribute(
        'aria-current',
        'step',
      ),
    );
    expect(await screen.findByText(/No signal/)).toBeInTheDocument();
  });

  it('can be moved through when the day could not be read for want of signal', async () => {
    const answer = get.getMockImplementation()!;
    get.mockImplementation((url: string, ...rest: unknown[]) =>
      url === '/dprs/prefill'
        ? Promise.reject(new AxiosError('Network Error', 'ERR_NETWORK'))
        : answer(url, ...rest),
    );
    renderPage();
    await ready();
  });

  it('stays on the step when the server refuses the save', async () => {
    const user = userEvent.setup({ delay: null });
    post.mockRejectedValueOnce(refusal(409, 'Somebody else changed this report'));
    renderPage();
    await ready();
    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(await screen.findByText('Somebody else changed this report')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Material received' })).toHaveAttribute(
      'aria-current',
      'step',
    );
  });

  it('creates one report however fast Next is pressed', async () => {
    let release: (value: unknown) => void = () => {};
    post.mockImplementationOnce(
      () => new Promise((resolve) => { release = resolve; }),
    );
    renderPage();
    await ready();
    const next = screen.getByRole('button', { name: 'Next' });
    fireEvent.click(next);
    fireEvent.click(next);
    fireEvent.click(next);
    release({ data: NEW_DRAFT });

    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(put).not.toHaveBeenCalled();
  });

  it('generates the report id on the device', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await ready();
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(posted('/dprs')).toHaveProperty('id', expect.stringMatching(/^[0-9a-f-]{36}$/));
  });

  it('does not send the engineer’s half when the supervisor moves on', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await ready();
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    const body = posted('/dprs');
    expect(body).toMatchObject({ siteId: 'site-a', siteOperational: true });
    expect(body).not.toHaveProperty('workItems');
  });

  it('does not send the supervisor’s half when the engineer moves through his steps', async () => {
    const user = userEvent.setup({ delay: null });
    permissions = ENGINEER;
    mockGets(
      prefill({ reportExists: true, existingDprId: 'dpr-existing' }),
      existingDraft('SUBMITTED'),
    );
    put.mockResolvedValue({ data: existingDraft('SUBMITTED', { version: 4 }) });
    renderPage();
    await screen.findByText(/DPR-2025-0006 is waiting on you/);
    await ready();
    await openStep(user, 'Did the site work?');
    await openStep(user, 'Work done');

    await waitFor(() => expect(put).toHaveBeenCalled());
    for (const [, body] of put.mock.calls as [string, Record<string, unknown>][]) {
      expect(body).not.toHaveProperty('siteOperational');
      expect(body).not.toHaveProperty('weather');
      expect(body).not.toHaveProperty('machinery');
    }
  });

  it('navigates a signed report without saving it', async () => {
    const user = userEvent.setup({ delay: null });
    permissions = ENGINEER;
    mockGets(
      prefill({ reportExists: true, existingDprId: 'dpr-existing' }),
      existingDraft('VERIFIED'),
    );
    renderPage();
    expect(await screen.findByText(/is no longer yours to edit/)).toBeInTheDocument();
    await ready();
    await openStep(user, 'Photographs');
    expect(post).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });

  // ---------------------------------------------------------------- did the site work?

  it('marks the muster on the step that asks whether the site worked', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await ready();
    await openStep(user, 'Did the site work?');
    expect(await screen.findByText('Nobody to mark yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Save .*mark/ })).not.toBeInTheDocument();
  });

  it('records a lost day as its cause, and asks for nothing else', async () => {
    const user = userEvent.setup({ delay: null });
    mockGets(quietDay());
    renderPage();
    await ready();
    await openStep(user, 'Did the site work?');
    post.mockClear();
    await user.click(screen.getByRole('button', { name: 'No work today' }));

    await user.click(screen.getByRole('combobox', { name: /Why the site did not work/ }));
    await user.click(screen.getByRole('option', { name: 'Weather' }));
    await user.type(
      screen.getByRole('textbox', { name: 'What happened' }),
      'River road under water from first light',
    );
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(put.mock.calls.at(-1)![1]).toMatchObject({
      siteOperational: false,
      nonOperationalCause: 'WEATHER',
      nonOperationalNote: 'River road under water from first light',
    });
  });

  it('will not move on from a lost day without a cause', async () => {
    const user = userEvent.setup({ delay: null });
    mockGets(quietDay());
    renderPage();
    await ready();
    await openStep(user, 'Did the site work?');
    await user.click(screen.getByRole('button', { name: 'No work today' }));

    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  it('asks what happened when the cause is “other”', async () => {
    const user = userEvent.setup({ delay: null });
    mockGets(quietDay());
    renderPage();
    await ready();
    await openStep(user, 'Did the site work?');
    await user.click(screen.getByRole('button', { name: 'No work today' }));
    await user.click(screen.getByRole('combobox', { name: /Why the site did not work/ }));
    await user.click(screen.getByRole('option', { name: 'Other' }));

    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();

    await user.type(
      screen.getByRole('textbox', { name: /What happened/ }),
      'Land dispute at the gate',
    );
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
  });

  it('warns when the records say something happened on a day recorded as lost', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await ready();
    await openStep(user, 'Did the site work?');
    await user.click(screen.getByRole('button', { name: 'No work today' }));

    expect(
      await screen.findByText(/The records say something happened here today/),
    ).toBeInTheDocument();
    expect(screen.getByText(/3 man\/men marked present on the muster/)).toBeInTheDocument();
    expect(screen.getByText(/1 bill\(s\) booked/)).toBeInTheDocument();
  });

  it('carries a lost day’s cause back into the form', async () => {
    const user = userEvent.setup({ delay: null });
    mockGets(
      prefill({ reportExists: true, existingDprId: 'dpr-existing' }),
      existingDraft('DRAFT', {
        siteOperational: false,
        nonOperationalCause: 'STRIKE',
        nonOperationalNote: 'Transport bandh across the district',
        workItems: [],
      }),
    );
    put.mockResolvedValue({ data: existingDraft('DRAFT', { version: 4, siteOperational: false }) });
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Carry on with it' }));
    await openStep(user, 'Did the site work?');

    expect(screen.getByRole('combobox', { name: /Why the site did not work/ })).toHaveTextContent(
      'Strike or bandh',
    );
    expect(screen.getByRole('textbox', { name: 'What happened' })).toHaveValue(
      'Transport bandh across the district',
    );
  });

  // ---------------------------------------------------------------- work done

  it('lists the work done item by item', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await ready();
    await openStep(user, 'Work done');

    expect(await screen.findByText('Work done today')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choose item from list' })).toBeInTheDocument();
    expect(screen.getByText(/B-003 · material issued/)).toBeInTheDocument();
  });

  it('shows the supervisor the items logged, with no measured box', async () => {
    const user = userEvent.setup({ delay: null });
    workDay = { ...emptyWorkDay(), logs: [brickworkLog()] };
    renderPage();
    await ready();
    await openStep(user, 'Work done');

    expect(await screen.findByText('Brickwork 1:4 in superstructure')).toBeInTheDocument();
    expect(screen.getByText(/4\.5 cum · 1 man · North wall/)).toBeInTheDocument();
    expect(screen.queryByRole('spinbutton', { name: 'Measured' })).not.toBeInTheDocument();
  });

  it('lets the engineer correct the reported quantity on the same list', async () => {
    const user = userEvent.setup({ delay: null });
    permissions = ENGINEER;
    workDay = { ...emptyWorkDay(), logs: [brickworkLog()] };
    renderPage();
    await ready();
    await openStep(user, 'Work done');

    const measured = await screen.findByRole('spinbutton', { name: 'Measured' });
    expect(measured).toHaveValue(4.5);
    await user.clear(measured);
    await user.type(measured, '4');
    expect(screen.getByText('Differs from what the site reported')).toBeInTheDocument();

    post.mockClear();
    put.mockClear();
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() => expect(put).toHaveBeenCalledOnce());
    expect((put.mock.calls[0]![1] as { workItems: unknown[] }).workItems).toEqual([
      expect.objectContaining({ boqItemId: 'boq-brick', workLocation: 'North wall', quantity: 4 }),
    ]);
  });

  it('carries the reported quantity onto the report when the engineer leaves it', async () => {
    const user = userEvent.setup({ delay: null });
    permissions = ENGINEER;
    workDay = { ...emptyWorkDay(), logs: [brickworkLog()] };
    renderPage();
    await ready();
    await openStep(user, 'Work done');
    await screen.findByRole('spinbutton', { name: 'Measured' });
    await user.click(screen.getByRole('button', { name: 'Next' }));

    // Whichever write carried it last — the first save, or a later one if the list arrived
    // after it — is what the report holds.
    await waitFor(() => {
      const sent = (put.mock.calls.at(-1)?.[1] ?? posted('/dprs')) as { workItems: unknown[] };
      expect(sent.workItems).toEqual([
        expect.objectContaining({ boqItemId: 'boq-brick', quantity: 4.5 }),
      ]);
    });
  });

  it('puts plant on the work step, as the day’s list, and sends it as his half', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await ready();
    await openStep(user, 'Work done');
    expect(screen.getByText('Plant on site')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add a machine' }));
    await user.type(await screen.findByRole('textbox', { name: 'Machine' }), 'Concrete mixer');
    put.mockClear();
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() => expect(put).toHaveBeenCalledOnce());
    const body = put.mock.calls[0]![1] as Record<string, unknown>;
    expect(body).toMatchObject({
      machinery: [expect.objectContaining({ machineryName: 'Concrete mixer' })],
    });
    expect(body).not.toHaveProperty('workItems');
  });

  // ---------------------------------------------------------------- photographs and the end

  it('shows the day in figures before it is handed over', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await ready();
    await openStep(user, 'Photographs');

    expect(await screen.findByText('Labour')).toBeInTheDocument();
    expect(screen.getByText('Present').nextSibling).toHaveTextContent('3');
    expect(screen.getByText('Received (inventory)')).toBeInTheDocument();
    expect(screen.getByText('Consumed (cost)')).toBeInTheDocument();
    expect(screen.getByText('Cost incurred')).toBeInTheDocument();
    expect(
      screen.getByText(/3 attendance row\(s\) behind this are not verified/),
    ).toBeInTheDocument();
  });

  it('adds the suppliers’ men to the muster’s for the men on site', async () => {
    const user = userEvent.setup({ delay: null });
    mockGets(
      prefill({ outsourcedLabour: { enabled: true, headCount: 11, manHours: 88, lines: [] } }),
    );
    renderPage();
    await ready();
    await openStep(user, 'Photographs');

    expect(await screen.findByText('Men on site')).toBeInTheDocument();
    expect(screen.getByText('Men on site').nextSibling).toHaveTextContent('14');
    expect(screen.getByText('External (counted)').nextSibling).toHaveTextContent('11');
  });

  it('hands over the report it saved, without a save that carries nothing new', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await ready();
    await openStep(user, 'Photographs');
    await user.upload(screen.getByLabelText('Add photographs'), sitePhoto());
    post.mockClear();
    await user.click(screen.getByRole('button', { name: 'Hand over' }));

    await waitFor(() =>
      expect(post.mock.calls.map((call) => call[0])).toContain('/dprs/dpr-1/submit'),
    );
    expect(put).not.toHaveBeenCalled();
  });

  it('sends a photograph as soon as it is picked', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await ready();
    await openStep(user, 'Photographs');
    post.mockClear();
    put.mockClear();
    await user.upload(screen.getByLabelText('Add photographs'), sitePhoto());

    await waitFor(() =>
      expect(post.mock.calls.map((call) => call[0])).toEqual(['/attachments', '/dprs/dpr-1/photos']),
    );
    // The report already exists and nothing on it changed: the picture needs no save first.
    expect(put).not.toHaveBeenCalled();
  });

  it('saves over the version the photograph left, not the one before it', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await ready();
    await openStep(user, 'Photographs');
    await user.upload(screen.getByLabelText('Add photographs'), sitePhoto());
    await waitFor(() =>
      expect(post.mock.calls.map((call) => call[0])).toContain('/dprs/dpr-1/photos'),
    );
    await openStep(user, 'Did the site work?');
    put.mockClear();
    await openStep(user, 'Material received');
    await user.click(screen.getByRole('button', { name: 'No material received today' }));
    await openStep(user, 'Work done');

    await waitFor(() => expect(put).toHaveBeenCalledOnce());
    expect(put.mock.calls[0]![1]).toMatchObject({ version: 3 });
  });

  it('keeps and sends a photograph picked while another is still going up', async () => {
    const user = userEvent.setup({ delay: null });
    let releaseFirst: () => void = () => {};
    let photoLinks = 0;
    post.mockImplementation((url: string) => {
      if (url === '/attachments') return Promise.resolve({ data: { id: 'att-x' } });
      if (url === '/dprs/dpr-1/photos') {
        photoLinks += 1;
        const reply = { data: { ...NEW_DRAFT, photos: [] } };
        return photoLinks === 1
          ? new Promise((resolve) => { releaseFirst = () => resolve(reply); })
          : Promise.resolve(reply);
      }
      return Promise.resolve({ data: NEW_DRAFT });
    });
    renderPage();
    await ready();
    await openStep(user, 'Photographs');
    await user.upload(screen.getByLabelText('Add photographs'), sitePhoto());
    await waitFor(() => expect(photoLinks).toBe(1));
    await user.upload(
      screen.getByLabelText('Add photographs'),
      new File([new Uint8Array([4])], 'second.jpg', { type: 'image/jpeg' }),
    );
    // The handover must wait for the uploads rather than race them.
    expect(screen.getByRole('button', { name: 'Hand over' })).toBeDisabled();
    releaseFirst();

    await waitFor(() => expect(photoLinks).toBe(2));
  });

  it('will not hand the day over without a photograph, and says why', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await ready();
    await openStep(user, 'Photographs');

    expect(screen.getByRole('button', { name: 'Hand over' })).toBeDisabled();
    expect(screen.getByText(/cannot be handed over without a photograph/)).toBeInTheDocument();
    await user.upload(screen.getByLabelText('Add photographs'), sitePhoto());
    expect(screen.getByRole('button', { name: 'Hand over' })).toBeEnabled();
  });

  it('asks the engineer only for the department’s instructions and tomorrow’s plan', async () => {
    const user = userEvent.setup({ delay: null });
    permissions = ENGINEER;
    renderPage();
    await ready();
    await openStep(user, 'Photographs');

    expect(
      await screen.findByRole('textbox', { name: /Instructions received from the department/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Plan for tomorrow' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Safety' })).not.toBeInTheDocument();
  });

  it('opens a handed-over report into the engineer’s half and signs it', async () => {
    const user = userEvent.setup({ delay: null });
    permissions = ENGINEER;
    mockGets(
      prefill({ reportExists: true, existingDprId: 'dpr-existing' }),
      existingDraft('SUBMITTED'),
    );
    put.mockResolvedValue({ data: existingDraft('SUBMITTED', { version: 4 }) });
    post.mockResolvedValue({ data: existingDraft('VERIFIED', { version: 5 }) });
    renderPage();

    expect(await screen.findByText(/DPR-2025-0006 is waiting on you/)).toBeInTheDocument();
    await ready();
    await openStep(user, 'Did the site work?');
    expect(screen.getByRole('button', { name: 'No work today' })).toBeDisabled();
    await openStep(user, 'Photographs');
    await user.click(screen.getByRole('button', { name: 'Sign' }));

    await waitFor(() =>
      expect(post.mock.calls.map((call) => call[0])).toContain('/dprs/dpr-existing/verify'),
    );
  });

  it('keeps the day’s account open to the supervisor after he hands the report over', async () => {
    mockGets(
      prefill({ reportExists: true, existingDprId: 'dpr-existing' }),
      existingDraft('SUBMITTED'),
    );
    renderPage();
    expect(await screen.findByText(/has gone to the engineer/)).toBeInTheDocument();
    expect(screen.queryByText(/is no longer yours to edit/)).not.toBeInTheDocument();
  });

  // ---------------------------------------------------------------- an existing report

  it('refuses the day once its report has been verified', async () => {
    permissions = ENGINEER;
    mockGets(
      prefill({ reportExists: true, existingDprId: 'dpr-existing' }),
      existingDraft('VERIFIED'),
    );
    renderPage();
    expect(await screen.findByText(/is no longer yours to edit/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start fresh' })).not.toBeInTheDocument();
  });

  it('offers to carry on with the draft that already covers the day', async () => {
    const user = userEvent.setup({ delay: null });
    permissions = ENGINEER;
    mockGets(prefill({ reportExists: true, existingDprId: 'dpr-existing' }));
    put.mockResolvedValue({ data: existingDraft('DRAFT', { version: 4 }) });
    renderPage();

    expect(await screen.findByText(/DPR-2025-0006 already covers this day/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Carry on with it' }));
    await openStep(user, 'Photographs');
    expect(
      screen.getByRole('textbox', { name: /Instructions received from the department/ }),
    ).toHaveValue('The junior engineer asked for the sill course to be re-checked');
  });

  it('deletes the report that should never have been opened, and frees the day', async () => {
    const user = userEvent.setup({ delay: null });
    mockGets(prefill({ reportExists: true, existingDprId: 'dpr-existing' }));
    del.mockResolvedValue({ data: { id: 'dpr-existing' } });
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Delete it' }));
    await user.type(
      screen.getByRole('textbox', { name: /Why is it being deleted/ }),
      'Wrong site — this was KSN-B',
    );
    await user.click(screen.getByRole('button', { name: 'Delete report' }));

    await waitFor(() => expect(del).toHaveBeenCalledOnce());
    expect(del.mock.calls[0]![0]).toBe('/dprs/dpr-existing');
    expect(put).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it('starts fresh over the same report rather than opening a second one', async () => {
    const user = userEvent.setup({ delay: null });
    mockGets(prefill({ reportExists: true, existingDprId: 'dpr-existing' }));
    put.mockResolvedValue({ data: existingDraft('DRAFT', { version: 4 }) });
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Start fresh' }));
    await user.click(screen.getByRole('button', { name: 'Yes, clear it and start again' }));
    await ready();
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() => expect(put).toHaveBeenCalledOnce());
    expect(post).not.toHaveBeenCalled();
    expect(put.mock.calls[0]![0]).toBe('/dprs/dpr-existing');
    expect(put.mock.calls[0]![1]).toMatchObject({ siteOperational: true, version: 3 });
  });
});

/** A refusal shaped the way the server sends one. */
function refusal(status: number, detail: string): AxiosError {
  const error = new AxiosError(detail, 'ERR_BAD_REQUEST');
  error.response = {
    status,
    statusText: '',
    headers: {},
    config: {} as InternalAxiosRequestConfig,
    data: { status, detail, correlationId: 'c-1' },
  };
  return error;
}
