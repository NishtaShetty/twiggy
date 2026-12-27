import { desc, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createGroupOrder, getGroupOrderView } from "@/core/group-orders";
import { requireRequestUser } from "@/core/http-auth";
import { handleApiError } from "@/core/http-commerce";
import { getDb } from "@/db";
import { groupOrders } from "@/db/schema";

const CreateGroupSchema = z.object({
  restaurantId: z.string().min(1).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const user = await requireRequestUser(req);
    const db = getDb();
    const [latest] = await db
      .select()
      .from(groupOrders)
      .where(eq(groupOrders.hostUserId, user.id))
      .orderBy(desc(groupOrders.createdAt))
      .limit(1);

    if (!latest || latest.status !== "OPEN" || latest.expiresAt.getTime() <= Date.now()) {
      return NextResponse.json({ groupOrder: null });
    }

    const view = await getGroupOrderView(latest.shareCode, `host:${user.id}`);
    return NextResponse.json({ groupOrder: view });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireRequestUser(req);
    let body: unknown = {};
    try {
      const text = await req.text();
      if (text.trim()) body = JSON.parse(text);
    } catch {
      return NextResponse.json(
        { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
        { status: 400 }
      );
    }

    const parsed = CreateGroupSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid input." } },
        { status: 400 }
      );
    }

    const groupOrder = await createGroupOrder(user, parsed.data);
    return NextResponse.json({ groupOrder }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
