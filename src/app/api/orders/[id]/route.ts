import { NextRequest, NextResponse } from "next/server";
import { requireRequestUser } from "@/core/http-auth";
import { handleApiError } from "@/core/http-commerce";
import { cancelOrder, trackOrder } from "@/core/orders";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireRequestUser(req);
    const { id } = await context.params;
    const order = await trackOrder(user, id);
    return NextResponse.json({ order }, { status: 200 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireRequestUser(req);
    const { id } = await context.params;
    const order = await cancelOrder(user, id);
    return NextResponse.json({ order }, { status: 200 });
  } catch (err) {
    return handleApiError(err);
  }
}
