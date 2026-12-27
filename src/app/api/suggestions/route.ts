import { NextRequest, NextResponse } from "next/server";
import { requireRequestUser } from "@/core/http-auth";
import { handleApiError } from "@/core/http-commerce";
import { getContextualSuggestions } from "@/core/suggestions";

export async function GET(req: NextRequest) {
  try {
    const user = await requireRequestUser(req);
    const suggestions = await getContextualSuggestions({ city: user.city });
    return NextResponse.json(suggestions, { status: 200 });
  } catch (err) {
    return handleApiError(err);
  }
}
