import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { addToCart, clearCart, updateCartItem, viewCart } from "@/core/cart";
import { requireRequestUser } from "@/core/http-auth";
import { handleApiError } from "@/core/http-commerce";

const AddSchema = z.object({
  dishId: z.string().min(1),
  quantity: z.number().int().min(1).max(50).default(1),
  replaceCart: z.boolean().optional(),
});

const UpdateSchema = z.object({
  dishId: z.string().min(1),
  quantity: z.number().int().min(0).max(50),
});

export async function GET(req: NextRequest) {
  try {
    const user = await requireRequestUser(req);
    const cart = await viewCart(user);
    return NextResponse.json({ cart }, { status: 200 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireRequestUser(req);
    const body = await req.json();
    const parsed = AddSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid input." } },
        { status: 400 }
      );
    }
    const cart = await addToCart(user, parsed.data);
    return NextResponse.json({ cart }, { status: 200 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const user = await requireRequestUser(req);
    const body = await req.json();
    const parsed = UpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid input." } },
        { status: 400 }
      );
    }
    const cart = await updateCartItem(user, parsed.data);
    return NextResponse.json({ cart }, { status: 200 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const user = await requireRequestUser(req);
    await clearCart(user.id);
    const cart = await viewCart(user);
    return NextResponse.json({ cart }, { status: 200 });
  } catch (err) {
    return handleApiError(err);
  }
}
