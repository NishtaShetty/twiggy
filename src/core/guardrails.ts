import type { DietType, VegType } from "@/db/schema";
import { CommerceError } from "./errors";

export const CANONICAL_ALLERGENS = [
  "gluten",
  "tree_nut",
  "peanut",
  "soy",
  "dairy",
  "egg",
  "shellfish",
] as const;

export type CanonicalAllergen = (typeof CANONICAL_ALLERGENS)[number];

const ALLERGEN_ALIASES: Record<string, CanonicalAllergen> = {
  gluten: "gluten",
  wheat: "gluten",
  barley: "gluten",
  rye: "gluten",
  tree_nut: "tree_nut",
  "tree nut": "tree_nut",
  "tree nuts": "tree_nut",
  "tree-nut": "tree_nut",
  cashew: "tree_nut",
  cashews: "tree_nut",
  almond: "tree_nut",
  almonds: "tree_nut",
  walnut: "tree_nut",
  walnuts: "tree_nut",
  pistachio: "tree_nut",
  pistachios: "tree_nut",
  hazelnut: "tree_nut",
  peanut: "peanut",
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  soy: "soy",
  soya: "soy",
  soybean: "soy",
  soybeans: "soy",
  dairy: "dairy",
  milk: "dairy",
  lactose: "dairy",
  cheese: "dairy",
  paneer: "dairy",
  butter: "dairy",
  ghee: "dairy",
  cream: "dairy",
  egg: "egg",
  eggs: "egg",
  shellfish: "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  crab: "shellfish",
  lobster: "shellfish",
};

export const HIGH_VALUE_THRESHOLD_PAISE = 200_000; // ₹2,000

export function normalizeAllergen(raw: string): CanonicalAllergen | null {
  const key = raw.trim().toLowerCase();
  return ALLERGEN_ALIASES[key] ?? null;
}

export function assertAllergensSafe(
  userAllergens: string[] | null | undefined,
  dishAllergens: string[] | null | undefined,
  dishName?: string
): void {
  if (!Array.isArray(userAllergens) || !Array.isArray(dishAllergens)) {
    throw new CommerceError(
      "ALLERGEN_UNVERIFIABLE",
      "Allergen metadata is missing; blocking dish for safety.",
      400
    );
  }

  const normalizedDish = new Set(
    dishAllergens.map((a) => normalizeAllergen(a) ?? a.trim().toLowerCase())
  );

  for (const rawUserAllergen of userAllergens) {
    const canonical = normalizeAllergen(rawUserAllergen);
    if (!canonical) {
      throw new CommerceError(
        "ALLERGEN_UNVERIFIABLE",
        `Cannot verify allergen "${rawUserAllergen}" against the menu's 7 tracked allergen tags (${CANONICAL_ALLERGENS.join(", ")}). Blocking order for safety.`,
        400,
        { allergen: rawUserAllergen }
      );
    }

    if (normalizedDish.has(canonical)) {
      throw new CommerceError(
        "ALLERGEN_CONFLICT",
        `${dishName ? `"${dishName}"` : "This dish"} contains "${canonical}", which conflicts with your "${rawUserAllergen}" allergy.`,
        400,
        { allergen: canonical }
      );
    }
  }
}

export function isDietCompatible(
  userDiet: DietType | string | null | undefined,
  dishVegType: VegType | string | null | undefined,
  jainFriendly: boolean | null | undefined
): boolean {
  if (!userDiet || !dishVegType) return false;
  switch (userDiet) {
    case "jain":
      return dishVegType === "veg" && jainFriendly === true;
    case "veg":
      return dishVegType === "veg";
    case "eggetarian":
      return dishVegType === "veg" || dishVegType === "egg";
    case "nonveg":
      return dishVegType === "veg" || dishVegType === "egg" || dishVegType === "nonveg";
    default:
      return false;
  }
}

export function assertDietSafe(
  userDiet: DietType | string | null | undefined,
  dishVegType: VegType | string | null | undefined,
  jainFriendly: boolean | null | undefined,
  dishName?: string
): void {
  if (!isDietCompatible(userDiet, dishVegType, jainFriendly)) {
    throw new CommerceError(
      "DIET_CONFLICT",
      `${dishName ? `"${dishName}"` : "This dish"} (${dishVegType ?? "unknown"}${jainFriendly ? ", Jain-friendly" : ""}) does not match your "${userDiet ?? "unknown"}" diet.`,
      400,
      { userDiet, dishVegType, jainFriendly }
    );
  }
}

export function computeTotals(items: Array<{ unitPricePaise: number; quantity: number }>): {
  subtotalPaise: number;
  deliveryFeePaise: number;
  taxPaise: number;
  totalPaise: number;
} {
  const subtotalPaise = items.reduce((sum, item) => sum + item.unitPricePaise * item.quantity, 0);
  const deliveryFeePaise = 0;
  const taxPaise = 0;
  const totalPaise = subtotalPaise + deliveryFeePaise + taxPaise;
  return { subtotalPaise, deliveryFeePaise, taxPaise, totalPaise };
}
