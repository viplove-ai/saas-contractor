import type { RollMan, WorkLog } from './types';

/** The steps a man's day is divided in. Nobody on a site books a third of a day. */
export const SHARE_STEPS = [1, 0.75, 0.5, 0.25] as const;

export function shareLabel(share: number): string {
  if (share === 1) return 'Full day';
  if (share === 0.75) return '¾';
  if (share === 0.5) return '½';
  if (share === 0.25) return '¼';
  return String(share);
}

/**
 * What is left of a man's day for the log being written.
 *
 * <p>The roll's `allocated` counts every log of the day, including the one open on the screen
 * when it is being edited — so that log's own share goes back into the pot, or a man who was
 * a full day on this item could never be kept on it.</p>
 */
export function remainingFor(man: RollMan, editing: WorkLog | undefined): number {
  const own = editing?.labour.find((line) => line.workerId === man.workerId)?.dayShare ?? 0;
  return round3(Math.max(0, man.dayUnits - man.allocated + own));
}

/** A man added to an item gets what is left of his day: a full day if he is on nothing else. */
export function defaultShare(remaining: number): number {
  return SHARE_STEPS.find((step) => step <= remaining) ?? 0;
}

/** The steps that fit in what is left of his day. */
export function stepsWithin(remaining: number): number[] {
  return SHARE_STEPS.filter((step) => step <= remaining + 1e-9);
}

/** Men on the roll who are on no item yet — shown, never refused (docs/11, decision 1). */
export function idleMen(roll: RollMan[]): RollMan[] {
  return roll.filter((man) => man.allocated <= 0);
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}
