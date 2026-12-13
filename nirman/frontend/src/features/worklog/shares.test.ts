import { describe, expect, it } from 'vitest';
import { defaultShare, idleMen, remainingFor, stepsWithin } from './shares';
import type { RollMan, WorkLog } from './types';

function man(overrides: Partial<RollMan> = {}): RollMan {
  return {
    workerId: 'w-1',
    workerName: 'Ramesh',
    workerCode: 'W-1',
    skillCategoryId: null,
    dayUnits: 1,
    allocated: 0,
    ...overrides,
  };
}

function logWith(workerId: string, dayShare: number): WorkLog {
  return {
    id: 'log-1',
    siteId: 's',
    date: '2026-12-06',
    boqItemId: 'b',
    itemNumber: '4.1',
    description: 'PCC',
    unitId: null,
    unitCode: 'cum',
    reportedQuantity: null,
    workLocation: null,
    remarks: null,
    labour: [{ workerId, workerName: 'Ramesh', workerCode: 'W-1', dayShare }],
    trades: [],
    menOnItem: 1,
    version: 0,
  };
}

describe('dividing a man\'s day', () => {
  it('offers a man on nothing else his whole day', () => {
    expect(remainingFor(man(), undefined)).toBe(1);
    expect(defaultShare(1)).toBe(1);
  });

  it('offers what is left after his other items', () => {
    const remaining = remainingFor(man({ allocated: 0.5 }), undefined);
    expect(remaining).toBe(0.5);
    expect(defaultShare(remaining)).toBe(0.5);
    expect(stepsWithin(remaining)).toEqual([0.5, 0.25]);
  });

  it('gives back the share of the log being corrected', () => {
    // A full day on this very item: without handing it back he could not stay on it.
    expect(remainingFor(man({ allocated: 1 }), logWith('w-1', 1))).toBe(1);
  });

  it('caps a half-day man at half', () => {
    expect(stepsWithin(remainingFor(man({ dayUnits: 0.5 }), undefined))).toEqual([0.5, 0.25]);
  });

  it('has nothing to offer a man whose day is booked', () => {
    const remaining = remainingFor(man({ allocated: 1 }), undefined);
    expect(remaining).toBe(0);
    expect(stepsWithin(remaining)).toEqual([]);
  });

  it('names the men on no item yet', () => {
    expect(idleMen([man(), man({ workerId: 'w-2', allocated: 0.25 })]).map((m) => m.workerId)).toEqual(['w-1']);
  });
});
