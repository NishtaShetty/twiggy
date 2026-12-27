export type MealWindow = "breakfast" | "lunch" | "evening" | "dinner" | "late_night";

export interface WeatherSnapshot {
  tempC: number;
  weatherCode: number;
  condition: "rainy" | "hot" | "cool" | "clear" | "cloudy";
  label: string;
}

export interface SuggestionChip {
  label: string;
  prompt: string;
}

export interface ContextualSuggestions {
  city: string;
  mealWindow: MealWindow;
  mealLabel: string;
  formattedTimeIst: string;
  weather: WeatherSnapshot | null;
  summary: string;
  chips: SuggestionChip[];
}

const CITY_COORDINATES: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Pune: { lat: 18.5204, lng: 73.8567 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
};

const WEATHER_CACHE_TTL_MS = 15 * 60 * 1000;
const weatherCache = new Map<string, { expiresAt: number; data: WeatherSnapshot }>();

export function getIstMealWindow(clock: () => Date = () => new Date()): {
  hour: number;
  formattedTimeIst: string;
  mealWindow: MealWindow;
  mealLabel: string;
} {
  const now = clock();
  const parts = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(now);

  const hour24Str = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    hour12: false,
  }).format(now);

  const hour = Number(hour24Str) % 24;
  const formattedTimeIst = `${parts.map((p) => p.value).join("")} IST`;

  if (hour >= 6 && hour < 11) {
    return { hour, formattedTimeIst, mealWindow: "breakfast", mealLabel: "Breakfast" };
  }
  if (hour >= 11 && hour < 16) {
    return { hour, formattedTimeIst, mealWindow: "lunch", mealLabel: "Lunch" };
  }
  if (hour >= 16 && hour < 19) {
    return { hour, formattedTimeIst, mealWindow: "evening", mealLabel: "Evening snacks" };
  }
  if (hour >= 19 && hour < 23) {
    return { hour, formattedTimeIst, mealWindow: "dinner", mealLabel: "Dinner" };
  }
  return { hour, formattedTimeIst, mealWindow: "late_night", mealLabel: "Late-night" };
}

export function classifyWeather(tempC: number, weatherCode: number): WeatherSnapshot {
  const isRainCode =
    (weatherCode >= 51 && weatherCode <= 67) ||
    (weatherCode >= 80 && weatherCode <= 82) ||
    (weatherCode >= 95 && weatherCode <= 99);

  if (isRainCode) {
    return { tempC, weatherCode, condition: "rainy", label: `${Math.round(tempC)}°C Rainy` };
  }
  if (tempC >= 32) {
    return { tempC, weatherCode, condition: "hot", label: `${Math.round(tempC)}°C Warm` };
  }
  if (tempC <= 18) {
    return { tempC, weatherCode, condition: "cool", label: `${Math.round(tempC)}°C Cool` };
  }
  if (weatherCode >= 1 && weatherCode <= 3) {
    return { tempC, weatherCode, condition: "cloudy", label: `${Math.round(tempC)}°C Cloudy` };
  }
  return { tempC, weatherCode, condition: "clear", label: `${Math.round(tempC)}°C Clear` };
}

export async function fetchCityWeather(
  city: string,
  fetchFn: typeof fetch = fetch,
  useCache = true
): Promise<WeatherSnapshot | null> {
  const coords = CITY_COORDINATES[city];
  if (!coords) return null;

  if (useCache) {
    const cached = weatherCache.get(city);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }
  }

  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${coords.lat}&longitude=${coords.lng}&current=temperature_2m,weather_code`;
    const res = await fetchFn(url, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      current?: { temperature_2m?: number; weather_code?: number };
    };
    const tempC = json.current?.temperature_2m;
    const code = json.current?.weather_code;
    if (typeof tempC !== "number" || typeof code !== "number") return null;

    const snapshot = classifyWeather(tempC, code);
    if (useCache) {
      weatherCache.set(city, { expiresAt: Date.now() + WEATHER_CACHE_TTL_MS, data: snapshot });
    }
    return snapshot;
  } catch {
    return null;
  }
}

function buildSuggestionChips(
  mealWindow: MealWindow,
  weather: WeatherSnapshot | null
): SuggestionChip[] {
  const chips: SuggestionChip[] = [];

  if (weather?.condition === "rainy") {
    chips.push({
      label: "Rainy cravings",
      prompt: "Suggest hot snacks or soup for this rainy weather under ₹300",
    });
  } else if (weather?.condition === "hot") {
    chips.push({
      label: "Beat the heat",
      prompt: "Suggest something light or a cool beverage for this warm weather under ₹300",
    });
  } else if (weather?.condition === "cool") {
    chips.push({
      label: "Cozy & warm",
      prompt: "Suggest a warm comfort meal for this cool weather under ₹350",
    });
  }

  if (mealWindow === "breakfast") {
    chips.push({ label: "Breakfast ideas", prompt: "Suggest a quick breakfast under ₹250" });
  } else if (mealWindow === "lunch") {
    chips.push({ label: "Quick lunch", prompt: "Suggest a filling lunch under ₹350" });
  } else if (mealWindow === "evening") {
    chips.push({ label: "Evening chai & snacks", prompt: "Suggest evening snacks under ₹250" });
  } else if (mealWindow === "dinner") {
    chips.push({ label: "Dinner picks", prompt: "Suggest a popular dinner under ₹400" });
  } else {
    chips.push({ label: "Late-night bite", prompt: "Suggest a fast late-night meal under ₹350" });
  }

  return chips.slice(0, 2);
}

export async function getContextualSuggestions(params: {
  city: string;
  clock?: () => Date;
  fetchFn?: typeof fetch;
  useCache?: boolean;
}): Promise<ContextualSuggestions> {
  const timeInfo = getIstMealWindow(params.clock);
  const weather = await fetchCityWeather(
    params.city,
    params.fetchFn ?? fetch,
    params.useCache ?? true
  );
  const weatherText = weather ? `, ${weather.label}` : "";
  const summary = `${timeInfo.mealLabel} time (${timeInfo.formattedTimeIst}${weatherText} in ${params.city})`;

  return {
    city: params.city,
    mealWindow: timeInfo.mealWindow,
    mealLabel: timeInfo.mealLabel,
    formattedTimeIst: timeInfo.formattedTimeIst,
    weather,
    summary,
    chips: buildSuggestionChips(timeInfo.mealWindow, weather),
  };
}
