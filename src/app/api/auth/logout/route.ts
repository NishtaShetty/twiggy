import { NextRequest, NextResponse } from "next/server";
import { revokeToken } from "@/core/auth";
import { extractRawToken, SESSION_COOKIE_NAME } from "@/core/http-auth";

export async function POST(req: NextRequest) {
  const rawToken = extractRawToken(req);
  if (rawToken) {
    await revokeToken(rawToken);
  }
  const res = NextResponse.json({ ok: true }, { status: 200 });
  res.cookies.delete(SESSION_COOKIE_NAME);
  return res;
}
