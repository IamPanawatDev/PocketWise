import { NextRequest, NextResponse } from "next/server";
import { getAccessToken, getRefreshToken } from "@/lib/server/auth";
import {
  clearAuthCookiesFrom,
  refreshAuthTokensDetailed,
  setAuthCookiesFromData,
} from "@/lib/server/auth-endpoints";
import { verifyAccessToken } from "@/lib/server/auth/jwt";

async function isValidAndFreshAccessToken(token: string): Promise<boolean> {
  const claims = await verifyAccessToken(token);
  if (!claims?.sub) return false;
  if (typeof claims.exp === "number" && Date.now() >= claims.exp * 1000 - 30_000) {
    return false;
  }
  return true;
}

function getClientInfo(req: NextRequest) {
  return {
    userAgent: req.headers.get("user-agent") ?? undefined,
    ip:
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
      req.headers.get("x-real-ip") ??
      undefined,
  };
}

async function handleTokenRequest(req: NextRequest, bodyRefreshToken?: string | null) {
  const forceRefresh = req.nextUrl.searchParams.get("refresh") === "true";
  const token = await getAccessToken();

  if (token && !forceRefresh && (await isValidAndFreshAccessToken(token))) {
    return NextResponse.json({ accessToken: token });
  }

  const cookieRefreshToken = await getRefreshToken();
  const candidates: string[] = [];
  if (cookieRefreshToken && cookieRefreshToken.trim()) {
    candidates.push(cookieRefreshToken.trim());
  }
  if (
    bodyRefreshToken &&
    bodyRefreshToken.trim() &&
    bodyRefreshToken.trim() !== cookieRefreshToken?.trim()
  ) {
    candidates.push(bodyRefreshToken.trim());
  }

  const clientInfo = getClientInfo(req);
  let sawTransientError = false;

  for (const candidate of candidates) {
    const result = await refreshAuthTokensDetailed(candidate, clientInfo);
    if (result.status === "ok") {
      const res = NextResponse.json({
        accessToken: result.tokens.accessToken,
        refreshToken: result.tokens.refreshToken,
      });
      setAuthCookiesFromData(res, result.tokens);
      return res;
    }
    if (result.status === "transient_error") {
      sawTransientError = true;
    }
  }

  // Never clear cookies on transient DB/server errors — let the client retry
  if (sawTransientError) {
    return NextResponse.json(
      {
        accessToken: null,
        error: {
          code: "SERVICE_UNAVAILABLE",
          message: "ระบบยืนยันตัวตนขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง",
        },
      },
      { status: 503 },
    );
  }

  // Only clear cookies when all candidate refresh tokens were definitively invalid/missing
  const res = NextResponse.json({ accessToken: null }, { status: 401 });
  clearAuthCookiesFrom(res);
  return res;
}

export async function GET(req: NextRequest) {
  return handleTokenRequest(req);
}

export async function POST(req: NextRequest) {
  let bodyRefreshToken: string | null = null;
  try {
    const json = await req.json();
    bodyRefreshToken = typeof json?.refreshToken === "string" ? json.refreshToken : null;
  } catch {}
  return handleTokenRequest(req, bodyRefreshToken);
}
