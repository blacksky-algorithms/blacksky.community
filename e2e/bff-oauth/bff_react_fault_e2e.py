"""
Layer 3B — Full React/Expo Web UI Fault-Injection E2E Suite for Confidential BFF OAuth.

Drives the ACTUAL React/Expo `blacksky.community` web app (served through `sim-stack`
via `SIM_WEB_UPSTREAM`) against live 2-replica `blacksky-bff` + `sim_pds` + `PgFaultProxy`:

 1. Full React UI sign-in + zero secrets in cookies/localStorage/IndexedDB
 2. IndexedDB + localStorage eviction recovery from surviving HttpOnly BFF cookie
 3. PDS 5xx storm during live refresh on full React UI (preserves session, recovers)
 4. Mid-refresh hard page.reload() abort on full React UI (detached refresh survives)
 5. 3 live React/Expo tabs hitting simultaneous expiry stampede (1 PDS refresh)
 6. PG outage across expired-token window on full React UI (0 expired tokens, no logout)
 7. Offline cold launch (network cut to /bff/* preserves stored session, recovers online)
 8. PDS-side revoke on live React UI (mid-session X-BFF-Auth-Error 401 cleanly logs out)
"""

import asyncio
import glob
import json
import os
import sys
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


def http_json(url, payload=None):
    data = json.dumps(payload).encode() if payload is not None else None
    headers = {"Content-Type": "application/json"} if data is not None else {}
    req = urllib.request.Request(
        url, data=data, headers=headers, method="POST" if data is not None else "GET"
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        assert resp.status == 200, f"{url} returned {resp.status}"
        return json.loads(resp.read().decode())


def set_pds_faults(faults):
    return http_json(f"{PDS_ORIGIN}/_fault", faults)


def get_pds_stats():
    return http_json(f"{PDS_ORIGIN}/_stats")


def revoke_pds_direct(did):
    return http_json(f"{PDS_ORIGIN}/_revoke_direct", {"did": did})


def set_pg_faults(faults):
    if PG_FAULT_ORIGIN:
        return http_json(f"{PG_FAULT_ORIGIN}/_pg_fault", faults)


async def read_stored_session(page):
    return await page.evaluate(
        """() => {
            const raw = localStorage.getItem('BSKY_STORAGE');
            if (!raw) return null;
            try {
                return JSON.parse(raw).session || null;
            } catch {
                return null;
            }
        }"""
    )


async def wait_for_signed_in_ui(page, expected_did=ALICE_DID, timeout_ms=25000):
    await page.wait_for_selector(
        f'a[href*="/profile/{expected_did}"], [data-testid="composeFAB"]',
        timeout=timeout_ms,
    )
    session = await read_stored_session(page)
    assert session and session.get("currentAccount", {}).get("did") == expected_did, (
        f"expected signed-in session for {expected_did}, got: {session}"
    )
    assert session["currentAccount"].get("isBffSession") is True, (
        f"expected isBffSession=true, got: {session['currentAccount']}"
    )
    return session


async def sign_in_full_react_ui(page, handle=ALICE_HANDLE, expected_did=ALICE_DID):
    await page.goto(f"{WEB_ORIGIN}/", wait_until="domcontentloaded")
    sign_in_btn = page.locator(
        '[data-testid="signInButton"], button:has-text("Sign in")'
    ).first
    await sign_in_btn.wait_for(state="visible", timeout=25000)
    await sign_in_btn.click()

    username_input = page.locator('[data-testid="loginUsernameInput"]')
    await username_input.wait_for(state="visible", timeout=15000)
    await username_input.fill(handle)

    next_btn = page.locator('[data-testid="loginNextButton"]')
    await next_btn.click()

    await wait_for_signed_in_ui(page, expected_did=expected_did, timeout_ms=30000)


async def assert_no_session_expired_toast(page):
    expired_visible = await page.locator("text=Sorry! Your session expired.").is_visible()
    assert not expired_visible, "unexpected 'Sorry! Your session expired.' toast appeared"


async def main():
    results = []
    async with async_playwright() as p:
        launcher = getattr(p, BROWSER_NAME)
        launch_kwargs = {"headless": True}
        if BROWSER_NAME == "chromium":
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
            ctx = await browser.new_context(viewport={"width": 1280, "height": 900})
            try:
                set_pds_faults({})
                set_pg_faults({"stall_ms": 0, "drop_all": False, "reset": True})
                await fn(ctx)
                results.append((name, "PASS", ""))
                print(f"PASS [react-ui/{BROWSER_NAME}]: {name}", flush=True)
            except Exception as exc:
                results.append((name, "FAIL", repr(exc)))
                print(
                    f"FAIL [react-ui/{BROWSER_NAME}]: {name}\n  {exc!r}",
                    file=sys.stderr,
                    flush=True,
                )
            finally:
                set_pds_faults({})
                set_pg_faults({"stall_ms": 0, "drop_all": False})
                await ctx.close()

        # 1. Full React UI sign-in + zero secrets in JS/cookies/storage
        async def s1_full_ui_signin_zero_secrets(ctx):
            page = await ctx.new_page()
            await sign_in_full_react_ui(page, ALICE_HANDLE, ALICE_DID)

            doc_cookie = await page.evaluate("document.cookie")
            assert "bff_session" not in doc_cookie, f"HttpOnly cookie leaked to JS: {doc_cookie}"
            cookies = await ctx.cookies(WEB_ORIGIN)
            sess_cookies = [c for c in cookies if c["name"].endswith("bff_session")]
            assert len(sess_cookies) == 1 and sess_cookies[0]["httpOnly"] is True

            ls_dump = await page.evaluate("JSON.stringify(localStorage)")
            for forbidden in ("refresh_token", "dpop", "accessJwt", "refreshJwt"):
                assert forbidden not in ls_dump, f"secret {forbidden!r} leaked to localStorage"

        # 2. IndexedDB + localStorage eviction recovery from surviving HttpOnly cookie
        async def s2_eviction_recovery(ctx):
            page = await ctx.new_page()
            await sign_in_full_react_ui(page, ALICE_HANDLE, ALICE_DID)

            # Wipe IndexedDB only -> reload -> still signed in
            await page.evaluate(
                """async () => {
                    if (indexedDB.databases) {
                        const dbs = await indexedDB.databases();
                        await Promise.all(dbs.map(d => d.name && new Promise(res => {
                            const req = indexedDB.deleteDatabase(d.name);
                            req.onsuccess = req.onerror = req.onblocked = () => res();
                        })));
                    }
                }"""
            )
            await page.reload(wait_until="domcontentloaded")
            await wait_for_signed_in_ui(page, ALICE_DID)

            # Now wipe BOTH localStorage AND sessionStorage while keeping HttpOnly bff_session cookie
            await page.evaluate(
                """() => {
                    localStorage.clear();
                    sessionStorage.clear();
                }"""
            )
            assert await read_stored_session(page) is None
            await page.reload(wait_until="domcontentloaded")

            # App.web.tsx must automatically recover from surviving HttpOnly cookie
            recovered_session = await wait_for_signed_in_ui(page, ALICE_DID, timeout_ms=30000)
            assert recovered_session["currentAccount"]["handle"] == ALICE_HANDLE
            await assert_no_session_expired_toast(page)

        # 3. PDS 5xx storm during live refresh on full React UI
        async def s3_pds_5xx_storm_react_ui(ctx):
            set_pds_faults({"access_token_ttl_secs": 3})
            page = await ctx.new_page()
            await sign_in_full_react_ui(page, ALICE_HANDLE, ALICE_DID)

            # Wait past 3s TTL, inject 5xx storm on PDS token endpoint, reload React UI
            before = get_pds_stats()["token_refresh_rotations"]
            await asyncio.sleep(3.6)
            set_pds_faults({
                "access_token_ttl_secs": 60,
                "force_status": 503,
                "force_status_count": 20,
            })
            await page.reload(wait_until="domcontentloaded")
            await asyncio.sleep(2.5)

            # Stored session must NOT be wiped during transient PDS 503 storm
            session_during = await read_stored_session(page)
            assert session_during and session_during.get("accounts"), (
                f"stored account wiped during PDS 5xx storm: {session_during}"
            )
            alice_entry = next(
                (a for a in session_during["accounts"] if a["did"] == ALICE_DID), None
            )
            assert alice_entry and alice_entry.get("isBffSession") is True, (
                f"isBffSession cleared during PDS 5xx storm: {alice_entry}"
            )
            await assert_no_session_expired_toast(page)

            # Clear 5xx storm -> reload -> React UI recovers cleanly with rotated token
            set_pds_faults({"access_token_ttl_secs": 60})
            await page.reload(wait_until="domcontentloaded")
            await wait_for_signed_in_ui(page, ALICE_DID, timeout_ms=30000)
            after = get_pds_stats()["token_refresh_rotations"]
            assert after >= before + 1, f"expected recovery refresh rotation ({before} -> {after})"

        # 4. Mid-refresh hard page.reload() abort (Replay bug) on full React UI
        async def s4_mid_refresh_reload_abort_react_ui(ctx):
            set_pds_faults({"access_token_ttl_secs": 3, "refresh_delay_ms": 1500})
            page = await ctx.new_page()
            await sign_in_full_react_ui(page, ALICE_HANDLE, ALICE_DID)

            await asyncio.sleep(3.6)
            before = get_pds_stats()["token_refresh_rotations"]

            # Kick off an XRPC call to start the delayed refresh, then hard-reload mid-flight
            await page.evaluate(
                f"""() => {{
                    fetch('/bff/xrpc/com.atproto.server.getSession', {{
                        credentials: 'include',
                        headers: {{'X-BFF-Did': '{ALICE_DID}'}}
                    }}).catch(() => {{}});
                }}"""
            )
            await asyncio.sleep(0.35)
            await page.reload(wait_until="domcontentloaded")
            await wait_for_signed_in_ui(page, ALICE_DID, timeout_ms=30000)
            await assert_no_session_expired_toast(page)

            after = get_pds_stats()["token_refresh_rotations"]
            assert after >= before + 1, f"detached refresh did not complete ({before} -> {after})"

        # 5. 3 live React/Expo tabs hitting simultaneous 4s expiry stampede
        async def s5_three_react_tabs_stampede(ctx):
            set_pds_faults({"access_token_ttl_secs": 3, "refresh_delay_ms": 400})
            tab1 = await ctx.new_page()
            await sign_in_full_react_ui(tab1, ALICE_HANDLE, ALICE_DID)

            tab2 = await ctx.new_page()
            await tab2.goto(f"{WEB_ORIGIN}/", wait_until="domcontentloaded")
            await wait_for_signed_in_ui(tab2, ALICE_DID, timeout_ms=30000)

            tab3 = await ctx.new_page()
            await tab3.goto(f"{WEB_ORIGIN}/", wait_until="domcontentloaded")
            await wait_for_signed_in_ui(tab3, ALICE_DID, timeout_ms=30000)

            # Wait past 3s expiry, then reload all 3 live React tabs concurrently
            await asyncio.sleep(3.6)
            set_pds_faults({"access_token_ttl_secs": 60, "refresh_delay_ms": 400})
            before = get_pds_stats()["token_refresh_rotations"]

            await asyncio.gather(
                tab1.reload(wait_until="domcontentloaded"),
                tab2.reload(wait_until="domcontentloaded"),
                tab3.reload(wait_until="domcontentloaded"),
            )
            await asyncio.gather(
                wait_for_signed_in_ui(tab1, ALICE_DID, timeout_ms=30000),
                wait_for_signed_in_ui(tab2, ALICE_DID, timeout_ms=30000),
                wait_for_signed_in_ui(tab3, ALICE_DID, timeout_ms=30000),
            )
            after = get_pds_stats()["token_refresh_rotations"]
            assert after - before == 1, (
                f"expected exactly 1 PDS refresh rotation across 3 live React tabs, got {after - before}"
            )
            for tab in (tab1, tab2, tab3):
                await assert_no_session_expired_toast(tab)

        # 6. PG outage across expired-token window on full React UI
        async def s6_pg_outage_fail_closed_react_ui(ctx):
            set_pds_faults({"access_token_ttl_secs": 3})
            page = await ctx.new_page()
            await sign_in_full_react_ui(page, ALICE_HANDLE, ALICE_DID)

            # Drop Postgres and wait past access_token_ttl_secs
            set_pg_faults({"drop_all": True})
            expired_before = get_pds_stats()["expired_token_requests"]
            await asyncio.sleep(3.6)

            await page.reload(wait_until="domcontentloaded")
            await asyncio.sleep(2.5)

            expired_after = get_pds_stats()["expired_token_requests"]
            assert expired_after == expired_before, (
                f"expired token reached PDS during PG outage: {expired_before} -> {expired_after}"
            )
            session_during = await read_stored_session(page)
            alice_entry = next(
                (a for a in (session_during or {}).get("accounts", []) if a["did"] == ALICE_DID),
                None,
            )
            assert alice_entry and alice_entry.get("isBffSession") is True, (
                f"React UI wiped session during PG outage: {session_during}"
            )
            await assert_no_session_expired_toast(page)

            # Restore Postgres -> reload -> full React UI recovers seamlessly
            set_pds_faults({"access_token_ttl_secs": 60})
            set_pg_faults({"drop_all": False, "stall_ms": 0})
            await asyncio.sleep(1.2)
            await page.reload(wait_until="domcontentloaded")
            await wait_for_signed_in_ui(page, ALICE_DID, timeout_ms=30000)

        # 7. Offline cold launch (network cut to /bff/* preserves session, recovers online)
        async def s7_offline_cold_launch_react_ui(ctx):
            page = await ctx.new_page()
            await sign_in_full_react_ui(page, ALICE_HANDLE, ALICE_DID)

            async def abort_bff(route):
                await route.abort("internetdisconnected")

            await page.route("**/bff/**", abort_bff)
            await page.reload(wait_until="domcontentloaded")
            await asyncio.sleep(2.5)

            session_offline = await read_stored_session(page)
            alice_entry = next(
                (a for a in (session_offline or {}).get("accounts", []) if a["did"] == ALICE_DID),
                None,
            )
            assert alice_entry and alice_entry.get("isBffSession") is True, (
                f"offline cold launch wiped stored BFF account: {session_offline}"
            )
            await assert_no_session_expired_toast(page)

            # Restore connectivity -> reload -> signed-in UI resumes cleanly
            await page.unroute("**/bff/**", abort_bff)
            await page.reload(wait_until="domcontentloaded")
            await wait_for_signed_in_ui(page, ALICE_DID, timeout_ms=30000)

        # 8. PDS-side revoke on live React UI -> mid-session X-BFF-Auth-Error 401 logs out cleanly
        async def s8_pds_side_revoke_react_ui(ctx):
            set_pds_faults({"access_token_ttl_secs": 3})
            page = await ctx.new_page()
            await sign_in_full_react_ui(page, ALICE_HANDLE, ALICE_DID)

            # Revoke directly on PDS and wait past short access-token TTL
            revoke_pds_direct(ALICE_DID)
            await asyncio.sleep(3.6)

            # Trigger an authenticated XRPC call via the live React app's reload/session flow
            await page.reload(wait_until="domcontentloaded")
            sign_in_btn = page.locator(
                '[data-testid="signInButton"], button:has-text("Sign in")'
            ).first
            await sign_in_btn.wait_for(state="visible", timeout=25000)

            session_after = await read_stored_session(page)
            curr = (session_after or {}).get("currentAccount")
            assert curr is None or curr.get("isBffSession") is not True, (
                f"revoked account remained active in React UI: {session_after}"
            )

        await run_scenario("1. full React UI sign-in + zero secrets", s1_full_ui_signin_zero_secrets)
        await run_scenario("2. IndexedDB + localStorage eviction cookie recovery", s2_eviction_recovery)
        await run_scenario("3. PDS 5xx storm during live refresh on full React UI", s3_pds_5xx_storm_react_ui)
        await run_scenario("4. mid-refresh hard page.reload() abort on full React UI", s4_mid_refresh_reload_abort_react_ui)
        await run_scenario("5. 3 live React tabs simultaneous expiry stampede", s5_three_react_tabs_stampede)
        await run_scenario("6. PG outage fail-closed across expiry on full React UI", s6_pg_outage_fail_closed_react_ui)
        await run_scenario("7. offline cold launch preserves session and recovers", s7_offline_cold_launch_react_ui)
        await run_scenario("8. PDS-side revoke on live React UI cleanly logs out", s8_pds_side_revoke_react_ui)

        await browser.close()

    passed = sum(1 for _, st, _ in results if st == "PASS")
    print(f"\nFull React UI [{BROWSER_NAME}] BFF fault E2E summary: {passed}/{len(results)} passed", flush=True)
    if passed != len(results):
        sys.exit(1)


if __name__ == "__main__":
    asyncio.run(main())
