import { NextResponse } from "next/server";

// Auth is enforced server-side in every server function and API route (cookie or x-snx-session header),
// so the proxy only adds security headers. Embedding is allowed for preview frames (restrict via FRAME_ANCESTORS).
export function proxy() {
  const res = NextResponse.next();
  res.headers.set("Content-Security-Policy", `frame-ancestors ${process.env.FRAME_ANCESTORS || "*"}`);
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  return res;
}

export const config = { matcher: ["/((?!api|_next/static|_next/image|favicon.ico|logo.svg).*)"] };
