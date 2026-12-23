import { NextResponse } from "next/server";
import { AuthError } from "./auth";
import { CommerceError } from "./errors";

export function handleApiError(err: unknown): NextResponse {
  if (err instanceof AuthError) {
    return NextResponse.json(
      { error: { code: err.code, message: err.message } },
      { status: err.status }
    );
  }
  if (err instanceof CommerceError) {
    return NextResponse.json(
      { error: { code: err.code, message: err.message, details: err.details } },
      { status: err.status }
    );
  }
  console.error("Unexpected API error:", err);
  return NextResponse.json(
    { error: { code: "INTERNAL_ERROR", message: "Internal server error." } },
    { status: 500 }
  );
}
