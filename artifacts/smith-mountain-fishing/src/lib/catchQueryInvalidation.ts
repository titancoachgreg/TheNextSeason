import type { QueryClient } from "@tanstack/react-query";
import {
  getGetCatchQueryKey,
  getGetCatchTimelineQueryKey,
  getGetSummaryQueryKey,
  getListCatchesQueryKey,
} from "@workspace/api-client-react";

type CatchQueryClient = Pick<QueryClient, "invalidateQueries">;
type GroupSwitchQueryClient = Pick<QueryClient, "clear">;

export const SAVED_SPOT_CATCH_REFRESH_INTERVAL_MS = 15_000;
export const CATCH_HISTORY_REFRESH_INTERVAL_MS = 15_000;

export function clearGroupSwitchQueryCache(queryClient: GroupSwitchQueryClient): void {
  queryClient.clear();
}

export function savedSpotCatchRefreshOptions(interval = SAVED_SPOT_CATCH_REFRESH_INTERVAL_MS) {
  return {
    refetchInterval: interval,
    refetchIntervalInBackground: false,
  } as const;
}

export function catchHistoryRefreshOptions(interval = CATCH_HISTORY_REFRESH_INTERVAL_MS) {
  return {
    refetchInterval: interval,
    refetchIntervalInBackground: false,
  } as const;
}

export async function invalidateCatchDataQueries(
  queryClient: CatchQueryClient,
  catchId?: string,
): Promise<void> {
  const invalidations = [
    queryClient.invalidateQueries({ queryKey: getListCatchesQueryKey() }),
    queryClient.invalidateQueries({ queryKey: getGetSummaryQueryKey() }),
    queryClient.invalidateQueries({ queryKey: getGetCatchTimelineQueryKey() }),
  ];
  if (catchId) {
    invalidations.push(queryClient.invalidateQueries({ queryKey: getGetCatchQueryKey(catchId) }));
  }
  await Promise.all(invalidations);
}
