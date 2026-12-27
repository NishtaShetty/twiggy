import { describe, expect, it } from "vitest";
import { extractSessionConstraints, isUserApprovalMessage } from "@/agent/consent";
import { isHinglishText, sanitizeTextForSpeech } from "@/core/voice";

describe("Hinglish consent and session guardrails", () => {
  it("recognizes Hinglish approvals and blocks Hinglish rejections", () => {
    expect(isUserApprovalMessage("haan")).toBe(true);
    expect(isUserApprovalMessage("kar do")).toBe(true);
    expect(isUserApprovalMessage("theek hai")).toBe(true);

    expect(isUserApprovalMessage("nahi, cancel kar do")).toBe(false);
    expect(isUserApprovalMessage("ruko bhai")).toBe(false);
    expect(isUserApprovalMessage("mat karo")).toBe(false);
  });

  it("extracts Hinglish allergies and diet limits", () => {
    expect(extractSessionConstraints("mujhe peanut se allergy hai")).toEqual({
      detectedAllergens: ["peanut"],
      detectedDiet: undefined,
    });

    expect(extractSessionConstraints("bina dairy aur main jain hoon")).toEqual({
      detectedAllergens: ["dairy"],
      detectedDiet: "jain",
    });
  });
});

describe("TTS text sanitization", () => {
  it("strips markdown and formats rupee amounts cleanly for speech", () => {
    const raw = [
      "### Order Preview",
      "- **Mysore Masala Dosa** — ₹272",
      "- `total`: ₹272",
      "See [menu](https://example.com) for more.",
    ].join("\n");

    const spoken = sanitizeTextForSpeech(raw);
    expect(spoken).not.toContain("**");
    expect(spoken).not.toContain("###");
    expect(spoken).not.toContain("https://");
    expect(spoken).toContain("272 rupees");
  });

  it("detects Hinglish text vs plain English text for TTS language selection", () => {
    expect(isHinglishText("Haan, order kar do")).toBe(true);
    expect(isHinglishText("Aapka Mysore Masala Dosa cart mein add ho gaya hai")).toBe(true);
    expect(isHinglishText("Added Mysore Masala Dosa to your cart for 272 rupees.")).toBe(false);
  });
});
