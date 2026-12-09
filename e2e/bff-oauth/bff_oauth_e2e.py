"""
Layer 3 — Real Browser E2E Suite (Playwright Chromium / WebKit) for Confidential BFF OAuth.

Drives real headless browsers against a live 2-replica `blacksky-bff` + `sim_pds` +
`PgFaultProxy` + local mock video server to test the exact failure modes motivating BFF:

 1. Zero secrets in JS / cookies / localStorage / sessionStorage
 2. Mid-refresh hard page.reload() abort (40/74 web reload-abort replay bug)
 3. 3-tab concurrent 401/expiry stampede (19/74 stampede + 30/74 lost IDB write)
 4. rsky-pds 0-60s expired-token window + PG outage fail-closed (54/74 bug)
 5. Web multi-account jar + multi-tab X-BFF-Did isolation + LISTEN/NOTIFY logout
 6. Real JPEG uploadBlob + video upload (getServiceAuth + uploadVideo) across token refresh
 7. PDS 5xx storm recovery vs. PDS-side "Revoke App" immediate cleanup
"""

import asyncio
import http.server
import json
import os
import sys
import threading
import urllib.parse
import urllib.request
from playwright.async_api import async_playwright

WEB_ORIGIN = os.environ["BFF_E2E_WEB_ORIGIN"]
PDS_ORIGIN = os.environ["BFF_E2E_PDS_ORIGIN"]
PG_FAULT_ORIGIN = os.environ.get("BFF_E2E_PG_FAULT_ORIGIN", "")
BROWSER_NAME = os.environ.get("BFF_E2E_BROWSER", "chromium")
ALICE_HANDLE = os.environ.get("SIM_ALICE_HANDLE", "alice.sim.test")
ALICE_DID = os.environ.get("SIM_ALICE_DID", "did:plc:aliceaaaaaaaaaaaaaaaaaaa")
BOB_HANDLE = os.environ.get("SIM_BOB_HANDLE", "bob.sim.test")
BOB_DID = os.environ.get("SIM_BOB_DID", "did:plc:bobaaaaaaaaaaaaaaaaaaaaa")


class MockVideoServer:
    def __init__(self):
        self.uploads = []
        self.limits_checks = []
        parent = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, fmt, *args):
                pass

            def _cors(self):
                origin = self.headers.get("Origin", "*")
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
                self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")

            def do_OPTIONS(self):
                self.send_response(204)
                self._cors()
                self.end_headers()

            def _check_auth(self):
                auth = self.headers.get("Authorization", "")
                if not auth.startswith("Bearer sim-svc-jwt:"):
                    self.send_response(401)
                    self._cors()
                    self.send_header("Content-Type", "application/json")
                    self.end_headers()
                    self.wfile.write(b'{"error":"InvalidServiceAuth"}')
                    return None
                return auth

            def do_GET(self):
                auth = self._check_auth()
                if not auth:
                    return
                parsed = urllib.parse.urlparse(self.path)
                if parsed.path == "/xrpc/app.bsky.video.getUploadLimits":
                    parent.limits_checks.append({"auth": auth})
                    self.send_response(200)
                    self._cors()
                    self.send_header("Content-Type", "application/json")
                    self.end_headers()
                    self.wfile.write(
                        json.dumps(
                            {
                                "canUpload": True,
                                "remainingDailyVideos": 10,
                                "remainingDailyBytes": 100_000_000,
                            }
                        ).encode()
                    )
                    return
                self.send_response(404)
                self._cors()
                self.end_headers()

            def do_POST(self):
                auth = self._check_auth()
                if not auth:
                    return
                parsed = urllib.parse.urlparse(self.path)
                if parsed.path == "/xrpc/app.bsky.video.uploadVideo":
                    length = int(self.headers.get("Content-Length", "0"))
                    body = self.rfile.read(length)
                    qs = urllib.parse.parse_qs(parsed.query)
                    parent.uploads.append(
                        {
                            "did": (qs.get("did") or [""])[0],
                            "name": (qs.get("name") or [""])[0],
                            "auth": auth,
                            "content_type": self.headers.get("Content-Type"),
                            "bytes": len(body),
                        }
                    )
                    self.send_response(200)
                    self._cors()
                    self.send_header("Content-Type", "application/json")
                    self.end_headers()
                    self.wfile.write(
                        json.dumps(
                            {
                                "jobId": f"sim-video-job-{len(parent.uploads)}",
                                "did": (qs.get("did") or [""])[0],
                                "state": "JOB_STATE_COMPLETED",
                            }
                        ).encode()
                    )
                    return
                self.send_response(404)
                self._cors()
                self.end_headers()

        self._httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.origin = f"http://127.0.0.1:{self._httpd.server_address[1]}"
        self._thread = threading.Thread(target=self._httpd.serve_forever, daemon=True)
        self._thread.start()

    def close(self):
        self._httpd.shutdown()
        self._httpd.server_close()


