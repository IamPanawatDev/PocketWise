// Client-side API client. Calls same-origin Next.js BFF routes
// (which hold the httpOnly cookie tokens), not the backend directly.

import type { ApiResponse } from "@/types/api.types";
import {
  clearFallbackRefreshToken,
  refreshClientSession,
  setFallbackRefreshToken,
} from "@/lib/auth-refresh";

export class ApiError extends Error {
  code: string;
  status: number;
  details?: { field: string; message: string }[];

  constructor(
    code: string,
    message: string,
    status: number,
    details?: { field: string; message: string }[],
  ) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

let isRedirecting = false;

function syncRotatedRefreshHeader(res: Response): void {
  if (typeof window === "undefined") return;
  const rotatedRefresh = res.headers.get("x-pw-refresh-token");
  if (rotatedRefresh) {
    setFallbackRefreshToken(rotatedRefresh);
  }
}

function isPublicAuthPath(pathname: string): boolean {
  return (
    pathname.startsWith("/login") ||
    pathname.startsWith("/register") ||
    pathname.startsWith("/forgot-password") ||
    pathname.startsWith("/reset-password") ||
    pathname.startsWith("/terms") ||
    pathname.startsWith("/privacy-policy") ||
    pathname.startsWith("/verify-email")
  );
}

export interface ApiRequestOptions extends RequestInit {
  timeoutMs?: number;
}

async function request<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const isFormData = typeof FormData !== "undefined" && options.body instanceof FormData;
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> ?? {}),
  };
  if (!isFormData && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }

  // Generous timeout for cold starts & OCR uploads (120s for file uploads, 60s for normal API calls)
  const defaultTimeout = isFormData ? 120_000 : 60_000;
  const timeoutMs = options.timeoutMs ?? defaultTimeout;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch(path, {
      ...options,
      credentials: "include",
      headers,
      cache: "no-store",
      signal: options.signal ?? controller.signal,
    });
  } catch (err: unknown) {
    clearTimeout(timer);
    const isAbort = err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError");
    if (isAbort) {
      throw new ApiError(
        "TIMEOUT",
        "การเชื่อมต่อหมดเวลา (เซิร์ฟเวอร์อาจใช้เวลาเริ่มทำงาน) กรุณาลองใหม่อีกครั้ง",
        408,
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }

  syncRotatedRefreshHeader(res);

  // If 401 and not an auth route itself, try one coordinated token refresh and retry
  let refreshTransientFailed = false;
  if (res.status === 401 && !path.startsWith("/api/auth/")) {
    const refreshResult = await refreshClientSession({ forceRefresh: true });
    if (refreshResult.status === "ok") {
      const retryController = new AbortController();
      const retryTimer = setTimeout(() => retryController.abort(), timeoutMs);
      try {
        res = await fetch(path, {
          ...options,
          credentials: "include",
          headers,
          cache: "no-store",
          signal: options.signal ?? retryController.signal,
        });
        syncRotatedRefreshHeader(res);
      } finally {
        clearTimeout(retryTimer);
      }
    } else if (refreshResult.status === "transient_error") {
      // Do NOT clear fallback refresh token or kick user to /login on flaky network / 503!
      refreshTransientFailed = true;
    }
  }

  if (refreshTransientFailed) {
    throw new ApiError(
      "SERVICE_UNAVAILABLE",
      "ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อยืนยันเซสชันได้ชั่วคราว กรุณาลองใหม่อีกครั้ง",
      503,
    );
  }

  let json: ApiResponse<T> | null = null;
  try {
    json = (await res.json()) as ApiResponse<T>;
  } catch {
    // non-JSON response (e.g. 204 No Content)
  }

  if (!res.ok) {
    if (
      res.status === 401 &&
      typeof window !== "undefined" &&
      !isRedirecting &&
      !isPublicAuthPath(window.location.pathname)
    ) {
      isRedirecting = true;
      clearFallbackRefreshToken();
      window.location.href = `/login?from=${encodeURIComponent(window.location.pathname)}`;
    }

    const isMaintenance =
      res.status === 503 &&
      ((json as any)?.errorCode === "MAINTENANCE_MODE" || (json as any)?.error?.code === "MAINTENANCE_MODE");

    if (isMaintenance && typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("pocketwise:maintenance-active", {
          detail: {
            message: (json as any)?.message || (json as any)?.error?.message || "ระบบกำลังอยู่ระหว่างการปรับปรุงประสิทธิภาพ กรุณากลับมาใหม่อีกครั้งในภายหลัง",
            data: (json as any)?.data,
          },
        })
      );
    }

    const error = json?.error;
    throw new ApiError(
      error?.code ?? "INTERNAL_ERROR",
      error?.message ?? "เกิดข้อผิดพลาดในการดำเนินการ",
      res.status,
      error?.details,
    );
  }

  if (json && json.success) {
    return json.data as T;
  }

  return (json?.data ?? (undefined as unknown)) as T;
}

export const apiClient = {
  get<T>(path: string, options?: ApiRequestOptions) {
    return request<T>(path, { ...options, method: "GET" });
  },
  post<T>(path: string, body?: unknown, options?: ApiRequestOptions) {
    const isFormData = typeof FormData !== "undefined" && body instanceof FormData;
    return request<T>(path, {
      ...options,
      method: "POST",
      body: isFormData ? (body as FormData) : body !== undefined ? JSON.stringify(body) : undefined,
    });
  },
  put<T>(path: string, body?: unknown, options?: ApiRequestOptions) {
    const isFormData = typeof FormData !== "undefined" && body instanceof FormData;
    return request<T>(path, {
      ...options,
      method: "PUT",
      body: isFormData ? (body as FormData) : body !== undefined ? JSON.stringify(body) : undefined,
    });
  },
  patch<T>(path: string, body?: unknown, options?: ApiRequestOptions) {
    const isFormData = typeof FormData !== "undefined" && body instanceof FormData;
    return request<T>(path, {
      ...options,
      method: "PATCH",
      body: isFormData ? (body as FormData) : body !== undefined ? JSON.stringify(body) : undefined,
    });
  },
  delete<T>(path: string, options?: ApiRequestOptions) {
    return request<T>(path, { ...options, method: "DELETE" });
  },
};
