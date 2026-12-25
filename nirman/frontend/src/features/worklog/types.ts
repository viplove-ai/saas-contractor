import { z } from 'zod';

/**
 * One contract item worked at one site on one day, as `GET /work-logs` returns it — or ad hoc
 * work, which has no item: `boqItemId` and `itemNumber` are null and `description` is the
 * site's own words.
 */
export interface WorkLog {
  id: string;
  siteId: string;
  date: string;
  boqItemId: string | null;
  itemNumber: string | null;
  description: string;
  unitId: string | null;
  unitCode: string | null;
  /** A report and never a claim: the engineer confirms or corrects it at signing. */
  reportedQuantity: number | null;
  workLocation: string | null;
  remarks: string | null;
  labour: { workerId: string; workerName: string; workerCode: string; dayShare: number }[];
  trades: { skillCategoryId: string; skillCategoryName: string; headCount: number }[];
  menOnItem: number;
  version: number | null;
}

/** A man on the day's roll and how much of his day the logs have already divided up. */
export interface RollMan {
  workerId: string;
  workerName: string;
  workerCode: string;
  skillCategoryId: string | null;
  /** PRESENT 1, HALF_DAY 0.5. */
  dayUnits: number;
  /** Across every log of the day, this one included. */
  allocated: number;
}

export interface WorkDay {
  siteId: string;
  date: string;
  usesOutsourcedLabour: boolean;
  /** The day's report is signed: its work is claimed and the logs are closed. */
  signed: boolean;
  logs: WorkLog[];
  roll: RollMan[];
}

export interface PickItem {
  boqItemId: string;
  itemNumber: string;
  description: string;
  category: string | null;
  unitId: string | null;
  unitCode: string | null;
  contractQuantity: number | null;
  completedQuantity: number | null;
  /** Within the last fortnight at this site, or null. Recent ones are listed first. */
  lastWorkedOn: string | null;
}

/**
 * The log as `PUT /work-logs/{id}` takes it, and as the offline queue holds it.
 *
 * <p>One schema for both, because a payload that sat in IndexedDB overnight is read back by
 * whatever version of the app is running in the morning.</p>
 */
export const workLogPayloadSchema = z.object({
  id: z.string().uuid(),
  siteId: z.string().uuid(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  boqItemId: z.string().uuid().nullable(),
  // Absent on a log queued before ad hoc work existed.
  adhocDescription: z.string().max(500).nullish(),
  adhocUnitId: z.string().uuid().nullish(),
  reportedQuantity: z.number().min(0).nullable(),
  workLocation: z.string().max(150).nullable(),
  remarks: z.string().max(2000).nullable(),
  labour: z.array(z.object({ workerId: z.string().uuid(), dayShare: z.number().gt(0).max(1) })),
  trades: z.array(z.object({ skillCategoryId: z.string().uuid(), headCount: z.number().int().min(1) })),
  version: z.number().nullable(),
});

export type WorkLogPayload = z.infer<typeof workLogPayloadSchema>;
