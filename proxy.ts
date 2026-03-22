import { withAuth } from "next-auth/middleware";
import { NextResponse } from "next/server";

export default withAuth(
  function middleware(req) {
    const { pathname } = req.nextUrl;
    const token = req.nextauth.token;

    // admin trying to access student-only routes — redirect to admin dashboard
    if (pathname.startsWith("/dashboard") && token?.role === "admin") {
      return NextResponse.redirect(new URL("/admin/dashboard", req.url));
    }

    // student trying to access admin routes — redirect to student dashboard
    if (pathname.startsWith("/admin") && token?.role !== "admin") {
      return NextResponse.redirect(new URL("/dashboard", req.url));
    }

    return NextResponse.next();
  },
  {
    callbacks: {
      // return true = allow, false = redirect to signIn page
      authorized: ({ token }) => !!token,
    },
    pages: {
      signIn: "/login",
    },
  }
);

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/results/:path*",
    "/admission-form/:path*",
    "/admin/:path*",
  ],
};
