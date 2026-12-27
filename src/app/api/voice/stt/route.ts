import { NextRequest, NextResponse } from "next/server";
import { requireRequestUser } from "@/core/http-auth";
import { handleApiError } from "@/core/http-commerce";
import { voiceRateLimiter } from "@/core/rate-limit";
import { transcribeWithSarvam, VoiceServiceError } from "@/core/voice";

const MAX_AUDIO_BYTES = 5 * 1024 * 1024; // 5 MB (~30s compressed webm/wav)

export async function POST(req: NextRequest) {
  try {
    const user = await requireRequestUser(req);
    const limit = voiceRateLimiter.check(`voice-stt:${user.id}`);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: { code: "RATE_LIMITED", message: "Too many voice requests. Please wait a moment." } },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
      );
    }

    const formData = await req.formData();
    const audio = formData.get("audio");
    if (!(audio instanceof Blob) || audio.size === 0) {
      return NextResponse.json(
        { error: { code: "INVALID_AUDIO", message: "Please provide a non-empty audio recording." } },
        { status: 400 }
      );
    }
    if (audio.size > MAX_AUDIO_BYTES) {
      return NextResponse.json(
        { error: { code: "AUDIO_TOO_LARGE", message: "Audio clip is too large. Keep recordings under 30 seconds." } },
        { status: 413 }
      );
    }

    const languageCodeRaw = formData.get("languageCode");
    const languageCode = typeof languageCodeRaw === "string" && languageCodeRaw.trim()
      ? languageCodeRaw.trim()
      : undefined;

    const result = await transcribeWithSarvam({
      audio,
      filename: audio instanceof File && audio.name ? audio.name : "voice.webm",
      languageCode,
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
