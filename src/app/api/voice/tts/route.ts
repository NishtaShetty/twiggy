import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireRequestUser } from "@/core/http-auth";
import { handleApiError } from "@/core/http-commerce";
import { voiceRateLimiter } from "@/core/rate-limit";
import { synthesizeWithSarvam, VoiceServiceError } from "@/core/voice";

const TtsBodySchema = z.object({
  text: z.string().min(1).max(4000),
  languageCode: z.enum(["hi-IN", "en-IN"]).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const user = await requireRequestUser(req);
    const limit = voiceRateLimiter.check(`voice-tts:${user.id}`);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: { code: "RATE_LIMITED", message: "Too many voice requests. Please wait a moment." } },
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

    const parsed = TtsBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid text." } },
        { status: 400 }
      );
    }

    const result = await synthesizeWithSarvam({
      text: parsed.data.text,
      languageCode: parsed.data.languageCode,
    });

    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof VoiceServiceError) {
      return NextResponse.json(
        { error: { code: err.code, message: err.message } },
        { status: err.status }
      );
    }
    return handleApiError(err);
  }
}
