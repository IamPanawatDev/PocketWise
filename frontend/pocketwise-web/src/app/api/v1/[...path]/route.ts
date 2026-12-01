import { NextRequest, NextResponse } from "next/server";

export const maxDuration = 60;
import { getAccessToken, getRefreshToken } from "@/lib/server/auth";
import {
  refreshAuthTokensDetailed,
  setAuthCookiesFromData,
  type AuthTokens,
} from "@/lib/server/auth-endpoints";
import { verifyAccessToken } from "@/lib/server/auth/jwt";
import {
  gatewayRegistry,
  type BodyPayload,
  type GatewayContext,
} from "@/lib/server/gateway-registry";
import { handleServerError } from "@/lib/server/api-error";
import { initializeGatewayRoutes } from "@/lib/server/modules";

// Initialize all registered local routes into Smart Gateway
initializeGatewayRoutes();

const SKIP_AUTO_REFRESH_PATHS = new Set([
  "auth/login",
  "auth/register",
  "auth/refresh",
  "auth/logout",
  "auth/forgot-password",
  "auth/reset-password",
  "auth/verify-email",
  "auth/resend-verification",
]);

const COOKIE_CLEARING_PATHS = new Set([
  "auth/logout",
  "users/me/data-reset",
]);

async function isAccessTokenUsable(token: string): Promise<boolean> {
  const claims = await verifyAccessToken(token);
  if (!claims?.sub) return false;
  if (typeof claims.exp === "number" && Date.now() >= claims.exp * 1000 - 30_000) {
    return false;
  }
  return true;
}

async function readBody(req: NextRequest): Promise<BodyPayload> {
  const contentType = req.headers.get("content-type") ?? "";
  if (!contentType) {
    return { body: null, contentType: null };
  }
  if (contentType.includes("multipart/form-data")) {
    const arrayBuffer = await req.arrayBuffer();
    return { body: arrayBuffer, contentType };
  }
  try {
    const json = await req.json();
    return { body: JSON.stringify(json), contentType: "application/json" };
  } catch {
    return { body: null, contentType: null };
  }
}

async function handleRequest(
  req: NextRequest,
  method: string,
  path: string[],
  payload: BodyPayload,
): Promise<NextResponse> {
  const joinedPath = path.join("/");
  let token = await getAccessToken();
  let refreshedTokens: AuthTokens | null = null;

  // Proactively refresh access token on the server when missing/expired and pw_refresh cookie exists
  if (!SKIP_AUTO_REFRESH_PATHS.has(joinedPath)) {
    const hasBearerHeader = req.headers.get("authorization")?.startsWith("Bearer ");
    if (!hasBearerHeader && (!token || !(await isAccessTokenUsable(token)))) {
      const refreshToken = await getRefreshToken();
      if (refreshToken) {
        const clientInfo = {
          userAgent: req.headers.get("user-agent") ?? undefined,
          ip:
            req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
            req.headers.get("x-real-ip") ??
            undefined,
        };
        const refreshResult = await refreshAuthTokensDetailed(refreshToken, clientInfo);
        if (refreshResult.status === "ok") {
          token = refreshResult.tokens.accessToken;
          refreshedTokens = refreshResult.tokens;
        } else if (refreshResult.status === "transient_error") {
          return NextResponse.json(
            {
              success: false,
              error: {
                code: "SERVICE_UNAVAILABLE",
                message: "ระบบยืนยันตัวตนขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง",
              },
            },
            { status: 503 },
          );
        }
        // If "unauthorized", do NOT clear cookies here — let the route return 401 so
        // client-side refresh can still try localStorage fallback token (iOS PWA recovery).
      }
    }
  }

  // Match registered route in Gateway Registry (100% on Vercel Next.js)
  const localMatch = gatewayRegistry.match(method, path);
  if (localMatch) {
    try {
      const ctx: GatewayContext = {
        req,
        method,
        path,
        params: localMatch.params,
        searchParams: req.nextUrl.searchParams,
        token,
        payload,
      };
      const response = await localMatch.handler(ctx);
      const nextRes =
        response instanceof NextResponse
          ? response
          : new NextResponse(response.body, response);

      if (refreshedTokens && !COOKIE_CLEARING_PATHS.has(joinedPath)) {
        setAuthCookiesFromData(nextRes, refreshedTokens);
        if (refreshedTokens.refreshToken) {
          nextRes.headers.set("x-pw-refresh-token", refreshedTokens.refreshToken);
        }
      }

      return nextRes;
    } catch (err) {
      const errRes = handleServerError(err);
      if (refreshedTokens && !COOKIE_CLEARING_PATHS.has(joinedPath)) {
        setAuthCookiesFromData(errRes, refreshedTokens);
        if (refreshedTokens.refreshToken) {
          errRes.headers.set("x-pw-refresh-token", refreshedTokens.refreshToken);
        }
      }
      return errRes;
    }
  }

  // Final Cutover: Fallback to Render has been removed.
  console.warn(
    `[SmartGateway: 404 NOT_FOUND] ${method} /api/v1/${joinedPath} is not registered`,
  );
  return NextResponse.json(
    {
      success: false,
      error: {
        code: "NOT_FOUND",
        message: `ไม่พบ API endpoint: ${method} /api/v1/${joinedPath}`,
      },
    },
    { status: 404 },
  );
}

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ path: string[] }> },
) {
  const { path } = await ctx.params;
  const emptyPayload: BodyPayload = { body: null, contentType: null };
  return handleRequest(req, "GET", path, emptyPayload);
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ path: string[] }> },
) {
  const { path } = await ctx.params;
  const payload = await readBody(req);
  return handleRequest(req, "POST", path, payload);
}

export async function PUT(
  req: NextRequest,
  ctx: { params: Promise<{ path: string[] }> },
) {
  const { path } = await ctx.params;
  const payload = await readBody(req);
  return handleRequest(req, "PUT", path, payload);
}

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ path: string[] }> },
) {
  const { path } = await ctx.params;
  const emptyPayload: BodyPayload = { body: null, contentType: null };
  return handleRequest(req, "DELETE", path, emptyPayload);
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ path: string[] }> },
) {
  const { path } = await ctx.params;
  const payload = await readBody(req);
  return handleRequest(req, "PATCH", path, payload);
}
