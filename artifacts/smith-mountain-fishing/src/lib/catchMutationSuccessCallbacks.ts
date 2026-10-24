import type { QueryClient } from "@tanstack/react-query";
import { invalidateCatchDataQueries } from "./catchQueryInvalidation";

type SuccessEffect<T> = (result: T) => void | Promise<void>;

function invalidatingSuccessCallback<T>(
  queryClient: QueryClient,
  catchId: string | undefined,
  afterSuccess?: SuccessEffect<T>,
) {
  return async (result: T) => {
    await invalidateCatchDataQueries(queryClient, catchId);
    await afterSuccess?.(result);
  };
}

export function createCatchMutationSuccessCallbacks(queryClient: QueryClient) {
  return {
    create: <T>(afterSuccess?: SuccessEffect<T>) =>
      invalidatingSuccessCallback(queryClient, undefined, afterSuccess),
    edit: <T>(catchId: string, afterSuccess?: SuccessEffect<T>) =>
      invalidatingSuccessCallback(queryClient, catchId, afterSuccess),
    split: <T>(catchId: string, afterSuccess?: SuccessEffect<T>) =>
      invalidatingSuccessCallback(queryClient, catchId, afterSuccess),
    delete: <T>(catchId: string, afterSuccess?: SuccessEffect<T>) =>
      invalidatingSuccessCallback(queryClient, catchId, afterSuccess),
  };
}
