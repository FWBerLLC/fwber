# `_dev-scaffolding/` — unrouted dev/test pages

**These are NOT part of the shipped product.** They live outside `app/` so Next.js does not route them.
Nothing here is reachable over HTTP in production.

## Why this directory exists

Until v2.3.132 these pages were real routes under `app/` and were **live on fwber.online**. The worst offender
was `/test-auth`, which:

- asked for a real production **email + password** (its own copy read "Enter a real production account email
  and password before running the auth probe"),
- POSTed them to the real `/api/auth/login`,
- **echoed the returned auth token into the DOM** (`Token: ${data.token.substring(0, 20)}...`),
- was reachable by anyone, with **no auth gate**, and was linked from directly beneath the Sign in button on
  the production login page labelled "API Test Page".

That is a credential-harvesting shape sitting on our own domain — indistinguishable in appearance from a
phishing page, and a token-leak vector via screenshots, screen-sharing and browser extensions. It also trains
users to type production credentials into a debug form.

`app/robots.ts` listed these paths under `Disallow`, which is **not access control** — it only asks well-behaved
crawlers not to index them. Anyone with the URL could still use every one of them.

## What was moved

| former route | notes |
|---|---|
| `/test-auth` | credential + token exposure (the P1) |
| `/dev-auth` | dev auth bypass scaffolding |
| `/sentry-test` | deliberate error trigger for Sentry verification |
| `/api-test` | API probe console |
| `/tier-demo` | feature-tier demo mock |

All five are preserved verbatim. Nothing was deleted.

## If you need to run one locally

Copy the directory back under `app/` in a **local** checkout only, e.g. `cp -r _dev-scaffolding/test-auth app/test-auth`,
use it, then remove it again before committing. Never commit a restored copy.

## Removing the credential trap for good

The deeper issue is that a debug tool existed which asked for production credentials at all. If auth probing is
needed again, build it to accept a **scoped test account** created for that purpose (see the `[QA-AUDIT-TEST]`
account convention), never a user's own credentials, and never render a token to screen — log a redacted
prefix only.
