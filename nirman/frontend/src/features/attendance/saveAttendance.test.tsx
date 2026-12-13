import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { offlineDb } from '../../offline/db';
import { useSaveAttendance } from './api';

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const mark = (id: string) => ({ id, status: 'PRESENT' as const, breakMinutes: 0 });

/**
 * The daily report shows the muster on one of its steps and saves it each time the step is
 * left. With no signal, the second save used to replace the batch already waiting on the
 * phone — thirty marks gone for the one man marked late — because the queue keeps one batch
 * per site and day. The second save must add to the batch, not stand in for it.
 */
describe('saving the muster with no signal', () => {
  const onLine = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine');

  beforeEach(() => {
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
  });

  afterEach(async () => {
    await offlineDb.drafts.clear();
    if (onLine) Object.defineProperty(window.navigator, 'onLine', onLine);
  });

  it('adds a later save to the batch already waiting, rather than replacing it', async () => {
    const { result } = renderHook(() => useSaveAttendance('site-a', '2026-12-10', 'KSN-A'), {
      wrapper,
    });

    await result.current.mutateAsync(new Map([['w1', mark('a1')], ['w2', mark('a2')]]));
    await result.current.mutateAsync(new Map([['w3', mark('a3')]]));

    const queued = await offlineDb.drafts.toArray();
    expect(queued).toHaveLength(1);
    const entries = (queued[0]!.payload as { entries: { workerId: string }[] }).entries;
    expect(entries.map((entry) => entry.workerId).sort()).toEqual(['w1', 'w2', 'w3']);
  });

  it('lets a later mark for the same man win', async () => {
    const { result } = renderHook(() => useSaveAttendance('site-a', '2026-12-10', 'KSN-A'), {
      wrapper,
    });

    await result.current.mutateAsync(new Map([['w1', mark('a1')]]));
    await result.current.mutateAsync(
      new Map([['w1', { ...mark('a1'), status: 'HALF_DAY' as const }]]),
    );

    const queued = await offlineDb.drafts.toArray();
    const entries = (queued[0]!.payload as { entries: { workerId: string; status: string }[] })
      .entries;
    expect(entries).toEqual([expect.objectContaining({ workerId: 'w1', status: 'HALF_DAY' })]);
  });
});
