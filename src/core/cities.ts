import { haversineKm } from "./eta";

export interface CityCoords {
  name: string;
  lat: number;
  lng: number;
  defaultAddress: string;
}

export const CITIES: Record<string, CityCoords> = {
  bengaluru: {
    name: "Bengaluru",
    lat: 12.9716,
    lng: 77.5946,
    defaultAddress: "MG Road, Bengaluru",
  },
  mumbai: {
    name: "Mumbai",
    lat: 19.076,
    lng: 72.8777,
    defaultAddress: "Bandra West, Mumbai",
  },
  delhi: {
    name: "Delhi",
    lat: 28.6139,
    lng: 77.209,
    defaultAddress: "Connaught Place, Delhi",
  },
  hyderabad: {
    name: "Hyderabad",
    lat: 17.385,
    lng: 78.4867,
    defaultAddress: "Banjara Hills, Hyderabad",
  },
  pune: {
    name: "Pune",
    lat: 18.5204,
    lng: 73.8567,
    defaultAddress: "Koregaon Park, Pune",
  },
  chennai: {
    name: "Chennai",
    lat: 13.0827,
    lng: 80.2707,
    defaultAddress: "T. Nagar, Chennai",
  },
};

export function resolveCity(city: string): CityCoords | null {
  const key = city.trim().toLowerCase();
  if (key === "bangalore") return CITIES.bengaluru ?? null;
  return CITIES[key] ?? null;
}

const CITY_ALIASES: Array<{ canonical: string; pattern: RegExp }> = [
  { canonical: "Bengaluru", pattern: /\b(bengaluru|bangalore)\b/i },
  { canonical: "Mumbai", pattern: /\bmumbai\b/i },
  { canonical: "Delhi", pattern: /\b(delhi|new delhi)\b/i },
  { canonical: "Hyderabad", pattern: /\bhyderabad\b/i },
  { canonical: "Pune", pattern: /\bpune\b/i },
  { canonical: "Chennai", pattern: /\bchennai\b/i },
];

export function validateAddressForCity(
  address: string,
  selectedCityName: string
): { valid: boolean; reason?: string } {
  const trimmed = address.trim();
  if (trimmed.length < 5 || !/[a-zA-Z]{2,}/.test(trimmed)) {
    return {
      valid: false,
      reason: "Please enter a valid delivery address (at least 5 characters).",
    };
  }

  for (const entry of CITY_ALIASES) {
    if (entry.pattern.test(trimmed) && entry.canonical !== selectedCityName) {
      return {
        valid: false,
        reason: `Delivery address mentions "${entry.canonical}", which does not match your selected city "${selectedCityName}".`,
      };
    }
  }

  return { valid: true };
}

const MAX_CITY_RADIUS_KM = 50;

export async function geocodeAndValidateAddress(
  address: string,
  selectedCityName: string
): Promise<{ valid: boolean; lat?: number; lng?: number; reason?: string }> {
  const basic = validateAddressForCity(address, selectedCityName);
  if (!basic.valid) return basic;

  const cityInfo = resolveCity(selectedCityName);
  if (!cityInfo) {
    return { valid: false, reason: `Unsupported city: ${selectedCityName}` };
  }

  try {
    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(
      address.trim()
    )}&countrycodes=in&format=json&addressdetails=1&limit=1`;
    const res = await fetch(url, {
      headers: { "User-Agent": "TwiggyGenie/1.0" },
      signal: AbortSignal.timeout(3500),
    });

    if (!res.ok) {
      return { valid: true, lat: cityInfo.lat, lng: cityInfo.lng };
    }

    const results = (await res.json()) as Array<{
      lat: string;
      lon: string;
      display_name?: string;
      address?: { city?: string; town?: string; state_district?: string };
    }>;

    const match = results[0];
    if (!match) {
      return {
        valid: false,
        reason: `Could not locate "${address.trim()}" in ${cityInfo.name}. Please include a recognizable street, area, or landmark.`,
      };
    }

    const lat = Number(match.lat);
    const lng = Number(match.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return { valid: true, lat: cityInfo.lat, lng: cityInfo.lng };
    }

    const distKm = haversineKm(lat, lng, cityInfo.lat, cityInfo.lng);
    if (distKm > MAX_CITY_RADIUS_KM) {
      const foundPlace =
        match.address?.city ?? match.address?.town ?? match.address?.state_district ?? "another city";
      return {
        valid: false,
        reason: `"${address.trim()}" resolved to ${foundPlace} (~${Math.round(distKm)} km from ${cityInfo.name}), which does not match your selected city.`,
      };
    }

    return { valid: true, lat, lng };
  } catch {
    // Network unavailable / timeout (e.g. offline tests): fall back to basic validation
    return { valid: true, lat: cityInfo.lat, lng: cityInfo.lng };
  }
}
