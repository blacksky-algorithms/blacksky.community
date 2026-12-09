import {spawn} from 'node:child_process'
import readline from 'node:readline'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '../..')
const simStackBin =
  process.env.SIM_STACK_BIN ??
  path.resolve(repoRoot, '../../infra/blacksky-bff/target/debug/sim-stack')

const mode = process.argv[2] ?? 'playwright'

async function main() {
  const child = spawn(simStackBin, [], {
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
  }

  process.exit(exitCode)
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
