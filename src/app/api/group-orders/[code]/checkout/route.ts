import { NextRequest, NextResponse } from "next/server";
import { lockAndImportGroupOrder } from "@/core/group-orders";
import { requireRequestUser } from "@/core/http-auth";
import { handleApiError } from "@/core/http-commerce";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const user = await requireRequestUser(req);
    const { code } = await context.params;
    const cart = await lockAndImportGroupOrder(user, code);
    return NextResponse.json({ cart });
  } catch (err) {
    return handleApiError(err);
  }
}
