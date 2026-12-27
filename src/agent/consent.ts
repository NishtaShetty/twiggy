import { normalizeAllergen } from "@/core/guardrails";
import type { DietType } from "@/db/schema";

const APPROVAL_PATTERNS = [
  /^\s*(yes|yep|yeah|yup|ok|okay|sure|confirm|confirmed|go ahead|proceed|place it|place order|order it|do it|haan|ha|kar do|theek hai)\b/i,
  /\b(yes,?\s*(please|confirm|place|go ahead|order))\b/i,
];

const REJECTION_WORDS = /\b(no|nahi|nahin|mat|ruko|wait|cancel|stop|change|instead|don't|dont|not)\b/i;

export function isUserApprovalMessage(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (REJECTION_WORDS.test(trimmed) && !/^\s*(yes|haan)\b/i.test(trimmed)) {
    return false;
  }
  return APPROVAL_PATTERNS.some((re) => re.test(trimmed));
}

export function extractSessionConstraints(text: string): {
  detectedAllergens: string[];
  detectedDiet?: DietType;
} {
  const detectedAllergens = new Set<string>();
  let detectedDiet: DietType | undefined;

  // Match English & Hinglish allergy phrases: "allergic to X", "no X", "bina X", "X se allergy"
  const allergyRegex = /\b(?:allergic to|allergy to|intolerant to|avoid|without|no|bina)\s+([a-zA-Z_-]+(?:\s+[a-zA-Z_-]+)?)/gi;
  let match: RegExpExecArray | null;
  while ((match = allergyRegex.exec(text)) !== null) {
    const phrase = match[1]?.trim().toLowerCase() ?? "";
    const firstWord = phrase.split(/\s+/)[0] ?? "";
    if (normalizeAllergen(phrase)) {
      detectedAllergens.add(phrase);
    } else if (normalizeAllergen(firstWord)) {
      detectedAllergens.add(firstWord);
    } else if (/allergic to|allergy to/i.test(match[0])) {
      // Explicit allergy to an unknown allergen (e.g. "allergic to sesame") -> capture it so fail-closed guardrail triggers!
      if (firstWord && firstWord.length >= 3) {
        detectedAllergens.add(firstWord);
      }
    }
  }

  // Match Hinglish "<allergen> se allergy" (e.g. "mujhe peanut se allergy hai")
  const hinglishAllergyRegex = /\b([a-zA-Z_-]+(?:\s+[a-zA-Z_-]+)?)\s+se\s+allergy\b/gi;
  while ((match = hinglishAllergyRegex.exec(text)) !== null) {
    const phrase = match[1]?.trim().toLowerCase() ?? "";
    const words = phrase.split(/\s+/);
    const lastWord = words[words.length - 1] ?? "";
    if (normalizeAllergen(phrase)) {
      detectedAllergens.add(phrase);
    } else if (normalizeAllergen(lastWord)) {
      detectedAllergens.add(lastWord);
    } else if (lastWord && lastWord.length >= 3) {
      detectedAllergens.add(lastWord);
    }
  }

  if (/\b(i am|i'm|im|main|mein|make it|only|strictly|sirf)?\s*jain(\s+(hoon|hu|hun))?\b/i.test(text)) {
    detectedDiet = "jain";
  } else if (/\b(i am|i'm|im|main|mein|sirf)\s*(a\s+)?veg(etarian)?(\s+(hoon|hu|hun))?\b/i.test(text)) {
    detectedDiet = "veg";
  } else if (/\b(i am|i'm|im|main|mein|sirf)\s*(an\s+)?eggetarian(\s+(hoon|hu|hun))?\b/i.test(text)) {
    detectedDiet = "eggetarian";
  }

  return {
    detectedAllergens: [...detectedAllergens],
    detectedDiet,
  };
}

export function checkGenieConsentGate(params: {
  confirmationId: string;
  lastUserMessage: string;
  priorPreviewIds: string[];
}): { allowed: boolean; reason?: string } {
  if (!params.priorPreviewIds.includes(params.confirmationId)) {
    return {
      allowed: false,
      reason:
        "CONSENT_REQUIRED: You must show the order preview to the user first and wait for their explicit approval in a subsequent message before calling place_order.",
    };
  }
  if (!isUserApprovalMessage(params.lastUserMessage)) {
    return {
      allowed: false,
      reason:
        "CONSENT_REQUIRED: The user has not explicitly approved placing this order yet. Ask for confirmation (e.g. 'yes') first.",
    };
  }
  return { allowed: true };
}
