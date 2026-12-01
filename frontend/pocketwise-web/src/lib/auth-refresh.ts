// Shared client-side session refresh coordinator.
// Ensures api-client, SSE/SignalR, LoginForm, and PWA entry restore all share ONE
// in-flight refresh mutex and never race or wipe tokens on transient network errors.

export const FALLBACK_REFRESH_STORAGE_KEY = "pw_fallback_refresh";
export const RESTORE_GUARD_STORAGE_KEY = "pw_restore_tried";

export type RefreshSessionResult =
  | { status: "ok"; accessToken: string; refreshToken?: string }
  | { status: "unauthorized" }
  | { status: "transient_error" };

export function getFallbackRefreshToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const val = localStorage.getItem(FALLBACK_REFRESH_STORAGE_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function setFallbackRefreshToken(token: string | null | undefined): void {
  if (typeof window === "undefined" || !token || !token.trim()) return;
  try {
    localStorage.setItem(FALLBACK_REFRESH_STORAGE_KEY, token.trim());
  } catch {
    // ignore storage quota / private mode errors
  }
}

export function clearFallbackRefreshToken(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(FALLBACK_REFRESH_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function clearRestoreGuard(): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.removeItem(RESTORE_GUARD_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function isRecentRestoreLoop(targetPath: string, windowMs = 10_000): boolean {
  if (typeof window === "undefined") return false;
  try {
    const raw = sessionStorage.getItem(RESTORE_GUARD_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { path?: string; at?: number };
    if (
      parsed.path === targetPath &&
      typeof parsed.at === "number" &&
      Date.now() - parsed.at < windowMs
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function markRestoreAttempt(targetPath: string): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(
      RESTORE_GUARD_STORAGE_KEY,
      JSON.stringify({ path: targetPath, at: Date.now() }),
    );
  } catch {
    // ignore
  }
}

let inFlightRefreshPromise: Promise<RefreshSessionResult> | null = null;
let lastSuccess: { result: Extract<RefreshSessionResult, { status: "ok" }>; at: number } | null = null;
const SUCCESS_REUSE_WINDOW_MS = 2_500;

export async function refreshClientSession(options?: {
  forceRefresh?: boolean;
  timeoutMs?: number;
}): Promise<RefreshSessionResult> {
  const forceRefresh = options?.forceRefresh ?? false;
  const timeoutMs = options?.timeoutMs ?? 15_000;

  if (inFlightRefreshPromise) {
    return inFlightRefreshPromise;
  }

  // If another caller just refreshed successfully within the last 2.5s, reuse it
  if (lastSuccess && Date.now() - lastSuccess.at < SUCCESS_REUSE_WINDOW_MS) {
    return lastSuccess.result;
  }

  inFlightRefreshPromise = (async (): Promise<RefreshSessionResult> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const fallback = getFallbackRefreshToken();
      const url = forceRefresh ? "/api/auth/token?refresh=true" : "/api/auth/token";
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        cache: "no-store",
        body: JSON.stringify({ refreshToken: fallback ?? undefined }),
        signal: controller.signal,
      });

      if (res.status === 401 || res.status === 403) {
        clearFallbackRefreshToken();
        lastSuccess = null;
        return { status: "unauthorized" };
      }

      if (!res.ok) {
        // 500/502/503/504 — transient server/DB hiccup; keep fallback token intact!
        return { status: "transient_error" };
      }

      const data = (await res.json()) as {
        accessToken?: string | null;
        refreshToken?: string | null;
      };

      if (data?.refreshToken) {
        setFallbackRefreshToken(data.refreshToken);
      }

      if (data?.accessToken) {
        const okResult: Extract<RefreshSessionResult, { status: "ok" }> = {
          status: "ok",
          accessToken: data.accessToken,
          refreshToken: data.refreshToken ?? undefined,
        };
        lastSuccess = { result: okResult, at: Date.now() };
        return okResult;
      }

      clearFallbackRefreshToken();
      lastSuccess = null;
      return { status: "unauthorized" };
    } catch {
      // Network offline / AbortError / iOS waking up — NEVER wipe fallback refresh token!
      return { status: "transient_error" };
    } finally {
      clearTimeout(timer);
      inFlightRefreshPromise = null;
    }
  })();

  return inFlightRefreshPromise;
}
