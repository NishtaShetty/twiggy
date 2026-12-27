import { describe, expect, it } from "vitest";
import { classifyWeather, getContextualSuggestions, getIstMealWindow } from "@/core/suggestions";

describe("Time-of-day and weather suggestions", () => {
  it("maps Asia/Kolkata hours to the right meal window", () => {
    // 08:30 IST = 03:00 UTC
    expect(getIstMealWindow(() => new Date("2026-12-27T03:00:00Z")).mealWindow).toBe("breakfast");
    // 13:30 IST = 08:00 UTC
    expect(getIstMealWindow(() => new Date("2026-12-27T08:00:00Z")).mealWindow).toBe("lunch");
    // 17:00 IST = 11:30 UTC
    expect(getIstMealWindow(() => new Date("2026-12-27T11:30:00Z")).mealWindow).toBe("evening");
    // 20:30 IST = 15:00 UTC
    expect(getIstMealWindow(() => new Date("2026-12-27T15:00:00Z")).mealWindow).toBe("dinner");
    // 01:00 IST = 19:30 UTC (previous day)
    expect(getIstMealWindow(() => new Date("2026-12-26T19:30:00Z")).mealWindow).toBe("late_night");
  });

  it("classifies rainy, hot, and cool weather conditions", () => {
    expect(classifyWeather(24, 61).condition).toBe("rainy");
    expect(classifyWeather(35, 0).condition).toBe("hot");
    expect(classifyWeather(15, 0).condition).toBe("cool");
  });

  it("builds weather + meal chips and falls back cleanly if weather API fails", async () => {
    const rainyFetch = (async () =>
      new Response(JSON.stringify({ current: { temperature_2m: 23.4, weather_code: 63 } }), {
        status: 200,
      })) as typeof fetch;

    const res = await getContextualSuggestions({
      city: "Bengaluru",
      clock: () => new Date("2026-12-27T11:30:00Z"), // 17:00 IST -> evening
      fetchFn: rainyFetch,
      useCache: false,
    });

    expect(res.mealWindow).toBe("evening");
    expect(res.weather?.condition).toBe("rainy");
    expect(res.chips[0]?.label).toBe("Rainy cravings");
    expect(res.summary).toContain("Evening snacks time");
    expect(res.summary).toContain("23°C Rainy");

    const failingFetch = (async () => {
      throw new Error("network down");
    }) as typeof fetch;

    const fallback = await getContextualSuggestions({
      city: "Mumbai",
      clock: () => new Date("2026-12-27T15:00:00Z"), // 20:30 IST -> dinner
      fetchFn: failingFetch,
      useCache: false,
    });

    expect(fallback.weather).toBeNull();
    expect(fallback.mealWindow).toBe("dinner");
    expect(fallback.chips[0]?.label).toBe("Dinner picks");
  });
});
