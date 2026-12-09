import {spawn} from 'node:child_process'
import http from 'node:http'
import net from 'node:net'
import readline from 'node:readline'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '../..')
const simStackBin =
  process.env.SIM_STACK_BIN ??
  path.resolve(repoRoot, '../../infra/blacksky-bff/target/debug/sim-stack')

const mode = process.argv[2] ?? 'playwright'

function pickFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.listen(0, '127.0.0.1', () => {
      const {port} = srv.address()
      srv.close(() => resolve(port))
    })
    srv.on('error', reject)
  })
}

async function waitForHttpOk(url, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const ok = await new Promise(resolve => {
      const req = http.get(url, res => {
        res.resume()
        resolve(res.statusCode === 200)
      })
      req.on('error', () => resolve(false))
      req.setTimeout(3000, () => {
        req.destroy()
        resolve(false)
      })
    })
    if (ok) return
    await new Promise(r => setTimeout(r, 500))
  }
  throw new Error(`Timed out waiting for ${url}`)
}

async function main() {
  let metroChild = null
  const simEnv = {...process.env}

  if (mode === 'react-faults') {
    const metroPort = await pickFreePort()
    metroChild = spawn(
      'pnpm',
      ['exec', 'expo', 'start', '--web', '--port', String(metroPort)],
      {
        cwd: repoRoot,
        env: {
          ...process.env,
          EXPO_PUBLIC_BFF_OAUTH_ENABLED: '1',
          CI: '1',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )
    await waitForHttpOk(`http://127.0.0.1:${metroPort}/`, 90_000)
    // Pre-warm the Metro web bundle once so the first Playwright scenario doesn't time out compiling.
    await waitForHttpOk(
      `http://127.0.0.1:${metroPort}/index.web.ts.bundle?platform=web&dev=true&hot=false&lazy=true&transform.engine=hermes&transform.routerRoot=app&unstable_transformProfile=hermes-stable`,
      120_000,
    ).catch(() => {})
    simEnv.SIM_WEB_UPSTREAM = `http://127.0.0.1:${metroPort}`
  }

  const child = spawn(simStackBin, [], {
    env: simEnv,
    stdio: ['ignore', 'pipe', 'inherit'],
  })

  const rl = readline.createInterface({input: child.stdout})
  const ready = await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('Timed out waiting for sim-stack readiness line')),
      30_000,
    )
    child.once('exit', code => {
      clearTimeout(timer)
      reject(new Error(`sim-stack exited early with code ${code}`))
    })
    rl.on('line', line => {
      const trimmed = line.trim()
      if (!trimmed.startsWith('{')) return
      try {
        const parsed = JSON.parse(trimmed)
        if (parsed.web_origin && parsed.pds_origin) {
          clearTimeout(timer)
          resolve(parsed)
        }
      } catch {}
    })
  })

  let exitCode = 0
  try {
    const env = {
      ...process.env,
      BFF_E2E_WEB_ORIGIN: ready.web_origin,
      BFF_E2E_PDS_ORIGIN: ready.pds_origin,
      BFF_E2E_PG_FAULT_ORIGIN: ready.pg_fault_origin,
      BFF_LIVE_ORIGIN: ready.bff_origin,
      SIM_PDS_ORIGIN: ready.pds_origin,
    }

    const pythonPlaywright = '/opt/homebrew/opt/python@3.11/bin/python3.11'
    const [cmd, args] =
      mode === 'jest-live'
        ? [
            path.join(repoRoot, 'node_modules/.bin/jest'),
            [
              '--watchman=false',
              'src/state/session/__tests__/bff-live-contract-test.ts',
            ],
          ]
        : mode === 'react-faults'
          ? [pythonPlaywright, [path.join(__dirname, 'bff_react_fault_e2e.py')]]
          : mode === 'playwright-py' || mode === 'playwright'
            ? [pythonPlaywright, [path.join(__dirname, 'bff_oauth_e2e.py')]]
            : ['node', [path.join(__dirname, 'bff-oauth.spec.mjs')]]

    exitCode = await new Promise((resolve, reject) => {
      const runner = spawn(cmd, args, {
        cwd: repoRoot,
        env: {...env, NODE_ENV: 'test'},
        stdio: 'inherit',
      })
      runner.once('error', reject)
      runner.once('exit', code => resolve(code ?? 1))
    })
  } finally {
    rl.close()
    child.kill('SIGTERM')
    await new Promise(resolve => {
      const t = setTimeout(() => {
        child.kill('SIGKILL')
        resolve()
      }, 5000)
      child.once('exit', () => {
        clearTimeout(t)
        resolve()
      })
    })
    if (metroChild) {
      metroChild.kill('SIGTERM')
      await new Promise(resolve => {
        const t = setTimeout(() => {
          metroChild.kill('SIGKILL')
          resolve()
        }, 3000)
        metroChild.once('exit', () => {
          clearTimeout(t)
          resolve()
        })
      })
    }
  }

  process.exit(exitCode)
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
