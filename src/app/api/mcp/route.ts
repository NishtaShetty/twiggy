import { NextRequest, NextResponse } from "next/server";
import { authenticateToken } from "@/core/auth";
import { extractRawToken } from "@/core/http-auth";
import { mcpHandler } from "@/mcp/server";

async function handleMcpRequest(req: NextRequest): Promise<Response> {
  const rawToken = extractRawToken(req);
  if (!rawToken) {
    return NextResponse.json(
      { error: { code: "UNAUTHORIZED", message: "Bearer token required." } },
      { status: 401, headers: { "WWW-Authenticate": 'Bearer realm="twiggy-mcp"' } }
    );
  }

  const user = await authenticateToken(rawToken);
  if (!user) {
    return NextResponse.json(
      { error: { code: "UNAUTHORIZED", message: "Invalid or expired bearer token." } },
      { status: 401, headers: { "WWW-Authenticate": 'Bearer realm="twiggy-mcp"' } }
    );
  }

  return mcpHandler.fetch(req, {
    authInfo: {
      token: rawToken,
      clientId: user.id,
      scopes: ["mcp"],
      extra: { user },
    },
  });
}

export async function POST(req: NextRequest) {
  return handleMcpRequest(req);
}

export async function GET(req: NextRequest) {
  return handleMcpRequest(req);
}

export async function DELETE(req: NextRequest) {
  return handleMcpRequest(req);
}
