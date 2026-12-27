import { and, eq, gte, ilike, lte, type SQL } from "drizzle-orm";
import { getDb } from "@/db";
import { dishes, restaurants, type DietType, type VegType } from "@/db/schema";
import type { AuthenticatedUser } from "./auth";
import { resolveCity } from "./cities";
import { CommerceError } from "./errors";
import { computeEtaMinutes, isRestaurantOpen } from "./eta";
import { isDietCompatible, normalizeAllergen } from "./guardrails";

export interface SearchFilters {
  city?: string;
  cuisine?: string;
  query?: string;
  vegOnly?: boolean;
  jainOnly?: boolean;
  maxPriceRupees?: number;
  minRating?: number;
  maxEtaMinutes?: number;
  minSpiceLevel?: number;
  maxSpiceLevel?: number;
  openOnly?: boolean;
  safeOnly?: boolean;
}

export interface DishSummary {
  id: string;
  restaurantId: string;
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  pricePaise: number;
  priceRupees: number;
  prepMinutes: number;
  etaMinutes: number;
  rating: number;
}

export interface RestaurantSearchResult {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  openHours: string;
  isOpen: boolean;
  isOpenNow: boolean;
  priceBand: number;
  etaMinutes: number;
  matchingDishes: DishSummary[];
}

function getUserCoords(user: AuthenticatedUser, cityOverride?: string): { lat: number; lng: number } {
  if (!cityOverride && user.lat !== null && user.lng !== null) {
    return { lat: user.lat, lng: user.lng };
  }
  const cityInfo = resolveCity(cityOverride ?? user.city);
  return cityInfo ? { lat: cityInfo.lat, lng: cityInfo.lng } : { lat: 12.9716, lng: 77.5946 };
}

function isDishSafeForUser(
  dish: { vegType: VegType; jainFriendly: boolean; allergens: string[] },
  user: AuthenticatedUser,
  extraAllergens: string[] = []
): boolean {
  if (!isDietCompatible(user.diet, dish.vegType, dish.jainFriendly)) return false;
  const allUserAllergens = [...user.allergens, ...extraAllergens];
  const dishSet = new Set(dish.allergens.map((a) => normalizeAllergen(a) ?? a.toLowerCase()));
  for (const raw of allUserAllergens) {
    const canonical = normalizeAllergen(raw);
    if (!canonical) return false;
    if (dishSet.has(canonical)) return false;
  }
  return true;
}

export function matchesSearchQuery(query: string | undefined, target: string): boolean {
  const q = query?.trim().toLowerCase();
  if (!q) return true;
  if (target.toLowerCase().includes(q)) return true;
  const qCompact = q.replace(/[^a-z0-9]/g, "");
  return qCompact.length >= 3 && target.toLowerCase().replace(/[^a-z0-9]/g, "").includes(qCompact);
}

