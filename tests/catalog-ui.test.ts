import { describe, expect, it } from "vitest";
import { shouldStripCardTextForTools, stripRedundantCardText } from "@/components/ChatCards";
import { matchesSearchQuery } from "@/core/catalog";

describe("Space-insensitive restaurant & dish search", () => {
  it("matches queries missing spaces against dish names", () => {
    expect(matchesSearchQuery("meduvada", "Medu Vada")).toBe(true);
    expect(matchesSearchQuery("pavbhaji", "Pav Bhaji (Special)")).toBe(true);
    expect(matchesSearchQuery("dosa", "Mysore Masala Dosa")).toBe(true);
    expect(matchesSearchQuery("biryani", "Masala Dosa")).toBe(false);
  });
});

describe("Duplicate AI text stripping for rich cards", () => {
  it("removes bulleted lists and duplicate order fields while keeping questions", () => {
    const raw = [
      "Here are the matching vegetarian options:",
      "- **Medu Vada** — ₹286",
      "- **Masala Dosa** — ₹272",
      "Order ID: 1234-5678",
      "Total: ₹272",
      "Would you like to add any of these to your cart?",
    ].join("\n");

    const cleaned = stripRedundantCardText(raw);
    expect(cleaned).toBe(
      "Here are the matching vegetarian options.\nWould you like to add any of these to your cart?"
    );
  });

  it("keeps bulleted text when cart actions accompany catalog lookups", () => {
    expect(shouldStripCardTextForTools(["search_restaurants", "get_menu"])).toBe(true);
    expect(
      shouldStripCardTextForTools(["search_restaurants", "get_menu", "add_to_cart", "view_cart"])
    ).toBe(false);
    expect(
      shouldStripCardTextForTools(["search_restaurants", "add_to_cart", "preview_order"])
    ).toBe(true);
  });
});
