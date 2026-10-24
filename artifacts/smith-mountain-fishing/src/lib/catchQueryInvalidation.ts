import type { QueryClient } from "@tanstack/react-query";

type CatchQueryClient = Pick<QueryClient, "invalidateQueries">;

export const SAVED_SPOT_CATCH_REFRESH_INTERVAL_MS = 15_000;

export function savedSpotCatchRefreshOptions(interval = SAVED_SPOT_CATCH_REFRESH_INTERVAL_MS) {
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
    queryClient.invalidateQueries({ queryKey: ["/api/catches"] }),
    queryClient.invalidateQueries({ queryKey: ["/api/stats/summary"] }),
    queryClient.invalidateQueries({ queryKey: ["/api/stats/timeline"] }),
  ];
  if (catchId) {
    invalidations.push(queryClient.invalidateQueries({ queryKey: [`/api/catches/${catchId}`] }));
  }
  await Promise.all(invalidations);
}
