import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DprListPage } from './DprListPage';
import type { Dpr, PageResponse, Site } from './types';

const get = vi.fn();
const post = vi.fn();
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
      delete: (...args: unknown[]) => del(...args),
    },
  };
});

/** An engineer signs reports. A supervisor writes them and does not. */
let permissions = ['dpr:draft', 'dpr:verify', 'dpr:delete'];

vi.mock('../auth/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u-eng', permissions },
    hasPermission: (code: string) => permissions.includes(code),
  }),
}));

const SITES: Site[] = [{ id: 'site-a', code: 'KSN-A', name: 'Kausani Main Block' }];

function dpr(overrides: Partial<Dpr> & { id: string; dprNumber: string }): Dpr {
  return {
    siteId: 'site-a',
    siteName: 'Kausani Main Block',
    projectId: 'p1',
    reportDate: '2025-06-10',
    siteOperational: true,
    workflowStatus: 'SUBMITTED',
    snapshotFrozen: true,
    labourPresentCount: 3,
    labourRegularHours: 21,
    labourOvertimeHours: 1,
    labourCost: 1875,
    materialConsumedValue: 3200,
    expenseAmount: 1800,
    dayCost: 6875,
    version: 1,
    revision: 0,
    workItems: [],
    labour: [],
    machinery: [],
    photos: [],
    ...overrides,
  };
}

const SUBMITTED = dpr({
  id: 'd1',
  dprNumber: 'DPR-2025-9002',
  workItems: [
    {
      id: 'w1',
      boqItemId: 'boq-brick',
      itemNumber: 'B-003',
      activity: 'Brickwork 1:4',
      workLocation: 'Ground floor',
      quantity: 12.5,
      sortOrder: 0,
      measured: true,
    },
    {
      id: 'w2',
      activity: 'Shuttering struck and stacked',
      sortOrder: 1,
      measured: false,
    },
  ],
});

