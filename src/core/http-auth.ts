import { NextRequest, NextResponse } from "next/server";
import { authenticateToken, AuthError, type AuthenticatedUser } from "./auth";

export const SESSION_COOKIE_NAME = "tg_session";

export function getClientIp(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0]?.trim() || "unknown";
  }
  return req.headers.get("x-real-ip") ?? "unknown";
}

export function extractRawToken(req: NextRequest): string | null {
  const authHeader = req.headers.get("authorization");
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const cookieToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  return cookieToken?.trim() || null;
}

export async function requireRequestUser(req: NextRequest): Promise<AuthenticatedUser> {
  const rawToken = extractRawToken(req);
  if (!rawToken) {
    throw new AuthError("UNAUTHORIZED", "Authentication required.", 401);
  }
  const user = await authenticateToken(rawToken);
  if (!user) {
    throw new AuthError("UNAUTHORIZED", "Invalid or expired token.", 401);
  }
  return user;
}

export function setSessionCookie(res: NextResponse, rawToken: string): void {
  res.cookies.set(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 30 * 24 * 60 * 60,
  });
}

export function handleAuthError(err: unknown): NextResponse {
  if (err instanceof AuthError) {
    return NextResponse.json(
      { error: { code: err.code, message: err.message } },
      { status: err.status }
    );
  }
  console.error("Unexpected auth error:", err);
  return NextResponse.json(
    { error: { code: "INTERNAL_ERROR", message: "Internal server error." } },
    { status: 500 }
  );
}
