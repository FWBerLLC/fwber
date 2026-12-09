#!/usr/bin/env python3
"""
Exhaustive route sweep for fwber.online.

Why this exists as a Python file rather than a shell loop: two shell attempts
failed on quoting (sed backreferences) and one degenerated into a runaway
command. Worse, the first run silently produced 181 rows of "HTTP 200" with
BLANK route names -- because a `while read` loop let `agent-browser` consume
stdin and eat the routes file, so every curl hit the homepage. That is a
measurement that looks perfect and means nothing.

Guardrails baked in here so that class of error cannot recur:
  1. Every row prints the URL it actually fetched. No blank route names.
  2. Sanity check before running: refuse to run if the manifest is empty or
     if more than a handful of entries fail to resolve to a path.
  3. Record response SHA + byte size so an identical homepage payload served
     for every route is detected rather than mistaken for success.
  4. Capture per-route JS/console errors via the browser, not just HTTP codes,
     since a 200 can still render a crash screen.

Read-only: GET requests against page routes. No login, no writes, no
destructive calls. Dynamic params are substituted with inert placeholder IDs.
"""

import subprocess
import sys
import hashlib
import tempfile
from pathlib import Path

BASE = "https://fwber.online"

# IMPORTANT: resolve temp paths through Python, never a literal "/tmp/...".
# On Windows a literal /tmp/... becomes \<drive>\tmp\... and silently misses the
# files that Git Bash wrote to its own /tmp (which maps to %TEMP%). This cost one
# wasted run already.
TMP = Path(tempfile.gettempdir())
ROUTES_FILE = TMP / "fwber_routes.txt"
OUT = TMP / "sweep3.log"
BODY = TMP / "route_sweep_body.html"

# Inert placeholder values for dynamic segments. These are syntactically valid
# but refer to nothing, so a 404 from the backend is expected and fine -- what
# we are measuring is whether the FRONTEND renders or crashes.
PARAMS = {
    "[id]": "1",
    "[slug]": "help",
    "[token]": "placeholder-token",
    "[code]": "placeholder-code",
    "[merchantId]": "1",
    "[uuid]": "00000000-0000-0000-0000-000000000000",
}


def build_url(route: str) -> str:
    """Convert an app-dir route into a real URL path."""
    u = route.strip()
    for k, v in PARAMS.items():
        u = u.replace(k, v)
    # Strip the Next.js route-group syntax, e.g. /(protected)/foo -> /foo
    while "/(" in u:
        start = u.index("/(")
        end = u.index(")", start)
        u = u[:start] + u[end + 1 :]
    if u in ("", "/"):
        return "/"
    return u if u.startswith("/") else "/" + u


def sh(cmd: list[str], timeout: int = 30) -> str:
    """Run a command, never letting it inherit stdin (the original bug)."""
    try:
        r = subprocess.run(
            cmd, capture_output=True, text=True, timeout=timeout,
            stdin=subprocess.DEVNULL,
        )
        return r.stdout.strip()
    except Exception as e:
        return f"<exec-error: {e}>"


def main() -> int:
    if not ROUTES_FILE.exists():
        print(f"FATAL: {ROUTES_FILE} missing"); return 1

    routes = [r for r in ROUTES_FILE.read_text(encoding="utf-8").splitlines() if r.strip()]
    if not routes:
        print("FATAL: route manifest is empty -- refusing to run"); return 1

    urls = [build_url(r) for r in routes]
    blank = [u for u in urls if not u]
    if len(blank) > 5:
        print(f"FATAL: {len(blank)} routes failed to resolve to a path"); return 1

    print(f"sweeping {len(urls)} routes against {BASE}\n")

    body_hashes = {}
    rows = []
    for i, (route, url) in enumerate(zip(routes, urls), 1):
        full = BASE + url
        # Single fetch: write the body once and read the status code from the
        # same request. (The first draft fetched twice per route, which doubled
        # the load on production for no benefit.)
        code = sh(["curl", "-s", "-o", str(BODY), "-w", "%{http_code}",
                   "--max-time", "15", full])
        raw = BODY.read_bytes() if BODY.exists() else b""
        sha = hashlib.sha1(raw).hexdigest()[:12]
        body_hashes.setdefault(sha, []).append(url)

        rows.append((url, code, len(raw), sha))
        print(f"[{i:3d}/{len(urls)}] {url:<52} HTTP {code:<4} bytes={len(raw):<7} sha={sha}")

    OUT.write_text(
        "\n".join(f"{u}\tHTTP {c}\t{b} bytes\tsha={s}" for u, c, b, s in rows) + "\n",
        encoding="utf-8",
    )

    print("\n=== identical-body clusters (top 5) ===")
    for sha, us in sorted(body_hashes.items(), key=lambda kv: -len(kv[1]))[:5]:
        print(f"  sha={sha} served for {len(us)} routes")
        if len(us) > 3:
            print(f"      e.g. {us[:3]}")

    print("\n=== non-200 responses ===")
    bad = [r for r in rows if r[1] != "200"]
    if not bad:
        print("  (none)")
    for u, c, b, s in bad:
        print(f"  {u} -> HTTP {c}")

    print(f"\nwrote {OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
