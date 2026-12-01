import { NextResponse } from "next/server";
import { serverConfig } from "./config";
import { authService } from "./modules/auth/auth.service";
import { AppError } from "./api-error";

const API_BASE_URL = serverConfig.migration.fallbackApiBaseUrl;
const ACCESS_COOKIE = serverConfig.cookies.accessCookieName;
const REFRESH_COOKIE = serverConfig.cookies.refreshCookieName;
const isProd = serverConfig.isProd;

function secondsUntil(iso: string): number {
  const ms = new Date(iso).getTime() - Date.now();
  return Math.max(0, Math.floor(ms / 1000));
}

export interface AuthTokens {
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  refreshTokenExpiresAt: string;
}

export interface AuthEndpointResult {
  ok: boolean;
  status: number;
  data: (AuthTokens & { user: unknown }) | null;
  error: unknown;
}

export async function callAuthEndpoint(
  path: string,
  body: unknown,
  originUrl?: string,
  clientInfo?: { userAgent?: string; ip?: string },
): Promise<AuthEndpointResult> {
  // Use in-process Next.js AuthService first
  try {
    if (path.includes("/auth/login")) {
      const b = (body || {}) as { email?: string; password?: string };
      if (!b?.email || !b?.password) {
        return {
          ok: false,
          status: 400,
          data: null,
          error: {
            code: "VALIDATION_ERROR",
            message: "กรุณากรอกอีเมลและรหัสผ่าน",
          },
        };
      }
      const result = await authService.login(
        b.email,
        b.password,
        clientInfo?.ip,
        clientInfo?.userAgent,
      );
      return {
        ok: true,
        status: 200,
        data: {
          accessToken: result.accessToken,
          accessTokenExpiresAt: result.accessTokenExpiresAt.toISOString(),
          refreshToken: result.refreshToken,
          refreshTokenExpiresAt: result.refreshTokenExpiresAt.toISOString(),
          user: result.user,
        },
        error: null,
      };
    }

    if (path.includes("/auth/register")) {
      const b = (body || {}) as {
        displayName?: string;
        email?: string;
        password?: string;
      };
      if (!b?.displayName || !b?.email || !b?.password) {
        return {
          ok: false,
          status: 400,
          data: null,
          error: {
            code: "VALIDATION_ERROR",
            message: "กรุณากรอกข้อมูลให้ครบถ้วน",
          },
        };
      }
      const result = await authService.register(
        b.displayName,
        b.email,
        b.password,
        clientInfo?.ip,
        clientInfo?.userAgent,
      );
      return {
        ok: true,
        status: 200,
        data: {
          accessToken: result.accessToken,
          accessTokenExpiresAt: result.accessTokenExpiresAt.toISOString(),
          refreshToken: result.refreshToken,
          refreshTokenExpiresAt: result.refreshTokenExpiresAt.toISOString(),
          user: result.user,
        },
        error: null,
      };
    }
  } catch (err: unknown) {
    if (err instanceof AppError) {
      return {
        ok: false,
        status: err.statusCode,
        data: null,
        error: { code: err.code, message: err.message },
      };
    }
    console.error("[callAuthEndpoint] internal error:", err);
    return {
      ok: false,
      status: 500,
      data: null,
      error: {
        code: "INTERNAL_ERROR",
        message: "เกิดข้อผิดพลาดในการประมวลผล",
      },
    };
  }

  // Fallback to fetch if not handled above
  const origin =
    originUrl ||
    (isProd ? "https://pocket-wise.vercel.app" : "http://localhost:3000");

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Origin: origin,
  };
  if (clientInfo?.userAgent) {
    headers["User-Agent"] = clientInfo.userAgent;
  }
  if (clientInfo?.ip) {
    headers["X-Forwarded-For"] = clientInfo.ip;
  }

  const res = await fetch(`${API_BASE_URL}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    cache: "no-store",
  });

  const json = (await res.json()) as {
    success?: boolean;
    data?: AuthEndpointResult["data"];
    error?: unknown;
  };

  return {
    ok: res.status >= 200 && res.status < 300 && json.success === true,
    status: res.status,
    data: json.data ?? null,
    error: json.error ?? null,
  };
}

export type RefreshTokenResult =
  | { status: "ok"; tokens: AuthTokens }
  | { status: "unauthorized" }
  | { status: "transient_error" };

const inFlightRefreshes = new Map<string, Promise<RefreshTokenResult>>();

export async function refreshAuthTokensDetailed(
  refreshToken: string,
  clientInfo?: { userAgent?: string; ip?: string },
): Promise<RefreshTokenResult> {
  const trimmed = refreshToken.trim();
  if (!trimmed) {
    return { status: "unauthorized" };
  }

  const existing = inFlightRefreshes.get(trimmed);
  if (existing) {
    return existing;
  }

  const promise: Promise<RefreshTokenResult> = (async () => {
    let outcome: RefreshTokenResult = { status: "transient_error" };
    try {
      const result = await authService.refresh(
        trimmed,
        clientInfo?.ip,
        clientInfo?.userAgent,
      );
      outcome = {
        status: "ok",
        tokens: {
          accessToken: result.accessToken,
          accessTokenExpiresAt: result.accessTokenExpiresAt.toISOString(),
          refreshToken: result.refreshToken,
          refreshTokenExpiresAt: result.refreshTokenExpiresAt.toISOString(),
        },
      };
      return outcome;
    } catch (err) {
      if (err instanceof AppError && (err.statusCode === 401 || err.statusCode === 403)) {
        outcome = { status: "unauthorized" };
        return outcome;
      }
      console.error("[refreshAuthTokens] Transient error during refresh:", err);
      outcome = { status: "transient_error" };
      return outcome;
    } finally {
      if (outcome.status === "ok") {
        // Keep successful result briefly to deduplicate concurrent bursts on the same instance
        setTimeout(() => {
          inFlightRefreshes.delete(trimmed);
        }, 5000);
      } else {
        inFlightRefreshes.delete(trimmed);
      }
    }
  })();

  inFlightRefreshes.set(trimmed, promise);
  return promise;
}

export async function refreshAuthTokens(
  refreshToken: string,
  clientInfo?: { userAgent?: string; ip?: string },
): Promise<AuthTokens | null> {
  const result = await refreshAuthTokensDetailed(refreshToken, clientInfo);
  return result.status === "ok" ? result.tokens : null;
}

export function setAuthCookiesFromData(
  res: NextResponse,
  data: AuthTokens,
): void {
  const base = {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax" as const,
    path: "/",
  };

  res.cookies.set(ACCESS_COOKIE, data.accessToken, {
    ...base,
    maxAge: secondsUntil(data.accessTokenExpiresAt),
    expires: new Date(data.accessTokenExpiresAt),
  });
  res.cookies.set(REFRESH_COOKIE, data.refreshToken, {
    ...base,
    maxAge: secondsUntil(data.refreshTokenExpiresAt),
    expires: new Date(data.refreshTokenExpiresAt),
  });
}

export function clearAuthCookiesFrom(res: NextResponse): void {
  res.cookies.set(ACCESS_COOKIE, "", { path: "/", maxAge: 0 });
  res.cookies.set(REFRESH_COOKIE, "", { path: "/", maxAge: 0 });
  res.cookies.delete(ACCESS_COOKIE);
  res.cookies.delete(REFRESH_COOKIE);
}
