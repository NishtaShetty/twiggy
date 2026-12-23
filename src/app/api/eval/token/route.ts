import { NextRequest, NextResponse } from "next/server";
import { createEvalUserToken, EvalTokenInputSchema } from "@/core/auth";
import { getClientIp, handleAuthError } from "@/core/http-auth";
import { evalTokenRateLimiter } from "@/core/rate-limit";

export async function POST(req: NextRequest) {
  const limit = evalTokenRateLimiter.check(`eval:${getClientIp(req)}`);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: { code: "RATE_LIMITED", message: "Too many eval token requests." } },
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

  const parsed = EvalTokenInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: parsed.error.issues[0]?.message ?? "Invalid eval profile.",
        },
      },
      { status: 400 }
    );
  }

  try {
    const { token } = await createEvalUserToken(parsed.data);
    return NextResponse.json({ token }, { status: 201 });
  } catch (err) {
    return handleAuthError(err);
  }
}
