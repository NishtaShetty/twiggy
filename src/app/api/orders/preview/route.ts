import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireRequestUser } from "@/core/http-auth";
import { handleApiError } from "@/core/http-commerce";
import { previewOrder } from "@/core/orders";

const PreviewSchema = z.object({
  deliveryAddress: z.string().min(3).max(250).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const user = await requireRequestUser(req);
    const raw = await req.json().catch(() => ({}));
    const parsed = PreviewSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid delivery address." } },
        { status: 400 }
      );
    }
    const preview = await previewOrder(user, parsed.data);
    return NextResponse.json({ preview }, { status: 200 });
  } catch (err) {
    return handleApiError(err);
  }
}
