import { NextRequest, NextResponse } from "next/server";
import { getMenu } from "@/core/catalog";
import { requireRequestUser } from "@/core/http-auth";
import { handleApiError } from "@/core/http-commerce";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireRequestUser(req);
    const { id } = await context.params;
    const safeOnly = req.nextUrl.searchParams.get("safeOnly") === "true";
    const menu = await getMenu(user, id, { safeOnly });
    return NextResponse.json(menu, { status: 200 });
  } catch (err) {
    return handleApiError(err);
  }
}
