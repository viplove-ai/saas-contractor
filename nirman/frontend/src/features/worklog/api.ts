import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { WorkLogPayload as QueuedWorkLog } from '../../offline/handlers';
import { saveOrQueue } from '../../offline/saveOrQueue';
import { apiClient } from '../../shared/apiClient';
import type { PickItem, WorkDay, WorkLog, WorkLogPayload } from './types';

const REFERENCE_STALE_TIME = 15 * 60_000;

export const workLogKeys = {
  day: (siteId: string, date: string) => ['work-logs', 'day', siteId, date] as const,
  items: (siteId: string) => ['work-logs', 'items', siteId] as const,
  skills: ['work-logs', 'skill-categories'] as const,
};

/** The day's logs with the roll beside them, so the screen can say what is left of each man. */
export function useWorkDay(siteId: string | undefined, date: string, enabled = true) {
  return useQuery({
    queryKey: workLogKeys.day(siteId ?? '', date),
    queryFn: async () =>
      (await apiClient.get<WorkDay>('/work-logs', { params: { siteId, date } })).data,
    enabled: Boolean(siteId) && enabled,
  });
}

/** The site's contract items, the ones worked here lately first. */
export function usePickItems(siteId: string | undefined) {
  return useQuery({
    queryKey: workLogKeys.items(siteId ?? ''),
    queryFn: async () =>
      (await apiClient.get<PickItem[]>('/work-logs/items', { params: { siteId } })).data,
    enabled: Boolean(siteId),
    staleTime: 60_000,
  });
}

/** What an ad hoc quantity can be counted in. A contract item brings its own unit. */
export function useUnits(enabled: boolean) {
  return useQuery({
    queryKey: ['units'],
    queryFn: async () =>
      (await apiClient.get<{ id: string; code: string; name: string }[]>('/units')).data,
    enabled,
    staleTime: REFERENCE_STALE_TIME,
  });
}

export function useSkillCategories(enabled: boolean) {
  return useQuery({
    queryKey: workLogKeys.skills,
    queryFn: async () =>
      (await apiClient.get<{ id: string; code: string; name: string }[]>('/skill-categories')).data,
    enabled,
    staleTime: REFERENCE_STALE_TIME,
  });
}

export type SaveWorkLogResult = { outcome: 'SENT'; log: WorkLog } | { outcome: 'QUEUED' };

/**
 * Saves a log, or keeps it on the device when there is no signal.
 *
 * <p>The id is the device's and the write is a whole replacement, so the queue may send it
 * twice and the second send changes nothing. A refusal — the day already signed, a man booked
 * past his mark — comes straight back while he is still standing at the item.</p>
 */
export function useSaveWorkLog(label: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: WorkLogPayload): Promise<SaveWorkLogResult> => {
      const { id, ...body } = payload;
      const saved = await saveOrQueue({
        send: async () => (await apiClient.put<WorkLog>(`/work-logs/${id}`, body)).data,
        queue: {
          clientId: `worklog:${id}`,
          entityType: 'WORK_LOG',
          siteId: payload.siteId,
          businessDate: payload.date,
          payload: payload satisfies QueuedWorkLog,
          summary: `Work recorded — ${label}`,
        },
      });
      return saved.outcome === 'SENT' ? { outcome: 'SENT', log: saved.result } : { outcome: 'QUEUED' };
    },
    onSuccess: (_result, payload) => {
      void queryClient.invalidateQueries({ queryKey: workLogKeys.day(payload.siteId, payload.date) });
      void queryClient.invalidateQueries({ queryKey: workLogKeys.items(payload.siteId) });
    },
  });
}

export function useDeleteWorkLog(siteId: string, date: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await apiClient.delete(`/work-logs/${id}`);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: workLogKeys.day(siteId, date) });
      void queryClient.invalidateQueries({ queryKey: workLogKeys.items(siteId) });
    },
  });
}
