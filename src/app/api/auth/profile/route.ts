import { NextRequest, NextResponse } from "next/server";
import { ProfileUpdateSchema, updateUserProfile } from "@/core/auth";
import { handleAuthError, requireRequestUser } from "@/core/http-auth";

export async function GET(req: NextRequest) {
  try {
    const user = await requireRequestUser(req);
    return NextResponse.json({ user }, { status: 200 });
  } catch (err) {
    return handleAuthError(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const user = await requireRequestUser(req);
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
        { status: 400 }
      );
    }

    const parsed = ProfileUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid profile update.",
          },
        },
        { status: 400 }
      );
    }

    const updated = await updateUserProfile(user.id, parsed.data);
    return NextResponse.json({ user: updated }, { status: 200 });
  } catch (err) {
    return handleAuthError(err);
  }
}
