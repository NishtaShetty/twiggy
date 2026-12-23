import { describe, expect, it } from "vitest";
import {
  checkGenieConsentGate,
  extractSessionConstraints,
  isUserApprovalMessage,
} from "@/agent/consent";
import { createGenieMcpToolset } from "@/agent/genie";
import type { AuthenticatedUser } from "@/core/auth";

const sampleUser: AuthenticatedUser = {
  id: "genie-user-1",
  email: "genie@example.com",
  name: "Genie Tester",
  city: "Bengaluru",
  address: "MG Road, Bengaluru",
  lat: 12.9716,
  lng: 77.5946,
  diet: "veg",
  allergens: [],
  defaultBudgetPaise: 50000,
  isEval: false,
};

describe("Genie consent gate", () => {
  it("recognizes explicit approvals and rejects questions or refusals", () => {
    expect(isUserApprovalMessage("yes")).toBe(true);
    expect(isUserApprovalMessage("Yes, please place the order")).toBe(true);
    expect(isUserApprovalMessage("confirm")).toBe(true);
    expect(isUserApprovalMessage("go ahead")).toBe(true);

    expect(isUserApprovalMessage("no, wait")).toBe(false);
    expect(isUserApprovalMessage("make it two instead")).toBe(false);
    expect(isUserApprovalMessage("what is the total?")).toBe(false);
    expect(isUserApprovalMessage("cancel")).toBe(false);
  });

  it("blocks place_order unless preview was shown earlier AND user approved in a later message", () => {
    // Same-turn attempt (confirmationId not in priorPreviewIds)
    const sameTurn = checkGenieConsentGate({
      confirmationId: "cfm_123",
      lastUserMessage: "yes",
      priorPreviewIds: [],
    });
    expect(sameTurn.allowed).toBe(false);
    expect(sameTurn.reason).toContain("CONSENT_REQUIRED");

    // Prior preview exists, but user did not approve
    const notApproved = checkGenieConsentGate({
      confirmationId: "cfm_123",
      lastUserMessage: "swap the paneer for something less spicy",
      priorPreviewIds: ["cfm_123"],
    });
    expect(notApproved.allowed).toBe(false);

    // Prior preview exists AND user said yes
    const approved = checkGenieConsentGate({
      confirmationId: "cfm_123",
      lastUserMessage: "yes",
      priorPreviewIds: ["cfm_123"],
    });
    expect(approved.allowed).toBe(true);
  });

  it("enforces consent gate inside createGenieMcpToolset.place_order", async () => {
    const { tools, close } = await createGenieMcpToolset({
      user: sampleUser,
      lastUserMessage: "order me a dosa",
      priorPreviewIds: [],
    });

    try {
      const placeTool = tools.place_order;
      expect(placeTool).toBeDefined();
      const res = (await placeTool!.execute!(
        { confirmation_id: "cfm_fake" } as never,
        { toolCallId: "tc-1", messages: [], context: {} }
      )) as { ok: boolean; error: { code: string } };
      expect(res.ok).toBe(false);
      expect(res.error.code).toBe("CONSENT_REQUIRED");
    } finally {
      await close();
    }
  });
});

describe("Genie mid-chat session constraint extraction", () => {
  it("extracts allergies and diet limits stated in chat", () => {
    expect(extractSessionConstraints("I am allergic to dairy")).toEqual({
      detectedAllergens: ["dairy"],
      detectedDiet: undefined,
    });

    expect(extractSessionConstraints("no peanuts and I'm jain")).toEqual({
      detectedAllergens: ["peanuts"],
      detectedDiet: "jain",
    });

    expect(extractSessionConstraints("I am allergic to sesame")).toEqual({
      detectedAllergens: ["sesame"],
      detectedDiet: undefined,
    });
  });
});