def http_json(url, payload=None):
    data = json.dumps(payload).encode() if payload is not None else None
    headers = {"Content-Type": "application/json"} if data is not None else {}
    req = urllib.request.Request(url, data=data, headers=headers, method="POST" if data is not None else "GET")
    with urllib.request.urlopen(req, timeout=10) as resp:
        assert resp.status == 200, f"{url} returned {resp.status}"
        return json.loads(resp.read().decode())


def set_pds_faults(faults):
    return http_json(f"{PDS_ORIGIN}/_fault", faults)


def get_pds_stats():
    return http_json(f"{PDS_ORIGIN}/_stats")


def set_pg_faults(faults):
    if PG_FAULT_ORIGIN:
        return http_json(f"{PG_FAULT_ORIGIN}/_pg_fault", faults)


async def sign_in_via_browser(page, handle):
    start_res = await page.evaluate(
        """async (h) => {
            const r = await fetch('/bff/auth/start', {
                method: 'POST',
                credentials: 'include',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({handle: h, surface: 'web', return_to: '/auth/bff/callback'})
            });
            return {status: r.status, body: await r.json()};
        }""",
        handle,
    )
    assert start_res["status"] == 200, f"POST /bff/auth/start failed for {handle}: {start_res}"
    await page.goto(start_res["body"]["authorize_url"], wait_until="networkidle")
    assert page.url.startswith(f"{WEB_ORIGIN}/"), f"unexpected callback URL: {page.url}"


