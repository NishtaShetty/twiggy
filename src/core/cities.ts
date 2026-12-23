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
