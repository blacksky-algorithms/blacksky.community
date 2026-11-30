import {useSyncExternalStore} from 'react'
import {type Service} from '@atproto/lex'
import {isValidDid} from '@atproto/syntax'
import {type QueryClient} from '@tanstack/react-query'

import {BLUESKY_PROXY_HEADER, HOME_PROXY_HEADER} from '#/lib/constants'
import {logger} from '#/logger'
import {metrics} from '#/analytics/metrics'

let target: Service | null = null
const listeners = new Set<() => void>()

export function isFallbackActive(): boolean {
  return target !== null
}

export function fallbackTargetHeader(flagValue: unknown): Service | null {
  if (typeof flagValue !== 'string' || !isValidDid(flagValue)) return null
  const header: Service = `${flagValue}#bsky_appview`
  return header === HOME_PROXY_HEADER ? null : header
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

// Pagination cursors are appview-specific: a cached page from one appview
// must never be continued against another, hence the cache reset on change.
// Appview clients read the target as each request goes out, so setting it here
// is enough to move every live client.
export function setFallbackTarget(
  next: Service | null,
  queryClient: QueryClient,
): void {
  if (next === target) return
  target = next
  BLUESKY_PROXY_HEADER.set(next ?? HOME_PROXY_HEADER)
  void queryClient.resetQueries()
  const change = {active: next !== null, target: next ?? undefined}
  logger.info('appview fallback changed', change)
  metrics.track('appviewFallback:changed', change)
  listeners.forEach(fn => fn())
}

export function useAppviewFallback(): boolean {
  return useSyncExternalStore(subscribe, isFallbackActive, isFallbackActive)
}
