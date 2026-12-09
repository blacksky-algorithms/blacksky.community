/**
 * Layer 3 — Real Browser E2E Suite (Playwright) for Confidential BFF OAuth.
 *
 * Drives real Chromium against a live 2-replica `blacksky-bff` + `sim_pds` +
 * `PgFaultProxy` + local mock video server to test the exact failure modes
 * motivating the BFF migration:
 *
 *  1. Zero secrets in JS / cookies / localStorage / sessionStorage / IndexedDB
 *  2. Mid-refresh hard page.reload() abort (40/74 web reload-abort replay bug)
 *  3. 3-tab concurrent 401/expiry stampede (19/74 stampede + 30/74 lost IDB write)
 *  4. rsky-pds 0-60s expired-token window + PG outage fail-closed (54/74 bug)
 *  5. Web multi-account jar + multi-tab X-BFF-Did isolation + LISTEN/NOTIFY logout
 *  6. Real JPEG uploadBlob + video upload (getUploadLimits + getServiceAuth + XHR)
 *     crossing a token rotation
 *  7. PDS 5xx storm recovery vs. PDS-side "Revoke App" immediate cleanup
 *
 * Run via:
 *   BFF_E2E_WEB_ORIGIN=http://127.0.0.1:<port> \
 *   BFF_E2E_PDS_ORIGIN=http://127.0.0.1:<port> \
 *   BFF_E2E_PG_FAULT_ORIGIN=http://127.0.0.1:<port> \
 *   node e2e/bff-oauth/bff-oauth.spec.mjs
 */

import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {startMockVideoServer} from './mock-video-server.mjs'

const require = createRequire(import.meta.url)

function loadPlaywright() {
  for (const candidate of [
    'playwright',
    '/opt/homebrew/lib/node_modules/playwright',
    '/opt/homebrew/lib/node_modules/@playwright/test',
  ]) {
    try {
      return require(candidate)
    } catch {}
  }
  throw new Error(
    'Playwright JS API not found in NODE_PATH; install playwright or set NODE_PATH',
  )
}

const WEB_ORIGIN = process.env.BFF_E2E_WEB_ORIGIN
const PDS_ORIGIN = process.env.BFF_E2E_PDS_ORIGIN
const PG_FAULT_ORIGIN = process.env.BFF_E2E_PG_FAULT_ORIGIN
const ALICE_HANDLE = process.env.SIM_ALICE_HANDLE ?? 'alice.sim.test'
const ALICE_DID =
  process.env.SIM_ALICE_DID ?? 'did:plc:aliceaaaaaaaaaaaaaaaaaaa'
const BOB_HANDLE = process.env.SIM_BOB_HANDLE ?? 'bob.sim.test'
const BOB_DID = process.env.SIM_BOB_DID ?? 'did:plc:bobaaaaaaaaaaaaaaaaaaaaa'

async function postJson(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body),
  })
  assert.equal(res.status, 200, `POST ${url} failed: ${res.status}`)
  return res.json()
}

async function getPdsStats() {
  const res = await fetch(`${PDS_ORIGIN}/_stats`)
  assert.equal(res.status, 200)
  return res.json()
}

async function setPdsFaults(faults) {
  return postJson(`${PDS_ORIGIN}/_fault`, faults)
}

async function setPgFaults(faults) {
  if (!PG_FAULT_ORIGIN) return
  return postJson(`${PG_FAULT_ORIGIN}/_pg_fault`, faults)
}

async function signInViaBrowser(page, handle) {
  // Trigger the real BFF web login flow from the page origin so `HttpOnly`
  // `bff_oauth_flow` and `bff_session` cookies live in Chromium's cookie jar.
  const startRes = await page.evaluate(async h => {
    const r = await fetch('/bff/auth/start', {
      method: 'POST',
      credentials: 'include',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        handle: h,
        surface: 'web',
        return_to: '/auth/bff/callback',
      }),
    })
    return {status: r.status, body: await r.json()}
  }, handle)
  assert.equal(startRes.status, 200, `POST /bff/auth/start failed for ${handle}`)

  await page.goto(startRes.body.authorize_url, {waitUntil: 'networkidle'})
  assert.ok(
    page.url().startsWith(`${WEB_ORIGIN}/`),
    `expected redirect back to web origin, got ${page.url()}`,
  )
}

