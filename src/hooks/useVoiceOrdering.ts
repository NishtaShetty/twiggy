"use client";

import { useCallback, useEffect, useRef, useState } from "react";

interface UseVoiceOrderingOptions {
  onTranscript: (text: string) => void;
}

function pickSupportedMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return undefined;
  }
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type));
}

export function useVoiceOrdering({ onTranscript }: UseVoiceOrderingOptions) {
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [voiceRepliesEnabled, setVoiceRepliesEnabled] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const stopSpeaking = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = "";
      audioRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
  }, []);

  useEffect(() => {
    return () => {
      stopSpeaking();
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [stopSpeaking]);

  const startRecording = useCallback(async () => {
    setVoiceError(null);
    stopSpeaking();

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setVoiceError("Voice recording is not supported in this browser.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mimeType = pickSupportedMimeType();
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      chunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        recorderRef.current = null;

        const rawType = recorder.mimeType || "audio/webm";
        const baseMime = rawType.split(";")[0]?.trim() || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: baseMime });
        chunksRef.current = [];

        if (blob.size === 0) {
          setIsTranscribing(false);
          return;
        }

        setIsTranscribing(true);
        try {
          const form = new FormData();
          const ext = baseMime.includes("mp4") ? "mp4" : baseMime.includes("ogg") ? "ogg" : "webm";
          form.append("audio", blob, `voice.${ext}`);

          const res = await fetch("/api/voice/stt", {
            method: "POST",
            body: form,
          });
          const data = (await res.json()) as {
            transcript?: string;
            error?: { message?: string };
          };
          if (!res.ok) {
            setVoiceError(data.error?.message || "Could not transcribe voice.");
            return;
          }
          if (data.transcript?.trim()) {
            onTranscript(data.transcript.trim());
          } else {
            setVoiceError("Didn't catch that. Please try speaking again.");
          }
        } catch {
          setVoiceError("Network error while transcribing voice.");
        } finally {
          setIsTranscribing(false);
        }
      };

      recorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch {
      setVoiceError("Microphone permission denied or unavailable.");
    }
  }, [onTranscript, stopSpeaking]);

  const stopRecording = useCallback(() => {
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
    setIsRecording(false);
  }, []);

  const toggleRecording = useCallback(() => {
    if (isRecording) {
      stopRecording();
    } else {
      void startRecording();
    }
  }, [isRecording, startRecording, stopRecording]);

  const speak = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      stopSpeaking();
      setVoiceError(null);
      setIsSpeaking(true);

      try {
        const res = await fetch("/api/voice/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: trimmed }),
        });

        if (res.ok) {
          const data = (await res.json()) as { audioBase64?: string };
          if (data.audioBase64) {
            const audio = new Audio(`data:audio/wav;base64,${data.audioBase64}`);
            audioRef.current = audio;
            audio.onended = () => setIsSpeaking(false);
            audio.onerror = () => setIsSpeaking(false);
            await audio.play();
            return;
          }
        }
      } catch {
        // Fall back to browser speechSynthesis below
      }

      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        const cleanFallback = trimmed.replace(/[*_`#>-]+/g, " ").replace(/₹\s*(\d+)/g, "$1 rupees");
        const utterance = new SpeechSynthesisUtterance(cleanFallback);
        utterance.lang = "en-IN";
        utterance.onend = () => setIsSpeaking(false);
        utterance.onerror = () => setIsSpeaking(false);
        window.speechSynthesis.speak(utterance);
      } else {
        setIsSpeaking(false);
      }
    },
    [stopSpeaking]
  );

  return {
    isRecording,
    isTranscribing,
    isSpeaking,
    voiceRepliesEnabled,
    setVoiceRepliesEnabled,
    voiceError,
    setVoiceError,
    toggleRecording,
    speak,
    stopSpeaking,
  };
}
