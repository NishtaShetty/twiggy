import { NextRequest, NextResponse } from "next/server";
import { findOrCreateOAuthUser } from "@/core/auth";
import { setSessionCookie } from "@/core/http-auth";

export async function GET(req: NextRequest) {
  const origin = req.nextUrl.origin;
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  const storedState = req.cookies.get("tg_oauth_state")?.value;
  const codeVerifier = req.cookies.get("tg_oauth_verifier")?.value;

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    return NextResponse.redirect(
      new URL("/login?error=Google+OAuth+credentials+missing", origin)
    );
  }

  if (!code || !state || !storedState || state !== storedState || !codeVerifier) {
    return NextResponse.redirect(
      new URL("/login?error=Invalid+Google+OAuth+state", origin)
    );
  }

  try {
    const redirectUri = `${origin}/api/auth/google/callback`;
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        code_verifier: codeVerifier,
      }),
    });

    if (!tokenRes.ok) {
      return NextResponse.redirect(
        new URL("/login?error=Google+token+exchange+failed", origin)
      );
    }

    const tokenData = (await tokenRes.json()) as { access_token?: string };
    if (!tokenData.access_token) {
      return NextResponse.redirect(
        new URL("/login?error=Missing+Google+access+token", origin)
      );
    }

    const userInfoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    if (!userInfoRes.ok) {
      return NextResponse.redirect(
        new URL("/login?error=Failed+to+fetch+Google+profile", origin)
      );
    }

    const profile = (await userInfoRes.json()) as {
      email?: string;
      email_verified?: boolean;
      name?: string;
    };

    if (!profile.email || profile.email_verified !== true) {
      return NextResponse.redirect(
        new URL("/login?error=Verified+Gmail+account+required", origin)
      );
    }

    const { token } = await findOrCreateOAuthUser({
      email: profile.email,
      name: profile.name ?? null,
    });

    const res = NextResponse.redirect(new URL("/", origin));
    setSessionCookie(res, token);
    res.cookies.delete("tg_oauth_state");
    res.cookies.delete("tg_oauth_verifier");
    return res;
  } catch (err) {
    console.error("Google OAuth callback error:", err);
    return NextResponse.redirect(
      new URL("/login?error=Google+login+failed", origin)
    );
  }
}
