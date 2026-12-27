const SARVAM_BASE_URL = "https://api.sarvam.ai";
const MAX_TTS_CHARS = 2400;

export class VoiceServiceError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number
  ) {
    super(message);
  }
}

/**
 * Cleans Markdown, URLs, and currency symbols so TTS reads assistant replies naturally.
 */
export function sanitizeTextForSpeech(raw: string): string {
  const cleaned = raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/₹\s*(\d+(?:[.,]\d+)?)/g, "$1 rupees")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_~>-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (cleaned.length <= MAX_TTS_CHARS) return cleaned;
  return `${cleaned.slice(0, MAX_TTS_CHARS - 3).trim()}...`;
}

function getSarvamApiKey(): string {
  const key = process.env.SARVAM_API_KEY?.trim();
  if (!key) {
    throw new VoiceServiceError(
      "VOICE_NOT_CONFIGURED",
      "SARVAM_API_KEY is not configured on the server.",
      503
    );
  }
  return key;
}

/**
 * Transcribes English / Hinglish speech via Sarvam saaras:v4 in translit (Roman script) mode.
 */
export async function transcribeWithSarvam(params: {
  audio: Blob;
  filename?: string;
  languageCode?: string;
}): Promise<{ transcript: string; languageCode?: string }> {
  const apiKey = getSarvamApiKey();
  const baseMime = (params.audio.type || "audio/webm").split(";")[0]?.trim() || "audio/webm";
  const normalizedBlob = new Blob([await params.audio.arrayBuffer()], { type: baseMime });

  const form = new FormData();
  form.append("file", normalizedBlob, params.filename || "voice.webm");
  form.append("model", "saaras:v4");
  form.append("mode", "translit");
  if (params.languageCode) {
    form.append("language_code", params.languageCode);
  }

  const res = await fetch(`${SARVAM_BASE_URL}/speech-to-text`, {
    method: "POST",
    headers: {
      "api-subscription-key": apiKey,
    },
    body: form,
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new VoiceServiceError(
      "STT_UPSTREAM_ERROR",
      `Sarvam STT failed (${res.status})${detail ? `: ${detail.slice(0, 180)}` : ""}`,
      res.status >= 400 && res.status < 500 ? 400 : 502
    );
  }

  const data = (await res.json()) as {
    transcript?: string;
    language_code?: string;
  };
  return {
    transcript: (data.transcript ?? "").trim(),
    languageCode: data.language_code,
  };
}

const HINGLISH_MARKERS =
  /\b(haan|nahi|nahin|karo|kar do|kardo|kya|hai|hain|mujhe|mera|meri|bina|teekha|rupaye|bhai|chahiye|theek|acha|accha|mein|hoon|andar|aur|sirf|mat|ruko)\b/i;

/**
 * Returns true when text contains common Roman-script Hinglish words.
 */
export function isHinglishText(text: string): boolean {
  return HINGLISH_MARKERS.test(text);
}

/**
 * Synthesizes English / Hinglish speech via Sarvam bulbul:v4-flash.
 */
export async function synthesizeWithSarvam(params: {
  text: string;
  languageCode?: "hi-IN" | "en-IN";
}): Promise<{ audioBase64: string }> {
  const apiKey = getSarvamApiKey();
  const cleanText = sanitizeTextForSpeech(params.text);
  if (!cleanText) {
    throw new VoiceServiceError("EMPTY_TEXT", "Nothing to speak.", 400);
  }

  const languageCode = params.languageCode ?? (isHinglishText(cleanText) ? "hi-IN" : "en-IN");
  const speaker = process.env.SARVAM_TTS_SPEAKER?.trim() || "shubh_enhi_ads";
  const res = await fetch(`${SARVAM_BASE_URL}/text-to-speech`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "api-subscription-key": apiKey,
    },
    body: JSON.stringify({
      text: cleanText,
      model: "bulbul:v4-flash",
      language_code: languageCode,
      speaker,
    }),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new VoiceServiceError(
      "TTS_UPSTREAM_ERROR",
      `Sarvam TTS failed (${res.status})${detail ? `: ${detail.slice(0, 180)}` : ""}`,
      res.status >= 400 && res.status < 500 ? 400 : 502
    );
  }

  const data = (await res.json()) as { audios?: string[] };
  const audioBase64 = data.audios?.[0];
  if (!audioBase64) {
    throw new VoiceServiceError("TTS_EMPTY_AUDIO", "Sarvam TTS returned no audio.", 502);
  }
  return { audioBase64 };
}
