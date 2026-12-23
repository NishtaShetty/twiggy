const EARTH_RADIUS_KM = 6371;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

/**
 * Single ETA formula used across search, menu, preview, and order placement.
 * Assumptions:
 * - Travel speed averages 24 km/h in urban Indian traffic (~2.5 min/km).
 * - Minimum travel & pickup handoff time is 5 minutes even for very close restaurants.
 */
export function computeEtaMinutes(params: {
  restaurantLat: number;
  restaurantLng: number;
  userLat: number;
  userLng: number;
  prepMinutes: number;
}): number {
  const distanceKm = haversineKm(
    params.restaurantLat,
    params.restaurantLng,
    params.userLat,
    params.userLng
  );
  const travelMinutes = Math.max(5, Math.ceil(distanceKm * 2.5));
  return params.prepMinutes + travelMinutes;
}

function parseMinutesOfDay(hhmm: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

export function getKolkataMinutesOfDay(now: Date): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);

  const hourPart = parts.find((p) => p.type === "hour")?.value ?? "00";
  const minutePart = parts.find((p) => p.type === "minute")?.value ?? "00";
  const hour = Number(hourPart) % 24;
  const minute = Number(minutePart);
  return hour * 60 + minute;
}

/**
 * Evaluates both `isOpen` flag and `openHours` ("HH:MM-HH:MM") in Asia/Kolkata.
 * Supports overnight windows such as "18:00-02:00".
 */
export function isRestaurantOpen(
  restaurant: { isOpen: boolean; openHours: string },
  now: Date = new Date()
): boolean {
  if (!restaurant.isOpen) return false;

  const [startStr, endStr] = restaurant.openHours.split("-");
  if (!startStr || !endStr) return false;

  const startMin = parseMinutesOfDay(startStr);
  const endMin = parseMinutesOfDay(endStr);
  if (startMin === null || endMin === null) return false;

  const currentMin = getKolkataMinutesOfDay(now);

  if (endMin > startMin) {
    return currentMin >= startMin && currentMin < endMin;
  }
  if (endMin < startMin) {
    // Overnight window, e.g. 18:00-02:00
    return currentMin >= startMin || currentMin < endMin;
  }
  // 24-hour window (start === end)
  return true;
}
