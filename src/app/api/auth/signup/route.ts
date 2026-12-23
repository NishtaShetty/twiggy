import { NextRequest, NextResponse } from "next/server";
import { createUserAndToken, SignupInputSchema } from "@/core/auth";
import { getClientIp, handleAuthError, setSessionCookie } from "@/core/http-auth";
import { loginRateLimiter } from "@/core/rate-limit";

export async function POST(req: NextRequest) {
  const limit = loginRateLimiter.check(`signup:${getClientIp(req)}`);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: { code: "RATE_LIMITED", message: "Too many signup attempts. Please try again later." } },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
      { status: 400 }
    );
  }

  const parsed = SignupInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid input." } },
      { status: 400 }
    );
  }

  try {
    const { user, token } = await createUserAndToken(parsed.data);
    const res = NextResponse.json({ user, token }, { status: 201 });
    setSessionCookie(res, token);
    return res;
  } catch (err) {
    return handleAuthError(err);
  }
}
