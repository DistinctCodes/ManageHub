import { NextResponse, type NextRequest } from "next/server";
import { getSafeReturnTo } from "./lib/auth-redirect";
import { isProtectedRoute } from "./lib/protected-routes";

// UX convenience only: visitors with no session cookie go straight to /login.
// The cookie is not verified here (the frontend holds no signing secret);
// roles and revocation are decided by GET /auth/me and enforced by the API.
export function middleware(request: NextRequest) {
  // Set when the API's cookie is not visible on this origin, so that the
  // client guards decide on their own.
  if (process.env.SESSION_COOKIE_VISIBLE === "false") {
    return NextResponse.next();
  }

  const { pathname, search } = request.nextUrl;
  if (isProtectedRoute(pathname) && !request.cookies.get("accessToken")?.value) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = "";
    loginUrl.searchParams.set("returnTo", getSafeReturnTo(pathname + search));
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/wallet/:path*",
    "/credits/:path*",
    "/usage/:path*",
    "/payments/:path*",
    "/admin/:path*",
  ],
};
