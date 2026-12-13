import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useDayReceipts } from './api';
import { useDayExpenses } from '../expenses/api';

const get = vi.fn();

vi.mock('../../shared/apiClient', async () => {
  const actual = await vi.importActual<typeof import('../../shared/apiClient')>(
    '../../shared/apiClient',
  );
  return { ...actual, apiClient: { get: (...args: unknown[]) => get(...args) } };
});

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const EMPTY_PAGE = { content: [], page: 0, size: 100, totalElements: 0, totalPages: 0 };

describe('the day lists the daily report reads', () => {
  beforeEach(() => {
    get.mockReset();
    get.mockResolvedValue({ data: EMPTY_PAGE });
  });

  it("asks for one site's receipts on one day", async () => {
    const { result } = renderHook(() => useDayReceipts('S1', '2026-12-13'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(get).toHaveBeenCalledWith('/inventory/goods-receipts', {
      params: { siteId: 'S1', from: '2026-12-13', to: '2026-12-13', size: 100 },
    });
  });

  it("asks for one site's expenses on one day", async () => {
    const { result } = renderHook(() => useDayExpenses('S1', '2026-12-13'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(get).toHaveBeenCalledWith('/expenses', {
      params: { siteId: 'S1', from: '2026-12-13', to: '2026-12-13', size: 100 },
    });
  });

  it('asks for nothing until there is a site', () => {
    renderHook(() => useDayReceipts(undefined, '2026-12-13'), { wrapper });
    renderHook(() => useDayExpenses(undefined, '2026-12-13'), { wrapper });
    expect(get).not.toHaveBeenCalled();
  });
});