export async function searchRestaurants(
  user: AuthenticatedUser,
  filters: SearchFilters = {},
  clock: () => Date = () => new Date(),
  extraAllergens: string[] = []
): Promise<RestaurantSearchResult[]> {
  const db = getDb();
  const now = clock();
  const targetCity = filters.city ? (resolveCity(filters.city)?.name ?? filters.city) : user.city;
  const userCoords = getUserCoords(user, filters.city);

  const restConds: SQL[] = [ilike(restaurants.city, targetCity)];
  if (filters.cuisine) {
    restConds.push(ilike(restaurants.cuisine, `%${filters.cuisine.trim()}%`));
  }
  if (filters.minRating !== undefined) {
    restConds.push(gte(restaurants.rating, filters.minRating));
  }

  const restRows = await db
    .select({
      id: restaurants.id,
      name: restaurants.name,
      city: restaurants.city,
      cuisine: restaurants.cuisine,
      lat: restaurants.lat,
      lng: restaurants.lng,
      rating: restaurants.rating,
      openHours: restaurants.openHours,
      isOpen: restaurants.isOpen,
      priceBand: restaurants.priceBand,
    })
    .from(restaurants)
    .where(and(...restConds));

  if (restRows.length === 0) return [];

  const dishConds: SQL[] = [];
  if (filters.maxPriceRupees !== undefined) {
    dishConds.push(lte(dishes.pricePaise, Math.round(filters.maxPriceRupees * 100)));
  }
  if (filters.minSpiceLevel !== undefined) {
    dishConds.push(gte(dishes.spiceLevel, filters.minSpiceLevel));
  }
  if (filters.maxSpiceLevel !== undefined) {
    dishConds.push(lte(dishes.spiceLevel, filters.maxSpiceLevel));
  }
  if (filters.vegOnly) {
    dishConds.push(eq(dishes.vegType, "veg"));
  }
  if (filters.jainOnly) {
    dishConds.push(eq(dishes.jainFriendly, true));
  }

  const allDishes =
    dishConds.length > 0
      ? await db.select().from(dishes).where(and(...dishConds))
      : await db.select().from(dishes);

  const dishesByRest = new Map<string, typeof allDishes>();
  for (const d of allDishes) {
    const arr = dishesByRest.get(d.restaurantId) ?? [];
    arr.push(d);
    dishesByRest.set(d.restaurantId, arr);
  }

  const safeOnly = filters.safeOnly ?? true;
  const results: RestaurantSearchResult[] = [];

  for (const r of restRows) {
    const openNow = isRestaurantOpen(r, now);
    if (filters.openOnly && !openNow) continue;

    const restMatchesQuery =
      matchesSearchQuery(filters.query, r.name) ||
      matchesSearchQuery(filters.query, r.cuisine);

    const restDishes = dishesByRest.get(r.id) ?? [];
    const matchingDishes: DishSummary[] = [];

    for (const d of restDishes) {
      if (safeOnly && !isDishSafeForUser(d, user, extraAllergens)) continue;
      const dishMatchesQuery = restMatchesQuery || matchesSearchQuery(filters.query, d.name);
      if (!dishMatchesQuery) continue;

      const etaMinutes = computeEtaMinutes({
        restaurantLat: r.lat,
        restaurantLng: r.lng,
        userLat: userCoords.lat,
        userLng: userCoords.lng,
        prepMinutes: d.prepMinutes,
      });

      if (filters.maxEtaMinutes !== undefined && etaMinutes > filters.maxEtaMinutes) continue;

      matchingDishes.push({
        id: d.id,
        restaurantId: d.restaurantId,
        name: d.name,
        vegType: d.vegType,
        jainFriendly: d.jainFriendly,
        spiceLevel: d.spiceLevel,
        allergens: d.allergens,
        pricePaise: d.pricePaise,
        priceRupees: d.pricePaise / 100,
        prepMinutes: d.prepMinutes,
        etaMinutes,
        rating: d.rating,
      });
    }

    if (matchingDishes.length === 0) continue;

    matchingDishes.sort((a, b) => b.rating - a.rating || a.pricePaise - b.pricePaise);
    const fastestEta = Math.min(...matchingDishes.map((d) => d.etaMinutes));

    results.push({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      rating: r.rating,
      openHours: r.openHours,
      isOpen: r.isOpen,
      isOpenNow: openNow,
      priceBand: r.priceBand,
      etaMinutes: fastestEta,
      matchingDishes: matchingDishes.slice(0, 4),
    });
  }

  results.sort((a, b) => Number(b.isOpenNow) - Number(a.isOpenNow) || b.rating - a.rating);
  return results.slice(0, 8);
}

export async function getMenu(
  user: AuthenticatedUser,
  restaurantId: string,
  options: { safeOnly?: boolean; extraAllergens?: string[]; dietOverride?: DietType } = {},
  clock: () => Date = () => new Date()
) {
  const db = getDb();
  const [rest] = await db
    .select({
      id: restaurants.id,
      name: restaurants.name,
      city: restaurants.city,
      cuisine: restaurants.cuisine,
      lat: restaurants.lat,
      lng: restaurants.lng,
      rating: restaurants.rating,
      openHours: restaurants.openHours,
      isOpen: restaurants.isOpen,
      priceBand: restaurants.priceBand,
    })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);

  if (!rest) {
    throw new CommerceError("NOT_FOUND", `Restaurant ${restaurantId} not found.`, 404);
  }

  const dishRows = await db
    .select()
    .from(dishes)
    .where(eq(dishes.restaurantId, restaurantId));

  const userCoords = getUserCoords(user);
  const effectiveUser = options.dietOverride ? { ...user, diet: options.dietOverride } : user;
  const safeOnly = options.safeOnly ?? false;

  const menuDishes: DishSummary[] = [];
  for (const d of dishRows) {
    if (safeOnly && !isDishSafeForUser(d, effectiveUser, options.extraAllergens)) continue;
    const etaMinutes = computeEtaMinutes({
      restaurantLat: rest.lat,
      restaurantLng: rest.lng,
      userLat: userCoords.lat,
      userLng: userCoords.lng,
      prepMinutes: d.prepMinutes,
    });
    menuDishes.push({
      id: d.id,
      restaurantId: d.restaurantId,
      name: d.name,
      vegType: d.vegType,
      jainFriendly: d.jainFriendly,
      spiceLevel: d.spiceLevel,
      allergens: d.allergens,
      pricePaise: d.pricePaise,
      priceRupees: d.pricePaise / 100,
      prepMinutes: d.prepMinutes,
      etaMinutes,
      rating: d.rating,
    });
  }

  return {
    restaurant: {
      id: rest.id,
      name: rest.name,
      city: rest.city,
      cuisine: rest.cuisine,
      lat: rest.lat,
      lng: rest.lng,
      rating: rest.rating,
      openHours: rest.openHours,
      isOpen: rest.isOpen,
      isOpenNow: isRestaurantOpen(rest, clock()),
      priceBand: rest.priceBand,
    },
    dishes: menuDishes,
  };
}
