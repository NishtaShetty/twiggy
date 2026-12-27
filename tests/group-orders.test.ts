import { describe, expect, it } from "vitest";
import { hashParticipantToken } from "@/core/group-orders";
import { groupOrderRateLimiter } from "@/core/rate-limit";

describe("Group orders security helpers", () => {
  it("hashes participant tokens deterministically without storing raw values", () => {
    const raw = "friend-secret-token-123";
    const h1 = hashParticipantToken(raw);
    const h2 = hashParticipantToken(raw);
    const h3 = hashParticipantToken("other-token-456");

    expect(h1).not.toBe(raw);
    expect(h1).toHaveLength(64);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });

  it("rate-limits group order item mutations per IP", () => {
    groupOrderRateLimiter.reset();
    for (let i = 0; i < 60; i++) {
      expect(groupOrderRateLimiter.check("ip-test").allowed).toBe(true);
    }
    const blocked = groupOrderRateLimiter.check("ip-test");
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    groupOrderRateLimiter.reset();
  });
});