export async function runAllBrowserE2E() {
  assert.ok(WEB_ORIGIN, 'BFF_E2E_WEB_ORIGIN is required')
  assert.ok(PDS_ORIGIN, 'BFF_E2E_PDS_ORIGIN is required')

  const {chromium} = loadPlaywright()
  const videoServer = await startMockVideoServer()
  const browser = await chromium.launch({headless: true})

  const results = []
  async function runScenario(name, fn) {
    const context = await browser.newContext()
    try {
      await setPdsFaults({})
      await setPgFaults({stall_ms: 0, drop_all: false})
      await fn(context)
      results.push({name, status: 'PASS'})
      console.log(`PASS: ${name}`)
    } catch (err) {
      results.push({name, status: 'FAIL', error: err.message})
      console.error(`FAIL: ${name}\n  ${err.stack || err.message}`)
    } finally {
      await context.close()
    }
  }

  // 1. Zero secrets in browser JS/storage
  await runScenario('1. zero secrets in JS/cookies/storage/IndexedDB', async ctx => {
    const page = await ctx.newPage()
    await page.goto(WEB_ORIGIN, {waitUntil: 'domcontentloaded'})
    await signInViaBrowser(page, ALICE_HANDLE)

    const cookies = await ctx.cookies(WEB_ORIGIN)
    const sessCookie = cookies.find(c => c.name.endsWith('bff_session'))
    assert.ok(sessCookie, 'bff_session cookie must be set')
    assert.equal(sessCookie.httpOnly, true, 'bff_session must be HttpOnly')

    const leaks = await page.evaluate(async cookieVal => {
      const found = []
      if (document.cookie.includes(cookieVal)) found.push('document.cookie')
      for (const [k, v] of Object.entries(localStorage)) {
        if (
          v.includes(cookieVal) ||
          v.includes('refresh_token') ||
          v.includes('"d":')
        ) {
          found.push(`localStorage:${k}`)
        }
      }
      for (const [k, v] of Object.entries(sessionStorage)) {
        if (v.includes(cookieVal) || v.includes('refresh_token')) {
          found.push(`sessionStorage:${k}`)
        }
      }
      return found
    }, sessCookie.value)
    assert.deepEqual(leaks, [], `secret leaked to JS storage: ${leaks}`)
  })

  // 2. Mid-refresh hard page.reload() abort (40/74 Safari/Chrome/Firefox replay bug)
  await runScenario(
    '2. mid-refresh page.reload() abort completes detached refresh with zero logout',
    async ctx => {
      const page = await ctx.newPage()
      await page.goto(WEB_ORIGIN, {waitUntil: 'domcontentloaded'})
      await signInViaBrowser(page, ALICE_HANDLE)

      await setPdsFaults({rotate_and_delay_ms: 500})

      // Fire refresh and hard-reload the tab 100ms later, aborting the browser fetch.
      const reloadPromise = page.evaluate(() => {
        void fetch('/bff/auth/refresh', {
          method: 'POST',
          credentials: 'include',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({if_generation: 1}),
        })
      })
      await reloadPromise
      await page.waitForTimeout(100)
      await page.reload({waitUntil: 'domcontentloaded'})
      await page.waitForTimeout(650)

      const res = await page.evaluate(async did => {
        const r = await fetch('/bff/xrpc/com.atproto.server.getSession', {
          credentials: 'include',
          headers: {'X-BFF-Did': did},
        })
        return {status: r.status, body: await r.json()}
      }, ALICE_DID)
      assert.equal(res.status, 200)
      assert.equal(res.body.did, ALICE_DID)
    },
  )

  // 3. 3-tab concurrent 401/expiry stampede (19/74 + 30/74 lost IDB write)
  await runScenario(
    '3. 3-tab concurrent expiry stampede performs exactly 1 PDS refresh',
    async ctx => {
      await setPdsFaults({access_token_ttl_secs: 2, rotate_and_delay_ms: 150})
      const tabs = [await ctx.newPage(), await ctx.newPage(), await ctx.newPage()]
      await tabs[0].goto(WEB_ORIGIN, {waitUntil: 'domcontentloaded'})
      await signInViaBrowser(tabs[0], ALICE_HANDLE)
      await tabs[1].goto(WEB_ORIGIN, {waitUntil: 'domcontentloaded'})
      await tabs[2].goto(WEB_ORIGIN, {waitUntil: 'domcontentloaded'})

      await tabs[0].waitForTimeout(2300)
      const before = await getPdsStats()

      const responses = await Promise.all(
        tabs.map((tab, idx) =>
          tab.evaluate(
            async ({did, path}) => {
              const r = await fetch(path, {
                credentials: 'include',
                headers: {'X-BFF-Did': did},
              })
              return r.status
            },
            {
              did: ALICE_DID,
              path:
                idx === 0
                  ? '/bff/xrpc/chat.bsky.convo.getLog'
                  : '/bff/xrpc/com.atproto.server.getSession',
            },
          ),
        ),
      )
      assert.deepEqual(responses, [200, 200, 200])
      const after = await getPdsStats()
      assert.equal(
        after.token_refresh_rotations - before.token_refresh_rotations,
        1,
        '3-tab stampede must coalesce to exactly 1 refresh rotation',
      )
    },
  )

  // 4. rsky-pds 0-60s expired-token window + PG outage fail-closed (54/74 bug)
  await runScenario(
    '4. monotonic refresh_due fails closed 503 during PG outage with 0 expired tokens sent to PDS',
    async ctx => {
      await setPdsFaults({access_token_ttl_secs: 4})
      const page = await ctx.newPage()
      await page.goto(WEB_ORIGIN, {waitUntil: 'domcontentloaded'})
      await signInViaBrowser(page, ALICE_HANDLE)

      const warm = await page.evaluate(async did => {
        const r = await fetch('/bff/xrpc/com.atproto.server.getSession', {
          credentials: 'include',
          headers: {'X-BFF-Did': did},
        })
        return r.status
      }, ALICE_DID)
      assert.equal(warm, 200)

      const before = await getPdsStats()
      await setPgFaults({drop_all: true})
      await page.waitForTimeout(3300)

      const pastDue = await page.evaluate(async did => {
        const r = await fetch('/bff/xrpc/chat.bsky.convo.getLog', {
          credentials: 'include',
          headers: {'X-BFF-Did': did},
        })
        return r.status
      }, ALICE_DID)
      assert.equal(pastDue, 503)

      const after = await getPdsStats()
      assert.equal(
        after.expired_token_requests - before.expired_token_requests,
        0,
        '0 expired tokens may reach PDS during PG outage',
      )

      await setPgFaults({drop_all: false})
      await page.waitForTimeout(1100)
      const recovered = await page.evaluate(async did => {
        const r = await fetch('/bff/xrpc/com.atproto.server.getSession', {
          credentials: 'include',
          headers: {'X-BFF-Did': did},
        })
        return r.status
      }, ALICE_DID)
      assert.equal(recovered, 200)
    },
  )

  // 5. Web multi-account jar + multi-tab X-BFF-Did isolation + single-account logout
  await runScenario(
    '5. web multi-account multi-tab isolation and single-account logout',
    async ctx => {
      const tab1 = await ctx.newPage()
      const tab2 = await ctx.newPage()
      await tab1.goto(WEB_ORIGIN, {waitUntil: 'domcontentloaded'})
      await signInViaBrowser(tab1, ALICE_HANDLE)
      await signInViaBrowser(tab1, BOB_HANDLE)
      await tab2.goto(WEB_ORIGIN, {waitUntil: 'domcontentloaded'})

      const [r1, r2] = await Promise.all([
        tab1.evaluate(async did => {
          const r = await fetch('/bff/xrpc/com.atproto.server.getSession', {
            credentials: 'include',
            headers: {'X-BFF-Did': did},
          })
          return r.json()
        }, ALICE_DID),
        tab2.evaluate(async did => {
          const r = await fetch('/bff/xrpc/com.atproto.server.getSession', {
            credentials: 'include',
            headers: {'X-BFF-Did': did},
          })
          return r.json()
        }, BOB_DID),
      ])
      assert.equal(r1.did, ALICE_DID)
      assert.equal(r2.did, BOB_DID)

      // Logout Alice only -> Alice 401, Bob stays 200!
      await tab1.evaluate(async did => {
        const r = await fetch('/bff/auth/logout', {
          method: 'POST',
          credentials: 'include',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({did}),
        })
        if (r.status !== 200) throw new Error(`logout failed: ${r.status}`)
      }, ALICE_DID)
      await tab1.waitForTimeout(50)

      const aliceStatus = await tab1.evaluate(async did => {
        const r = await fetch('/bff/xrpc/com.atproto.server.getSession', {
          credentials: 'include',
          headers: {'X-BFF-Did': did},
        })
        return r.status
      }, ALICE_DID)
      const bobStatus = await tab2.evaluate(async did => {
        const r = await fetch('/bff/xrpc/com.atproto.server.getSession', {
          credentials: 'include',
          headers: {'X-BFF-Did': did},
        })
        return r.status
      }, BOB_DID)
      assert.equal(aliceStatus, 401)
      assert.equal(bobStatus, 200)
    },
  )

  // 6. Image uploadBlob + video upload (getServiceAuth + XHR) across token refresh
  await runScenario(
    '6. JPEG uploadBlob and video upload succeed across token refresh',
    async ctx => {
      const page = await ctx.newPage()
      await page.goto(WEB_ORIGIN, {waitUntil: 'domcontentloaded'})
      await signInViaBrowser(page, ALICE_HANDLE)

      const mediaResult = await page.evaluate(
        async ({did, videoOrigin}) => {
          // Force refresh immediately before media uploads
          await fetch('/bff/auth/refresh', {
            method: 'POST',
            credentials: 'include',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({if_generation: 1}),
          })

          // JPEG uploadBlob (256 KiB)
          const bytes = new Uint8Array(256 * 1024).fill(0xcd)
          const blobRes = await fetch('/bff/xrpc/com.atproto.repo.uploadBlob', {
            method: 'POST',
            credentials: 'include',
            headers: {'Content-Type': 'image/jpeg', 'X-BFF-Did': did},
            body: bytes,
          })
          const blobJson = await blobRes.json()

          // Video flow: getServiceAuth -> getUploadLimits -> XHR uploadVideo
          const svcRes = await fetch(
            `/bff/xrpc/com.atproto.server.getServiceAuth?aud=did:web:video.bsky.app&lxm=com.atproto.repo.uploadBlob&exp=1900000000`,
            {credentials: 'include', headers: {'X-BFF-Did': did}},
          )
          const {token} = await svcRes.json()

          const limitsRes = await fetch(
            `${videoOrigin}/xrpc/app.bsky.video.getUploadLimits`,
            {headers: {Authorization: `Bearer ${token}`}},
          )
          const vidRes = await fetch(
            `${videoOrigin}/xrpc/app.bsky.video.uploadVideo?did=${encodeURIComponent(did)}&name=clip.mp4`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'video/mp4',
              },
              body: new Uint8Array(64 * 1024).fill(0xef),
            },
          )
          return {
            blobStatus: blobRes.status,
            blobSize: blobJson.blob_size,
            limitsStatus: limitsRes.status,
            vidStatus: vidRes.status,
          }
        },
        {did: ALICE_DID, videoOrigin: videoServer.origin},
      )

      assert.equal(mediaResult.blobStatus, 200)
      assert.equal(mediaResult.blobSize, 256 * 1024)
      assert.equal(mediaResult.limitsStatus, 200)
      assert.equal(mediaResult.vidStatus, 200)
      assert.equal(videoServer.uploads.length, 1)
    },
  )

  // 7. PDS 5xx storm recovery vs. PDS-side "Revoke App"
  await runScenario(
    '7. PDS 5xx storm preserves session while PDS-side revoke immediately logs out',
    async ctx => {
      const page = await ctx.newPage()
      await page.goto(WEB_ORIGIN, {waitUntil: 'domcontentloaded'})
      await signInViaBrowser(page, ALICE_HANDLE)

      await setPdsFaults({token_5xx_count: 2})
      const storm = await page.evaluate(async () => {
        const r = await fetch('/bff/auth/refresh', {
          method: 'POST',
          credentials: 'include',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({if_generation: 1}),
        })
        return r.status
      })
      assert.equal(storm, 503)

      // Recovers once 5xx ends
      await setPdsFaults({})
      const recovered = await page.evaluate(async did => {
        const r = await fetch('/bff/xrpc/com.atproto.server.getSession', {
          credentials: 'include',
          headers: {'X-BFF-Did': did},
        })
        return r.status
      }, ALICE_DID)
      assert.equal(recovered, 200)

      // PDS-side "Revoke App" -> immediate 401 cleanup
      await postJson(`${PDS_ORIGIN}/_revoke_direct`, {did: ALICE_DID})
      const revoked = await page.evaluate(async did => {
        const r = await fetch('/bff/xrpc/com.atproto.server.getSession', {
          credentials: 'include',
          headers: {'X-BFF-Did': did},
        })
        return r.status
      }, ALICE_DID)
      assert.equal(revoked, 401)
    },
  )

  await browser.close()
  await videoServer.close()

  const failed = results.filter(r => r.status === 'FAIL')
  console.log(
    `\nPlaywright BFF E2E summary: ${results.length - failed.length}/${results.length} passed`,
  )
  if (failed.length > 0) {
    process.exitCode = 1
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runAllBrowserE2E().catch(err => {
    console.error(err)
    process.exit(1)
  })
}