function page(content: Dpr[]): PageResponse<Dpr> {
  return {
    content,
    page: 0,
    size: 100,
    totalElements: content.length,
    totalPages: 1,
    first: true,
    last: true,
  };
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <DprListPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function mockGets(detail: Dpr = SUBMITTED, listed: Dpr[] = [SUBMITTED]) {
  get.mockImplementation((url: string) => {
    if (url === '/sites') return Promise.resolve({ data: SITES });
    if (url === '/dprs') return Promise.resolve({ data: page(listed) });
    if (url === '/dprs/d1') return Promise.resolve({ data: detail });
    if (url.startsWith('/attachments/')) {
      return Promise.resolve({ data: { url: 'https://minio.test/signed', fileName: 'wall.jpg' } });
    }
    return Promise.reject(new Error(`unexpected GET ${url}`));
  });
}

/*
  The queue draws a table and a card list at once and hides one by breakpoint, so every report
  number is in the document twice. Scope to the layout under test.
*/
const table = () => within(screen.getByRole('table', { name: 'Daily reports' }));

/** Opens a report from the desk layout, which is what these tests drive. */
async function openReport(user: ReturnType<typeof userEvent.setup>, number: string) {
  await screen.findAllByText(number);
  await user.click(table().getByText(number));
}

describe('DprListPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    permissions = ['dpr:draft', 'dpr:verify'];
    mockGets();
    post.mockResolvedValue({ data: { ...SUBMITTED, workflowStatus: 'VERIFIED' } });
  });

  /**
   * The picture is the only part of a report that is evidence rather than assertion, and a
   * count of pictures is not the picture. Everybody who may read the report may look at them.
   */
  it('shows the photographs on the report rather than counting them', async () => {
    const user = userEvent.setup({ delay: null });
    mockGets({
      ...SUBMITTED,
      photos: [
        {
          id: 'ph-1',
          attachmentId: 'att-1',
          caption: 'North wall, third lift',
          fileName: 'KSN-A-2025-06-10-1.jpg',
          sizeBytes: 2048,
          sortOrder: 0,
        },
      ],
    });
    renderPage();
    await openReport(user, 'DPR-2025-9002');

    expect(await screen.findByRole('img', { name: 'North wall, third lift' })).toHaveAttribute(
      'src',
      'https://minio.test/signed',
    );
  });

  it('says a report carries no photographs rather than showing an empty row', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await openReport(user, 'DPR-2025-9002');

    expect(await screen.findByText('No photographs on this report.')).toBeInTheDocument();
  });

  /**
   * One report goes to the department, to a client's man and into the firm's own file, and
   * those are not the same document — the muster roll carries names and wages.
   */
  it('asks what to put on the downloaded copy, and warns that an extract says so', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await openReport(user, 'DPR-2025-9002');

    await user.click(await screen.findByRole('button', { name: 'Download' }));
    expect(await screen.findByText('Download DPR-2025-9002')).toBeInTheDocument();

    // Everything is ticked to begin with: the whole report is the normal thing to take.
    expect(screen.queryByText(/name what was left out/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: /Labour on site/ }));
    expect(await screen.findByText(/name what was left out/)).toBeInTheDocument();
  });

  it('lists reports with their status and day cost', async () => {
    renderPage();

    await screen.findAllByText('DPR-2025-9002');
    expect(table().getByText('DPR-2025-9002')).toBeInTheDocument();
    expect(table().getByText('Submitted')).toBeInTheDocument();
  });

  /**
   * Verifying is what claims work against the contract, so the engineer sees the measured
   * lines before he sees the button — and the button says how many he is about to claim.
   */
  it('shows what would be claimed before offering to verify', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();

    await openReport(user, 'DPR-2025-9002');

    expect(await screen.findByText('Claimed against the contract')).toBeInTheDocument();
    // The claimed lines are their own register on the panel, and draw both layouts too.
    const claimed = within(screen.getByRole('table', { name: 'Claimed against the contract' }));
    expect(claimed.getByText('B-003')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Verify and claim 1 line(s)' }),
    ).toBeInTheDocument();
  });

  /** A row that describes work without measuring it claims nothing, and is shown apart. */
  it('separates work recorded from work claimed', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();

    await openReport(user, 'DPR-2025-9002');

    expect(await screen.findByText('Recorded, not claimed')).toBeInTheDocument();
    expect(screen.getByText('Shuttering struck and stacked')).toBeInTheDocument();
  });

  /**
   * The register is read as a month of days, so its Men column is the men who stood on the
   * site — ours and the suppliers' together. Counting only the muster would show three on a
   * day fourteen were there, because eleven of them were somebody else's to pay.
   */
  it('counts the suppliers’ men in the register’s head count', async () => {
    const mixed = dpr({
      id: 'd1',
      dprNumber: 'DPR-2025-9002',
      labourPresentCount: 3,
      outsourcedHeadCount: 11,
      menOnSite: 14,
    });
    mockGets(mixed, [mixed]);
    renderPage();

    await screen.findAllByText('DPR-2025-9002');
    expect(table().getByText('14')).toBeInTheDocument();
  });

  /**
   * And the panel shows what the fourteen are made of. The wage cost beside them belongs to
   * the three alone, so a total with no split under it would read as a wage bill spread over
   * men who are not on our payroll.
   */
  it('splits the men on site into the muster’s and the suppliers’', async () => {
    const user = userEvent.setup({ delay: null });
    const mixed = dpr({
      id: 'd1',
      dprNumber: 'DPR-2025-9002',
      labourPresentCount: 3,
      outsourcedHeadCount: 11,
      menOnSite: 14,
    });
    mockGets(mixed, [mixed]);
    renderPage();

    await openReport(user, 'DPR-2025-9002');

    const panel = within(await screen.findByRole('presentation'));
    expect(panel.getByText('Men on site')).toBeInTheDocument();
    expect(panel.getByText('On the muster')).toBeInTheDocument();
    expect(panel.getByText('External (counted)')).toBeInTheDocument();
    expect(panel.getByText('11')).toBeInTheDocument();
  });

  /** The frozen snapshot is explained on the panel, so a difference reads as intent. */
  it('explains that a submitted report no longer follows the records', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();

    await openReport(user, 'DPR-2025-9002');

    expect(await screen.findByText(/frozen when the report was sent/)).toBeInTheDocument();
  });

  it('sends the verification', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();

    await openReport(user, 'DPR-2025-9002');
    await user.click(await screen.findByRole('button', { name: 'Verify and claim 1 line(s)' }));

    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(post.mock.calls[0]![0]).toBe('/dprs/d1/verify');
    expect(post.mock.calls[0]![1]).toMatchObject({ action: 'VERIFY' });
  });

  /** Sending a report back without a reason leaves the supervisor guessing. */
  it('will not send a report back without a reason', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();

    await openReport(user, 'DPR-2025-9002');
    await user.click(await screen.findByRole('button', { name: 'Send back' }));

    const confirm = screen.getAllByRole('button', { name: 'Send back' }).at(-1)!;
    expect(confirm).toBeDisabled();

    await user.type(
      screen.getByRole('textbox', { name: 'What needs fixing' }),
      'Quantity does not match the measurement sheet',
    );
    await user.click(screen.getAllByRole('button', { name: 'Send back' }).at(-1)!);

    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(post.mock.calls[0]![1]).toMatchObject({
      action: 'REJECT',
      remarks: 'Quantity does not match the measurement sheet',
    });
  });

  /** Signing is the engineer's act. A supervisor gets the report and no decision. */
  it('offers no decision to somebody who cannot verify', async () => {
    permissions = ['dpr:draft'];
    const user = userEvent.setup({ delay: null });
    renderPage();

    await openReport(user, 'DPR-2025-9002');
    await screen.findByText('Claimed against the contract');

    expect(screen.queryByRole('button', { name: /^Verify/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send back' })).not.toBeInTheDocument();
  });

  /**
   * The way back into an unfinished report. Without it the list can only be read, and a draft
   * started at lunchtime is a draft nobody can finish.
   */
  it('offers a way back into a draft and not into a signed report', async () => {
    const draft = dpr({ id: 'd2', dprNumber: 'DPR-2025-9003', workflowStatus: 'DRAFT' });
    mockGets(SUBMITTED, [SUBMITTED, draft]);
    renderPage();

    await screen.findAllByText('DPR-2025-9003');
    // One per layout, and only against the draft.
    const links = table().getAllByRole('link', { name: 'Continue' });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', '/dpr/d2');
  });

  /**
   * Deleting is the other answer to an unfinished report, and it is offered in the same place
   * as the way back into it: either this report is worth finishing, or it should never have
   * been opened. The reason is required — a document that vanished without one is
   * indistinguishable from data loss six months later.
   */
  it('deletes a draft with a reason, and offers nothing of the kind on a signed report', async () => {
    permissions = ['dpr:draft', 'dpr:verify', 'dpr:delete'];
    const draft = dpr({ id: 'd1', dprNumber: 'DPR-2025-9003', workflowStatus: 'DRAFT' });
    mockGets(draft, [draft]);
    del.mockResolvedValue({ data: { ...draft } });
    const user = userEvent.setup({ delay: null });
    renderPage();

    await openReport(user, 'DPR-2025-9003');
    await user.click(await screen.findByRole('button', { name: 'Delete' }));

    // Asked for, not encouraged: the dialog will not close on an empty box.
    await user.click(screen.getByRole('button', { name: 'Delete report' }));
    expect(del).not.toHaveBeenCalled();

    await user.type(
      screen.getByRole('textbox', { name: /Why is it being deleted/ }),
      'Opened on the wrong site',
    );
    await user.click(screen.getByRole('button', { name: 'Delete report' }));

    await waitFor(() => expect(del).toHaveBeenCalledOnce());
    expect(del.mock.calls[0]![0]).toBe('/dprs/d1');
    expect(del.mock.calls[0]![1]).toMatchObject({ data: { reason: 'Opened on the wrong site' } });
  });

  it('does not offer to delete a report that has gone for signature', async () => {
    permissions = ['dpr:draft', 'dpr:verify', 'dpr:delete'];
    const user = userEvent.setup({ delay: null });
    renderPage();

    await openReport(user, 'DPR-2025-9002');
    await screen.findByRole('button', { name: 'Send back' });
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
  });

  /** A verified report reports what it posted, so the claim is visible after the fact. */
  it('names how many claims a verified report posted', async () => {
    mockGets(
      dpr({
        id: 'd1',
        dprNumber: 'DPR-2025-9002',
        workflowStatus: 'VERIFIED',
        verifiedByName: 'Uttam Rana',
        progressPosted: 1,
      }),
    );
    const user = userEvent.setup({ delay: null });
    renderPage();

    await openReport(user, 'DPR-2025-9002');

    expect(
      await screen.findByText(/1 claim\(s\) posted to the measurement book/),
    ).toBeInTheDocument();
  });

  /**
   * The step above the engineer. A signed report used to be the end of the line, so the office
   * first met a fortnight of figures in a monthly return with nothing on record saying it had
   * accepted them.
   *
   * <p>The wording is asserted because it is the part somebody will assume wrongly: the work
   * was claimed at the signature, and approving accepts a document whose quantities already
   * count.</p>
   */
  it('offers the office the final approval on a report the engineer has signed', async () => {
    permissions = ['dpr:draft', 'dpr:approve'];
    mockGets(
      dpr({
        id: 'd1',
        dprNumber: 'DPR-2025-9002',
        workflowStatus: 'VERIFIED',
        verifiedByName: 'Uttam Rana',
        verifiedAt: '2025-06-11T05:00:00Z',
        progressPosted: 1,
      }),
    );
    post.mockResolvedValue({ data: { ...SUBMITTED, workflowStatus: 'APPROVED' } });
    const user = userEvent.setup({ delay: null });
    renderPage();

    await openReport(user, 'DPR-2025-9002');
    expect(await screen.findByText(/claims nothing further/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Approve for the office' }));

    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(post.mock.calls[0]![0]).toBe('/dprs/d1/approval');
  });

  /** Approving is the office's own permission: the man who signed it cannot countersign it. */
  it('offers the engineer no approval of his own signature', async () => {
    permissions = ['dpr:draft', 'dpr:verify'];
    mockGets(
      dpr({ id: 'd1', dprNumber: 'DPR-2025-9002', workflowStatus: 'VERIFIED', progressPosted: 1 }),
    );
    const user = userEvent.setup({ delay: null });
    renderPage();

    await openReport(user, 'DPR-2025-9002');
    await screen.findAllByText('DPR-2025-9002');
    expect(
      screen.queryByRole('button', { name: 'Approve for the office' }),
    ).not.toBeInTheDocument();
  });

  /**
   * The office's other answer. A signed report used to be closed; now the office can send it
   * back for correction, and the call is its own — not the engineer's decision — because it
   * withdraws what the signature claimed.
   */
  it('lets the office send a signed report back for correction, with a reason', async () => {
    permissions = ['dpr:draft', 'dpr:approve'];
    mockGets(
      dpr({
        id: 'd1',
        dprNumber: 'DPR-2025-9002',
        workflowStatus: 'VERIFIED',
        verifiedByName: 'Uttam Rana',
        progressPosted: 1,
      }),
    );
    post.mockResolvedValue({ data: { ...SUBMITTED, workflowStatus: 'REJECTED' } });
    const user = userEvent.setup({ delay: null });
    renderPage();

    await openReport(user, 'DPR-2025-9002');
    await user.click(await screen.findByRole('button', { name: 'Send back for correction' }));
    await user.type(screen.getByLabelText('What needs fixing'), 'The tape gave 5, not 7');
    await user.click(screen.getAllByRole('button', { name: 'Send back' }).at(-1)!);

    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(post.mock.calls[0]![0]).toBe('/dprs/d1/send-back');
    expect(post.mock.calls[0]![1]).toEqual({ reason: 'The tape gave 5, not 7' });
  });

  /** The office's own approval is not a wall against the office. */
  it('offers the send-back on an approved report too, and says the approval comes off', async () => {
    permissions = ['dpr:draft', 'dpr:approve'];
    mockGets(
      dpr({
        id: 'd1',
        dprNumber: 'DPR-2025-9002',
        workflowStatus: 'APPROVED',
        approvedByName: 'Viplove Chaudhary',
        approvedAt: '2025-06-12T05:00:00Z',
      }),
    );
    const user = userEvent.setup({ delay: null });
    renderPage();

    await openReport(user, 'DPR-2025-9002');
    expect(
      await screen.findByRole('button', { name: 'Send back for correction' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/and the approval come off it/)).toBeInTheDocument();
  });

  /** Sending back a signed report is the office's; the engineer returns only what is on his desk. */
  it('offers the engineer no send-back on a report he has signed', async () => {
    permissions = ['dpr:draft', 'dpr:verify'];
    mockGets(
      dpr({ id: 'd1', dprNumber: 'DPR-2025-9002', workflowStatus: 'VERIFIED', progressPosted: 1 }),
    );
    const user = userEvent.setup({ delay: null });
    renderPage();

    await openReport(user, 'DPR-2025-9002');
    await screen.findAllByText('DPR-2025-9002');
    expect(
      screen.queryByRole('button', { name: 'Send back for correction' }),
    ).not.toBeInTheDocument();
  });

  /** A returned report says who returned it and that its claims were withdrawn. */
  it('names who sent a signed report back and what happened to its claims', async () => {
    permissions = ['dpr:draft'];
    mockGets(
      dpr({
        id: 'd1',
        dprNumber: 'DPR-2025-9002',
        workflowStatus: 'REJECTED',
        rejectionReason: 'Wrong day photographed',
        returnedByName: 'Viplove Chaudhary',
        revision: 1,
      }),
    );
    const user = userEvent.setup({ delay: null });
    renderPage();

    await openReport(user, 'DPR-2025-9002');
    expect(
      await screen.findByText(/Sent back by Viplove Chaudhary: Wrong day photographed/),
    ).toBeInTheDocument();
    expect(screen.getByText(/withdrawn from the measurement book/)).toBeInTheDocument();
  });

  /** An approved report says who accepted it. A status chip alone answers "when" and not "who". */
  it('names the office that approved a finished report', async () => {
    mockGets(
      dpr({
        id: 'd1',
        dprNumber: 'DPR-2025-9002',
        workflowStatus: 'APPROVED',
        approvedByName: 'Viplove Chaudhary',
        approvedAt: '2025-06-12T05:00:00Z',
      }),
    );
    const user = userEvent.setup({ delay: null });
    renderPage();

    await openReport(user, 'DPR-2025-9002');

    expect(
      await screen.findByText(/Approved by Viplove Chaudhary on 2025-06-12/),
    ).toBeInTheDocument();
  });
});
