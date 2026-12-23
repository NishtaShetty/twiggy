import { NextRequest, NextResponse } from "next/server";
import { searchRestaurants } from "@/core/catalog";
import { requireRequestUser } from "@/core/http-auth";
import { handleApiError } from "@/core/http-commerce";

export async function GET(req: NextRequest) {
  try {
    const user = await requireRequestUser(req);
    const sp = req.nextUrl.searchParams;
    const num = (k: string) => {
      const v = sp.get(k);
      if (v === null || v === "") return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    };
    const bool = (k: string) => {
      const v = sp.get(k);
      if (v === "true") return true;
      if (v === "false") return false;
      return undefined;
    };

    const results = await searchRestaurants(user, {
      city: sp.get("city") ?? undefined,
      cuisine: sp.get("cuisine") ?? undefined,
      query: sp.get("q") ?? sp.get("query") ?? undefined,
      vegOnly: bool("vegOnly"),
      jainOnly: bool("jainOnly"),
      maxPriceRupees: num("maxPrice"),
      minRating: num("minRating"),
      maxEtaMinutes: num("maxEta"),
      minSpiceLevel: num("minSpice"),
      maxSpiceLevel: num("maxSpice"),
      openOnly: bool("openOnly"),
      safeOnly: bool("safeOnly"),
    });

    return NextResponse.json({ restaurants: results }, { status: 200 });
  } catch (err) {
    return handleApiError(err);
  }
}
