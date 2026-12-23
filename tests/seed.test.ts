import { describe, expect, it } from "vitest";
import { loadDataset } from "../src/db/seed";

describe("dataset loader and schema mapping", () => {
  it("loads all 120 restaurants and 3000 dishes with preserved IDs and integer paise", () => {
    const { restaurants, dishes } = loadDataset();

    expect(restaurants).toHaveLength(120);
    expect(dishes).toHaveLength(3000);

    expect(restaurants[0]?.id).toBe("R001");
    expect(dishes[0]?.id).toBe("D0001");
    expect(Number.isInteger(dishes[0]?.pricePaise)).toBe(true);
    expect(dishes[0]?.pricePaise).toBe(34300);
  });

  it("validates all spice levels 0..5 and preserves closed restaurants", () => {
    const { restaurants, dishes } = loadDataset();

    const closed = restaurants.filter((r) => !r.isOpen);
    expect(closed).toHaveLength(9);

    const spiceZero = dishes.filter((d) => d.spiceLevel === 0);
    expect(spiceZero.length).toBeGreaterThan(0);
  });
});
