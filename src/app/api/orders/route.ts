import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireRequestUser } from "@/core/http-auth";
import { handleApiError } from "@/core/http-commerce";
import { listUserOrders, placeOrder } from "@/core/orders";

const PlaceSchema = z.object({
  confirmationId: z.string().min(1),
  confirmHighValue: z.boolean().optional(),
});

export async function GET(req: NextRequest) {
  try {
    const user = await requireRequestUser(req);
    const orders = await listUserOrders(user);
    return NextResponse.json({ orders }, { status: 200 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireRequestUser(req);
    const body = await req.json();
    const parsed = PlaceSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid input." } },
        { status: 400 }
      );
    }
    const order = await placeOrder(user, parsed.data);
    return NextResponse.json({ order }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
