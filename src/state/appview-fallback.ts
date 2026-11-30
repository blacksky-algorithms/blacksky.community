import {useSyncExternalStore} from 'react'
import {type Service} from '@atproto/lex'
import {isValidDid} from '@atproto/syntax'
import {type QueryClient} from '@tanstack/react-query'

import {
  BLUESKY_FALLBACK_PROXY_HEADER,
  BLUESKY_PROXY_HEADER,
  HOME_PROXY_HEADER,
} from '#/lib/constants'
import {logger} from '#/logger'
import {metrics} from '#/analytics/metrics'

export type FallbackMode = 'auto' | 'force-fallback' | 'force-primary'

let active = false
let activeTarget: Service = BLUESKY_FALLBACK_PROXY_HEADER
const listeners = new Set<() => void>()

export function isFallbackActive(): boolean {
  return active
}

export function fallbackTargetHeader(flagValue: unknown): Service {
  return typeof flagValue === 'string' && isValidDid(flagValue)
    ? `${flagValue}#bsky_appview`
    : BLUESKY_FALLBACK_PROXY_HEADER
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

// Pagination cursors are appview-specific: a cached page from one appview
// must never be continued against the other, hence the cache reset on flip
// and on a target change while active.
// Appview clients read the target as each request goes out, so setting it here
// is enough to move every live client.
export function setFallbackActive(
  next: boolean,
  queryClient: QueryClient,
  trigger: FallbackMode = 'auto',
  target: Service = BLUESKY_FALLBACK_PROXY_HEADER,
): void {
  if (next === active && (!next || target === activeTarget)) return
  active = next
  activeTarget = target
  BLUESKY_PROXY_HEADER.set(next ? target : HOME_PROXY_HEADER)
  void queryClient.resetQueries()
  const change = {active: next, trigger, target: next ? target : undefined}
  logger.info('appview fallback changed', change)
  metrics.track('appviewFallback:changed', change)
  listeners.forEach(fn => fn())
}

export function useAppviewFallback(): boolean {
  return useSyncExternalStore(subscribe, isFallbackActive, isFallbackActive)
}
