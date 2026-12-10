import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

/**
 * Build the Content-Security-Policy for this response, carrying a per-request nonce.
 *
 * WHY THIS LIVES HERE AND NOT IN next.config.js:
 *   next.config.js `headers()` emits a STATIC string, identical for every request, so it can never
 *   carry a nonce. Next.js reads the nonce from the *request* header (parse-request-headers.js ->
 *   getScriptNonceFromHeader) and stamps it onto the inline <script> tags it emits. That only works
 *   if the policy is generated per request and attached to BOTH the forwarded request and the
 *   response:
 *     - request header  -> lets Next extract the nonce and tag its own bootstrap scripts
 *     - response header -> what the browser actually enforces
 *   Drop either side and the nonce silently never appears. This is the root cause of every earlier
 *   'nonce is not on the scripts' investigation in this repo.
 */
function buildCspWithNonce(nonce: string): string {
  return [
    "default-src 'self'",
    // SAFETY: 'strict-dynamic' is deliberately NOT set yet.
    //
    // With 'strict-dynamic' the browser IGNORES 'self' and every host allowlist, so any <script>
    // lacking a nonce is blocked outright. We verified the nonce reaches the CSP header but Next has
    // NOT yet stamped it onto the 29 emitted <script src> tags, so enabling strict-dynamic now would
    // block all of them and break the app in a real browser (curl returns 200 regardless -- it does
    // not execute JS, so it cannot catch this). Keep the permissive policy until script stamping is
    // confirmed working, THEN flip to: script-src 'self' 'nonce-${nonce}' 'strict-dynamic' ...
    //
    // 'unsafe-eval' is retained because removing it broke chunk hydration in testing.
    `script-src 'self' 'nonce-${nonce}' 'unsafe-eval' 'unsafe-inline' blob: https://js.stripe.com`,
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "img-src 'self' data: blob: https://api.fwber.online https://*.amazonaws.com https://*.cloudfront.net https://oaidalleapiprodscus.blob.core.windows.net https://*.googleapis.com https://api.dicebear.com https://*.dicebear.com",
    "font-src 'self' https://fonts.gstatic.com https://fonts.googleapis.com",
    "connect-src 'self' https://api.fwber.online wss://ws.fwber.online wss://ws.fwber.online/socket.io/ https://*.sentry.io https://www.fwber.online https://api.stripe.com https://nominatim.openstreetmap.org",
    "frame-src 'self' https://js.stripe.com https://hooks.stripe.com",
    "frame-ancestors 'self' https://fwber.online https://www.fwber.online",
    "media-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

// Edge runtime has WebCrypto but no Buffer; build a base64 nonce from random bytes.
function makeNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

// Mock middleware to unblock UI testing securely
export function middleware(request: NextRequest) {
  // Per-request CSP nonce, applied to every response passing through this middleware.
  const nonce = makeNonce();
  const csp = buildCspWithNonce(nonce);
  // Only allow test mode if specifically configured via server-side environment variables
  // Never trust client-provided headers or cookies for authentication bypass
  const isTestMode = process.env.E2E_TEST_MODE === 'true';

  const protectedRoutes = ['/dashboard', '/achievements', '/messages', '/settings'];

  const isProtectedRoute = protectedRoutes.some(route =>
    request.nextUrl.pathname.startsWith(route)
  );

  if (isProtectedRoute) {
    if (isTestMode) {
      console.log(`[Middleware] Test mode bypassing auth for: ${request.nextUrl.pathname}`);

      // We mutate the request headers so downstream Server Components and API routes
      // can detect the mocked auth state securely during E2E tests.
      const requestHeaders = new Headers(request.headers);
      requestHeaders.set('x-mock-auth', 'true');
      // Forward the policy on the REQUEST so Next can extract the nonce and stamp its scripts.
      requestHeaders.set('Content-Security-Policy', csp);

      const testRes = NextResponse.next({
        request: {
          headers: requestHeaders,
        },
      });
      testRes.headers.set('Content-Security-Policy', csp);
      return testRes;
    }

    // In production/normal mode, if the user doesn't have a valid token (e.g. cookie), redirect to login
    const hasToken = request.cookies.has('token') || request.cookies.has('fwber_auth');
    if (!hasToken) {
       return NextResponse.redirect(new URL('/login', request.url));
    }
  }

  // Default path: forward the nonce on the request (so Next stamps its <script> tags) and set the
  // enforced policy on the response. Both are required -- see buildCspWithNonce.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('Content-Security-Policy', csp);
  const res = NextResponse.next({
    request: { headers: requestHeaders },
  });
  res.headers.set('Content-Security-Policy', csp);
  return res;
}

export const config = {
  // The matcher must cover every HTML page, not just the protected routes -- otherwise the
  // per-request CSP nonce never applies to the pages that actually emit inline scripts.
  // Static assets are excluded because they need no CSP and this avoids the per-request cost.
  matcher: [
    '/dashboard/:path*',
    '/achievements/:path*',
    '/messages/:path*',
    '/settings/:path*',
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|map|woff2?)$).*)',
  ],
};
