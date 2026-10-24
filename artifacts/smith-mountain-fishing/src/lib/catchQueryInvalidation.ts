import type { QueryClient } from "@tanstack/react-query";

type CatchQueryClient = Pick<QueryClient, "invalidateQueries">;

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
