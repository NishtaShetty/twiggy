import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { getGroupOrderView } from "@/core/group-orders";
import { handleApiError } from "@/core/http-commerce";
import { getDb } from "@/db";
import { dishes } from "@/db/schema";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const { code } = await context.params;
    const participantToken = req.headers.get("x-participant-token") ?? undefined;
    const groupOrder = await getGroupOrderView(code, participantToken);

    const db = getDb();
    const menuDishes = await db
      .select({
        id: dishes.id,
        name: dishes.name,
        vegType: dishes.vegType,
        jainFriendly: dishes.jainFriendly,
        spiceLevel: dishes.spiceLevel,
        allergens: dishes.allergens,
        pricePaise: dishes.pricePaise,
        rating: dishes.rating,
      })
      .from(dishes)
      .where(eq(dishes.restaurantId, groupOrder.restaurant.id));

    return NextResponse.json({
      groupOrder,
      dishes: menuDishes.map((d) => ({
        ...d,
        priceRupees: d.pricePaise / 100,
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