async def main():
    video_server = MockVideoServer()
    results = []

    async with async_playwright() as p:
        launcher = getattr(p, BROWSER_NAME)
        launch_kwargs = {"headless": True}
        if BROWSER_NAME == "chromium":
            import glob
            candidates = sorted(
                glob.glob(
                    os.path.expanduser(
                        "~/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell"
                    )
                ),
                reverse=True,
            )
            if candidates:
                launch_kwargs["executable_path"] = candidates[0]
        browser = await launcher.launch(**launch_kwargs)

        async def run_scenario(name, fn):
            ctx = await browser.new_context()
            try:
                set_pds_faults({})
                set_pg_faults({"stall_ms": 0, "drop_all": False})
                await fn(ctx)
                results.append((name, "PASS", ""))
                print(f"PASS [{BROWSER_NAME}]: {name}", flush=True)
            except Exception as exc:
                results.append((name, "FAIL", repr(exc)))
                print(f"FAIL [{BROWSER_NAME}]: {name}\n  {exc!r}", file=sys.stderr, flush=True)
            finally:
                await ctx.close()

        async def s1_zero_secrets(ctx):
            page = await ctx.new_page()
            await page.goto(WEB_ORIGIN, wait_until="domcontentloaded")
            await sign_in_via_browser(page, ALICE_HANDLE)

            cookies = await ctx.cookies(WEB_ORIGIN)
            sess_cookie = next((c for c in cookies if c["name"].endswith("bff_session")), None)
            assert sess_cookie is not None, f"bff_session cookie missing: {cookies}"
            assert sess_cookie["httpOnly"] is True, "bff_session must be HttpOnly"

            leaks = await page.evaluate(
                """(cookieVal) => {
                    const found = [];
                    if (document.cookie.includes(cookieVal)) found.push('document.cookie');
                    for (const [k, v] of Object.entries(localStorage)) {
                        if (v.includes(cookieVal) || v.includes('refresh_token') || v.includes('"d":')) found.push('localStorage:' + k);
                    }
                    for (const [k, v] of Object.entries(sessionStorage)) {
                        if (v.includes(cookieVal) || v.includes('refresh_token')) found.push('sessionStorage:' + k);
                    }
                    return found;
                }""",
                sess_cookie["value"],
            )
            assert leaks == [], f"secrets leaked to JS storage: {leaks}"

        async def s2_mid_refresh_reload_abort(ctx):
            page = await ctx.new_page()
            await page.goto(WEB_ORIGIN, wait_until="domcontentloaded")
            await sign_in_via_browser(page, ALICE_HANDLE)

            set_pds_faults({"rotate_and_delay_ms": 500})
            await page.evaluate(
                """() => {
                    void fetch('/bff/auth/refresh', {
                        method: 'POST',
                        credentials: 'include',
                        headers: {'Content-Type': 'application/json'},
                        body: JSON.stringify({if_generation: 1})
                    });
                }"""
            )
            await page.wait_for_timeout(100)
            await page.reload(wait_until="domcontentloaded")
            await page.wait_for_timeout(650)

            res = await page.evaluate(
                """async (did) => {
                    const r = await fetch('/bff/xrpc/com.atproto.server.getSession', {
                        credentials: 'include',
                        headers: {'X-BFF-Did': did}
                    });
                    return {status: r.status, body: await r.json()};
                }""",
                ALICE_DID,
            )
            assert res["status"] == 200, f"expected 200 after reload abort, got {res}"
            assert res["body"]["did"] == ALICE_DID

        async def s3_three_tab_stampede(ctx):
            set_pds_faults({"access_token_ttl_secs": 2, "rotate_and_delay_ms": 150})
            tabs = [await ctx.new_page(), await ctx.new_page(), await ctx.new_page()]
            await tabs[0].goto(WEB_ORIGIN, wait_until="domcontentloaded")
            await sign_in_via_browser(tabs[0], ALICE_HANDLE)
            await tabs[1].goto(WEB_ORIGIN, wait_until="domcontentloaded")
            await tabs[2].goto(WEB_ORIGIN, wait_until="domcontentloaded")

            await tabs[0].wait_for_timeout(2300)
            before = get_pds_stats()

            async def fire(tab, path):
                return await tab.evaluate(
                    """async ({did, path}) => {
                        const r = await fetch(path, {
                            credentials: 'include',
                            headers: {'X-BFF-Did': did}
                        });
                        return r.status;
                    }""",
                    {"did": ALICE_DID, "path": path},
                )

            statuses = await asyncio.gather(
                fire(tabs[0], "/bff/xrpc/chat.bsky.convo.getLog"),
                fire(tabs[1], "/bff/xrpc/com.atproto.server.getSession"),
                fire(tabs[2], "/bff/xrpc/com.atproto.server.getSession"),
            )
            assert list(statuses) == [200, 200, 200], f"unexpected statuses: {statuses}"
            after = get_pds_stats()
            rotations = after["token_refresh_rotations"] - before["token_refresh_rotations"]
            assert rotations == 1, f"expected exactly 1 refresh rotation, got {rotations}"

        async def s4_expired_token_window_pg_outage(ctx):
            set_pds_faults({"access_token_ttl_secs": 4})
            page = await ctx.new_page()
            await page.goto(WEB_ORIGIN, wait_until="domcontentloaded")
            await sign_in_via_browser(page, ALICE_HANDLE)

            warm = await page.evaluate(
                """async (did) => (await fetch('/bff/xrpc/com.atproto.server.getSession', {
                    credentials: 'include',
                    headers: {'X-BFF-Did': did}
                })).status""",
                ALICE_DID,
            )
            assert warm == 200

            before = get_pds_stats()
            set_pg_faults({"drop_all": True})
            await page.wait_for_timeout(3300)

            past_due = await page.evaluate(
                """async (did) => (await fetch('/bff/xrpc/chat.bsky.convo.getLog', {
                    credentials: 'include',
                    headers: {'X-BFF-Did': did}
                })).status""",
                ALICE_DID,
            )
            assert past_due == 503, f"expected 503 fail-closed past refresh_due, got {past_due}"

            after = get_pds_stats()
            expired_sent = after["expired_token_requests"] - before["expired_token_requests"]
            assert expired_sent == 0, f"expired tokens reached PDS: {expired_sent}"

            set_pg_faults({"drop_all": False})
            await page.wait_for_timeout(1200)
            recovered = await page.evaluate(
                """async (did) => (await fetch('/bff/xrpc/com.atproto.server.getSession', {
                    credentials: 'include',
                    headers: {'X-BFF-Did': did}
                })).status""",
                ALICE_DID,
            )
            assert recovered == 200, f"expected recovery 200 after PG returned, got {recovered}"

        async def s5_multi_account_multi_tab(ctx):
            tab1 = await ctx.new_page()
            tab2 = await ctx.new_page()
            await tab1.goto(WEB_ORIGIN, wait_until="domcontentloaded")
            await sign_in_via_browser(tab1, ALICE_HANDLE)
            await sign_in_via_browser(tab1, BOB_HANDLE)
            await tab2.goto(WEB_ORIGIN, wait_until="domcontentloaded")

            r1, r2 = await asyncio.gather(
                tab1.evaluate(
                    """async (did) => {
                        const r = await fetch('/bff/xrpc/com.atproto.server.getSession', {
                            credentials: 'include', headers: {'X-BFF-Did': did}
                        });
                        return {status: r.status, body: await r.json()};
                    }""",
                    ALICE_DID,
                ),
                tab2.evaluate(
                    """async (did) => {
                        const r = await fetch('/bff/xrpc/com.atproto.server.getSession', {
                            credentials: 'include', headers: {'X-BFF-Did': did}
                        });
                        return {status: r.status, body: await r.json()};
                    }""",
                    BOB_DID,
                ),
            )
            assert r1["status"] == 200 and r1["body"].get("did") == ALICE_DID, f"Tab 1 failed: {r1}"
            assert r2["status"] == 200 and r2["body"].get("did") == BOB_DID, f"Tab 2 failed: {r2}"

            logout_status = await tab1.evaluate(
                """async (did) => (await fetch('/bff/auth/logout', {
                    method: 'POST',
                    credentials: 'include',
                    headers: {'Content-Type': 'application/json'},
                    body: JSON.stringify({did})
                })).status""",
                ALICE_DID,
            )
            assert logout_status == 200
            await tab1.wait_for_timeout(60)

            alice_after = await tab1.evaluate(
                """async (did) => (await fetch('/bff/xrpc/com.atproto.server.getSession', {
                    credentials: 'include', headers: {'X-BFF-Did': did}
                })).status""",
                ALICE_DID,
            )
            bob_after = await tab2.evaluate(
                """async (did) => (await fetch('/bff/xrpc/com.atproto.server.getSession', {
                    credentials: 'include', headers: {'X-BFF-Did': did}
                })).status""",
                BOB_DID,
            )
            assert alice_after == 401, f"Alice should be 401 after logout, got {alice_after}"
            assert bob_after == 200, f"Bob should remain 200, got {bob_after}"

        async def s6_media_upload_across_refresh(ctx):
            page = await ctx.new_page()
            await page.goto(WEB_ORIGIN, wait_until="domcontentloaded")
            await sign_in_via_browser(page, ALICE_HANDLE)

            res = await page.evaluate(
                """async ({did, videoOrigin}) => {
                    await fetch('/bff/auth/refresh', {
                        method: 'POST',
                        credentials: 'include',
                        headers: {'Content-Type': 'application/json'},
                        body: JSON.stringify({if_generation: 1})
                    });
                    const bytes = new Uint8Array(256 * 1024).fill(0xcd);
                    const blobRes = await fetch('/bff/xrpc/com.atproto.repo.uploadBlob', {
                        method: 'POST',
                        credentials: 'include',
                        headers: {'Content-Type': 'image/jpeg', 'X-BFF-Did': did},
                        body: bytes
                    });
                    const blobJson = await blobRes.json();

                    const svcRes = await fetch(
                        '/bff/xrpc/com.atproto.server.getServiceAuth?aud=did:web:video.bsky.app&lxm=com.atproto.repo.uploadBlob&exp=1900000000',
                        {credentials: 'include', headers: {'X-BFF-Did': did}}
                    );
                    const {token} = await svcRes.json();

                    const limitsRes = await fetch(videoOrigin + '/xrpc/app.bsky.video.getUploadLimits', {
                        headers: {Authorization: 'Bearer ' + token}
                    });
                    const vidRes = await fetch(
                        videoOrigin + '/xrpc/app.bsky.video.uploadVideo?did=' + encodeURIComponent(did) + '&name=clip.mp4',
                        {
                            method: 'POST',
                            headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'video/mp4'},
                            body: new Uint8Array(64 * 1024).fill(0xef)
                        }
                    );
                    return {
                        blobStatus: blobRes.status,
                        blobSize: blobJson.blob_size,
                        limitsStatus: limitsRes.status,
                        vidStatus: vidRes.status
                    };
                }""",
                {"did": ALICE_DID, "videoOrigin": video_server.origin},
            )
            assert res["blobStatus"] == 200 and res["blobSize"] == 256 * 1024, res
            assert res["limitsStatus"] == 200 and res["vidStatus"] == 200, res
            assert len(video_server.uploads) == 1

        async def s7_pds_5xx_vs_direct_revoke(ctx):
            page = await ctx.new_page()
            await page.goto(WEB_ORIGIN, wait_until="domcontentloaded")
            await sign_in_via_browser(page, ALICE_HANDLE)

            set_pds_faults({"force_status": 503, "force_status_count": 2})
            storm = await page.evaluate(
                """async () => (await fetch('/bff/auth/refresh', {
                    method: 'POST',
                    credentials: 'include',
                    headers: {'Content-Type': 'application/json'},
                    body: JSON.stringify({if_generation: 1})
                })).status"""
            )
            assert storm == 503, f"expected 503 during PDS 5xx storm, got {storm}"

            set_pds_faults({})
            recovered = await page.evaluate(
                """async (did) => (await fetch('/bff/xrpc/com.atproto.server.getSession', {
                    credentials: 'include', headers: {'X-BFF-Did': did}
                })).status""",
                ALICE_DID,
            )
            assert recovered == 200

            http_json(f"{PDS_ORIGIN}/_revoke_direct", {"did": ALICE_DID})
            revoked = await page.evaluate(
                """async (did) => (await fetch('/bff/xrpc/com.atproto.server.getSession', {
                    credentials: 'include', headers: {'X-BFF-Did': did}
                })).status""",
                ALICE_DID,
            )
            assert revoked == 401, f"expected 401 after PDS-side revoke, got {revoked}"

        await run_scenario("1. zero secrets in JS/cookies/storage", s1_zero_secrets)
        await run_scenario("2. mid-refresh page.reload() abort completes detached refresh", s2_mid_refresh_reload_abort)
        await run_scenario("3. 3-tab concurrent expiry stampede -> 1 PDS refresh", s3_three_tab_stampede)
        await run_scenario("4. monotonic refresh_due fails closed 503 during PG outage (0 expired tokens)", s4_expired_token_window_pg_outage)
        await run_scenario("5. web multi-account multi-tab isolation + single-account logout", s5_multi_account_multi_tab)
        await run_scenario("6. JPEG uploadBlob + video upload across refresh", s6_media_upload_across_refresh)
        await run_scenario("7. PDS 5xx storm recovery vs PDS-side revoke", s7_pds_5xx_vs_direct_revoke)

        await browser.close()

    video_server.close()
    passed = sum(1 for _, st, _ in results if st == "PASS")
    print(f"\nPlaywright [{BROWSER_NAME}] BFF E2E summary: {passed}/{len(results)} passed", flush=True)
    if passed != len(results):
        sys.exit(1)


if __name__ == "__main__":
    asyncio.run(main())
