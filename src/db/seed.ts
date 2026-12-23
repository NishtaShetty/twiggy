import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { getDb } from "./index";
import { restaurants, dishes } from "./schema";

export const RawRestaurantSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string().min(1),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

export const RawDishSchema = z.object({
  id: z.string().min(1),
  restaurant_id: z.string().min(1),
  name: z.string().min(1),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string()),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number(),
});

export type RawRestaurant = z.infer<typeof RawRestaurantSchema>;
export type RawDish = z.infer<typeof RawDishSchema>;

export function loadDataset(dataDir = path.join(process.cwd(), "data", "twiggy_genie_v1")) {
  const restaurantsRaw = JSON.parse(
    fs.readFileSync(path.join(dataDir, "restaurants.json"), "utf8")
  );
  const dishesRaw = JSON.parse(
    fs.readFileSync(path.join(dataDir, "dishes.json"), "utf8")
  );

  const parsedRestaurants = z.array(RawRestaurantSchema).parse(restaurantsRaw);
  const parsedDishes = z.array(RawDishSchema).parse(dishesRaw);

  return {
    restaurants: parsedRestaurants.map((r) => ({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      description: r.description,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      openHours: r.open_hours,
      isOpen: r.is_open,
      priceBand: r.price_band,
    })),
    dishes: parsedDishes.map((d) => ({
      id: d.id,
      restaurantId: d.restaurant_id,
      name: d.name,
      vegType: d.veg_type,
      jainFriendly: d.jain_friendly,
      spiceLevel: d.spice_level,
      allergens: d.allergens,
      pricePaise: d.price * 100,
      prepMinutes: d.prep_minutes,
      rating: d.rating,
    })),
  };
}

export async function seedDatabase() {
  const db = getDb();
  const data = loadDataset();

  const CHUNK_SIZE = 200;

  for (let i = 0; i < data.restaurants.length; i += CHUNK_SIZE) {
    const chunk = data.restaurants.slice(i, i + CHUNK_SIZE);
    await db
      .insert(restaurants)
      .values(chunk)
      .onConflictDoUpdate({
        target: restaurants.id,
        set: {
          name: sql`excluded.name`,
          city: sql`excluded.city`,
          cuisine: sql`excluded.cuisine`,
          description: sql`excluded.description`,
          lat: sql`excluded.lat`,
          lng: sql`excluded.lng`,
          rating: sql`excluded.rating`,
          openHours: sql`excluded.open_hours`,
          isOpen: sql`excluded.is_open`,
          priceBand: sql`excluded.price_band`,
        },
      });
  }

  for (let i = 0; i < data.dishes.length; i += CHUNK_SIZE) {
    const chunk = data.dishes.slice(i, i + CHUNK_SIZE);
    await db
      .insert(dishes)
      .values(chunk)
      .onConflictDoUpdate({
        target: dishes.id,
        set: {
          restaurantId: sql`excluded.restaurant_id`,
          name: sql`excluded.name`,
          vegType: sql`excluded.veg_type`,
          jainFriendly: sql`excluded.jain_friendly`,
          spiceLevel: sql`excluded.spice_level`,
          allergens: sql`excluded.allergens`,
          pricePaise: sql`excluded.price_paise`,
          prepMinutes: sql`excluded.prep_minutes`,
          rating: sql`excluded.rating`,
        },
      });
  }

  const [rCount] = await db.select({ count: sql<number>`count(*)::int` }).from(restaurants);
  const [dCount] = await db.select({ count: sql<number>`count(*)::int` }).from(dishes);

  return {
    restaurants: rCount?.count ?? 0,
    dishes: dCount?.count ?? 0,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMain) {
  seedDatabase()
    .then((counts) => {
      console.log("Seed complete:", counts);
      process.exit(0);
    })
    .catch((err) => {
      console.error("Seed failed:", err);
      process.exit(1);
    });
}
