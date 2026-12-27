import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { addGroupOrderItem, updateGroupOrderItem } from "@/core/group-orders";
import { getClientIp } from "@/core/http-auth";
import { handleApiError } from "@/core/http-commerce";
import { groupOrderRateLimiter } from "@/core/rate-limit";

const AddItemSchema = z.object({
  participantName: z.string().trim().min(1, "Enter your name").max(40),
  participantToken: z.string().min(8).max(128),
  dishId: z.string().min(1),
  quantity: z.number().int().min(1).max(50).default(1),
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
  allergens: z.array(z.string()).optional(),
});

const UpdateItemSchema = z.object({
  participantToken: z.string().min(8).max(128),
  itemId: z.string().uuid(),
  quantity: z.number().int().min(0).max(50),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ code: string }> }
) {
  const limit = groupOrderRateLimiter.check(`group-add:${getClientIp(req)}`);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: { code: "RATE_LIMITED", message: "Too many requests. Please slow down." } },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }

  try {
    const { code } = await context.params;
    const body = await req.json();
    const parsed = AddItemSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid input." } },
        { status: 400 }
      );
    }

    const groupOrder = await addGroupOrderItem(code, parsed.data);
    return NextResponse.json({ groupOrder });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ code: string }> }
) {
  const limit = groupOrderRateLimiter.check(`group-upd:${getClientIp(req)}`);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: { code: "RATE_LIMITED", message: "Too many requests. Please slow down." } },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }

  try {
    const { code } = await context.params;
    const body = await req.json();
    const parsed = UpdateItemSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid input." } },
        { status: 400 }
      );
    }

    const groupOrder = await updateGroupOrderItem(code, parsed.data);
    return NextResponse.json({ groupOrder });
  } catch (err) {
    return handleApiError(err);
  }
}
