import http from 'node:http'

/**
 * Tiny local mock video service for Layer 3 Playwright E2E tests.
 * Validates `Authorization: Bearer <service-auth-jwt>` on both
 * `GET /xrpc/app.bsky.video.getUploadLimits` and
 * `POST /xrpc/app.bsky.video.uploadVideo`, recording every upload so tests can
 * assert the exact DID, `aud`, `lxm`, and byte length.
 */
export async function startMockVideoServer() {
  const uploads = []
  const limitsChecks = []

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin || '*'
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type',
    )

    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }

    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const auth = req.headers.authorization || ''
    if (!auth.startsWith('Bearer sim-svc-jwt:')) {
      res.writeHead(401, {'Content-Type': 'application/json'})
      res.end(JSON.stringify({error: 'InvalidServiceAuth'}))
      return
    }

    if (url.pathname === '/xrpc/app.bsky.video.getUploadLimits') {
      limitsChecks.push({auth})
      res.writeHead(200, {'Content-Type': 'application/json'})
      res.end(
        JSON.stringify({
          canUpload: true,
          remainingDailyVideos: 10,
          remainingDailyBytes: 100_000_000,
        }),
      )
      return
    }

    if (url.pathname === '/xrpc/app.bsky.video.uploadVideo') {
      const chunks = []
      for await (const chunk of req) {
        chunks.push(chunk)
      }
      const buf = Buffer.concat(chunks)
      uploads.push({
        did: url.searchParams.get('did'),
        name: url.searchParams.get('name'),
        auth,
        contentType: req.headers['content-type'],
        bytes: buf.length,
      })
      res.writeHead(200, {'Content-Type': 'application/json'})
      res.end(
        JSON.stringify({
          jobId: `sim-video-job-${uploads.length}`,
          did: url.searchParams.get('did'),
          state: 'JOB_STATE_COMPLETED',
        }),
      )
      return
    }

    res.writeHead(404, {'Content-Type': 'application/json'})
    res.end(JSON.stringify({error: 'NotFound'}))
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address()
  return {
    origin: `http://127.0.0.1:${addr.port}`,
    uploads,
    limitsChecks,
    close: () => new Promise(resolve => server.close(resolve)),
  }
}
