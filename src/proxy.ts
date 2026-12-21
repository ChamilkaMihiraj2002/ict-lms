import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { verifySession, COOKIE_NAME } from "@/server/auth/session";

const PUBLIC_ROUTES = ["/login", "/register"];
const PUBLIC_API_ROUTES = [
  "/api/auth/login",
  "/api/auth/register",
];

// T3.1: Nonce-based Content Security Policy.
function createCsp(nonce: string): string {
  const isDev = process.env.NODE_ENV === "development";

  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${
      isDev ? " 'unsafe-eval'" : ""
    }`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src 'self'${isDev ? " ws: wss:" : ""}`,
    "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com https://drive.google.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Preserve public API access.
  if (PUBLIC_API_ROUTES.some((route) => pathname === route)) {
    return NextResponse.next();
  }

  const token = request.cookies.get(COOKIE_NAME)?.value;

  let payload;

  try {
    payload = token ? await verifySession(token) : null;
  } catch {
    return NextResponse.json(
      { error: "Session service unavailable." },
      { status: 503 },
    );
  }

  const isAuthPage = PUBLIC_ROUTES.some(
    (route) =>
      pathname === route ||
      pathname.startsWith(`${route}/`),
  );

  const isAdminPage =
    pathname === "/admin" ||
    pathname.startsWith("/admin/");

  const isAdminApi = pathname.startsWith("/api/admin/");

  // Preserve administrator API authorization.
  if (isAdminApi && payload?.role !== "ADMIN") {
    return NextResponse.json(
      { error: "Administrator access required" },
      { status: payload ? 403 : 401 },
    );
  }

  // Redirect authenticated users away from login pages.
  if (payload && isAuthPage) {
    const targetUrl =
      payload.role === "ADMIN" ? "/admin" : "/";

    return NextResponse.redirect(
      new URL(targetUrl, request.url),
    );
  }

  // Protect authenticated routes.
  if (!payload && !isAuthPage) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        { error: "Unauthorized. Valid session required." },
        { status: 401 },
      );
    }

    const loginUrl = new URL(
      isAdminPage ? "/login/admin" : "/login",
      request.url,
    );

    loginUrl.searchParams.set("callbackUrl", pathname);

    return NextResponse.redirect(loginUrl);
  }

  // Prevent students from accessing admin pages.
  if (
    payload &&
    isAdminPage &&
    payload.role !== "ADMIN"
  ) {
    return NextResponse.redirect(
      new URL("/", request.url),
    );
  }

  // T3.1: Generate a unique nonce for each request.
  const nonce = crypto.randomUUID().replace(/-/g, "");

  const csp = createCsp(nonce);

  const requestHeaders = new Headers(request.headers);

  requestHeaders.set("x-nonce", nonce);

  requestHeaders.set(
    "Content-Security-Policy",
    csp,
  );

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });

  response.headers.set(
    "Content-Security-Policy",
    csp,
  );

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};