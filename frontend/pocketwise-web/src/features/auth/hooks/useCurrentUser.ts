"use client";

import { useQuery } from "@tanstack/react-query";
import { apiClient, ApiError } from "@/lib/api-client";
import type { UserProfileResponse } from "@/types/auth.types";

export function useCurrentUser(enabled = true) {
  return useQuery({
    queryKey: ["me"],
    queryFn: () => apiClient.get<UserProfileResponse>("/api/v1/auth/me"),
    enabled,
    retry: (failureCount, error) => {
      // Never retry definitive 401/403 auth failures; retry once on transient network/503 blips
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        return false;
      }
      return failureCount < 1;
    },
    staleTime: 60_000,
  });
}
