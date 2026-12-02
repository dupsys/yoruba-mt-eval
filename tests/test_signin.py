"""Sign-in screen against the real Supabase client, with Supabase's auth API mocked in the browser
(no emails are sent and no real account is touched).

Checks: guidance after sending, code box, wrong-code message, rate-limit message, contact address.
Usage:  pip install playwright==1.56.0 && playwright install chromium;  python tests/test_signin.py
"""
import functools
import http.server
import json
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def serve():
    h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT))
    h.log_message = lambda *a: None
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), h)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://127.0.0.1:{srv.server_address[1]}/"


def main():
    srv, base = serve()
    results = []

    def check(name, ok, detail=""):
        results.append(ok)
        print(("PASS " if ok else "FAIL ") + name + ("" if ok else f"   [{detail}]"))

    with sync_playwright() as p:
        b = p.chromium.launch()
        for scenario in ("ok", "ratelimit"):
            ctx = b.new_context(viewport={"width": 1280, "height": 900})
            pg = ctx.new_page()
            errors = []
            pg.on("pageerror", lambda e: errors.append(str(e)))
            calls = {"otp": 0, "verify": []}

            def otp(route):
                calls["otp"] += 1
                if scenario == "ratelimit":
                    route.fulfill(status=429, content_type="application/json", body=json.dumps(
                        {"code": 429, "error_code": "over_email_send_rate_limit", "msg": "email rate limit exceeded"}))
                else:
                    route.fulfill(status=200, content_type="application/json", body="{}")

            def verify(route):
                calls["verify"].append(json.loads(route.request.post_data or "{}"))
                route.fulfill(status=403, content_type="application/json", body=json.dumps(
                    {"code": 403, "error_code": "otp_expired", "msg": "Token has expired or is invalid"}))

            pg.route("**/auth/v1/otp**", otp)
            pg.route("**/auth/v1/verify**", verify)
            pg.route("**/rest/v1/**", lambda r: r.fulfill(status=200, content_type="application/json", body="[]"))
            pg.goto(base)
            pg.wait_for_selector("#email", timeout=20000)
            if scenario == "ok":
                check("contact address shown is info@dupsys.com", "info@dupsys.com" in pg.content()
                      and "info@dupsy.com" not in pg.content())
                check("code box hidden before sending", pg.locator("#fc").is_hidden())
            pg.fill("#email", "Rater.One@Example.org")
            pg.click("#send")
            if scenario == "ok":
                pg.wait_for_selector("#fc:not([hidden])", timeout=10000)
                st = pg.inner_text("#st")
                check("sign-in request sent once", calls["otp"] == 1, calls)
                check("guidance names the address and sender", "rater.one@example.org" in st and "info@dupsys.com" in st, st)
                check("guidance mentions spam and quarantine", "Spam" in st and "Quarantine" in st, st)
                check("send button disabled for a minute", pg.locator("#send").is_disabled())
                pg.fill("#code", "123 456")
                pg.click("#fc button")
                pg.wait_for_function("document.querySelector('#stc').textContent.includes('did not work')", timeout=10000)
                v = calls["verify"][-1] if calls["verify"] else {}
                check("code sent without spaces, type email", v.get("token") == "123456" and v.get("type") == "email"
                      and v.get("email") == "rater.one@example.org", v)
                check("wrong code explained", "did not work" in pg.inner_text("#stc"))
            else:
                pg.wait_for_function("document.querySelector('#st').classList.contains('err')", timeout=10000)
                st = pg.inner_text("#st")
                check("rate limit explained", "Too many sign-in emails" in st, st)
                check("button re-enabled after error", not pg.locator("#send").is_disabled())
            check(f"no JavaScript errors ({scenario})", not errors, errors)
            ctx.close()
        b.close()
    srv.shutdown()
    print(f"\n{sum(results)}/{len(results)} sign-in checks passed")
    raise SystemExit(0 if all(results) else 1)


if __name__ == "__main__":
    main()
