import { getToken } from "next-auth/jwt";
import { NextRequest, NextResponse } from "next/server";

const DASHBOARD = "/pages/dashboard";
const OWNER_APIS = new Set(["/api/dashboard/owner", "/api/dashboard/owner/inventory"]);
const NEXTAUTH = new Set(["/api/auth/session", "/api/auth/csrf", "/api/auth/providers", "/api/auth/signin", "/api/auth/signin/credentials", "/api/auth/callback/credentials", "/api/auth/signout", "/api/auth/error"]);
const ROLES = new Set(["admin", "vendor", "warehouse", "driver", "onRoute", "owner"]);
const jsonError = (status: number) => NextResponse.json({ error: status === 401 ? "Unauthorized" : "Forbidden" }, { status });

// Mobile clients use HS256 bearer JWTs, not NextAuth's encrypted session JWT.
// Verify the signature and expiration in Edge middleware using Web Crypto.
function decode(value: string) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")), c => c.charCodeAt(0));
}
async function mobileRole(req: NextRequest): Promise<string | null> {
  const token = req.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  const secret = process.env.JWT_SECRET || process.env.NEXTAUTH_SECRET;
  if (!token || !secret) return null;
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [header, payload, signature] = parts;
    if (JSON.parse(new TextDecoder().decode(decode(header))).alg !== "HS256") return null;
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    const valid = await crypto.subtle.verify("HMAC", key, new Uint8Array(decode(signature)), new TextEncoder().encode(`${header}.${payload}`));
    if (!valid) return null;
    const claims = JSON.parse(new TextDecoder().decode(decode(payload)));
    const now = Date.now() / 1000;
    if (!claims.userId || typeof claims.exp !== "number" || claims.exp <= now || (claims.nbf != null && claims.nbf > now)) return null;
    return ROLES.has(claims.role) ? claims.role : null;
  } catch { return null; }
}

export async function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname.replace(/\/+$/, "") || "/";
  const isApi = path.startsWith("/api/");
  const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
  const webRole = typeof token?.role === "string" && ROLES.has(token.role) ? token.role : null;
  if (!isApi) {
    if (!webRole) return NextResponse.redirect(new URL("/auth/login", req.url));
    if (webRole === "owner" && path !== DASHBOARD) return NextResponse.redirect(new URL(DASHBOARD, req.url));
    return NextResponse.next();
  }
  // Keep credentials login and session/logout available. Do not exempt all /api/auth/*.
  if (NEXTAUTH.has(path)) return NextResponse.next();
  if (path === "/api/mobile/login" && req.method === "POST") return webRole === "owner" ? jsonError(403) : NextResponse.next();
  const bearerRole = await mobileRole(req);
  if (webRole === "owner" || bearerRole === "owner") {
    return webRole === "owner" && req.method === "GET" && OWNER_APIS.has(path) ? NextResponse.next() : jsonError(403);
  }
  if (OWNER_APIS.has(path) && webRole !== "admin") return jsonError(webRole || bearerRole ? 403 : 401);
  // An owner must not be able to log out and access unauthenticated legacy APIs.
  if (!webRole && !bearerRole) return jsonError(401);
  return NextResponse.next();
}

export const config = { matcher: ["/pages/:path*", "/api/:path*"] };
