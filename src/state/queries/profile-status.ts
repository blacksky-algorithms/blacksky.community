import {type DidString} from '@atproto/syntax'
import {useQuery} from '@tanstack/react-query'

import {isXrpcError} from '#/lib/xrpc-error'
import {STALE} from '#/state/queries'
import {createQueryKey} from '#/state/queries/util'
import {useAppviewClient, useSession} from '#/state/session'
import {
  BLACKSKY_LABELER,
  BLUESKY_MOD_LABELER,
  SUSPEND_LABEL_VALUES,
} from '#/state/session/additional-moderation-authorities'
import {app, com} from '#/lexicons'

export const BLUESKY_MOD_DID = BLUESKY_MOD_LABELER
export const BLUESKY_MOD_EMAIL = 'moderation@blueskyweb.xyz'

export const BLACKSKY_MOD_DID = BLACKSKY_LABELER
export const BLACKSKY_MOD_APPEAL_URL =
  'https://blackskyweb.xyz/about/support/moderation-appeal/'

export type ProfileErrorKind =
  'deactivated' | 'suspendedOrTakedown' | 'notFound' | 'unknown'

const KNOWN_MOD_DIDS = [BLUESKY_MOD_DID, BLACKSKY_MOD_DID]

export function classifyProfileError(error: unknown): ProfileErrorKind {
  if (!error) return 'unknown'

  let code: string | undefined
  let msg = ''
  if (isXrpcError(error)) {
    code = error.error
    msg = (error.message || '').toLowerCase()
  } else if (error instanceof Error) {
    msg = error.message.toLowerCase()
  } else {
    msg = String(error).toLowerCase()
  }

  if (code === 'AccountDeactivated' || msg.includes('deactivated')) {
    return 'deactivated'
  }
  if (
    code === 'AccountTakedown' ||
    code === 'AccountSuspended' ||
    msg.includes('suspended') ||
    msg.includes('taken down')
  ) {
    return 'suspendedOrTakedown'
  }
  if (
    code === 'ActorNotFound' ||
    msg.includes('not found') ||
    msg.includes('could not find') ||
    msg.includes('could not locate') ||
    msg.includes('unable to resolve handle')
  ) {
    return 'notFound'
  }
  return 'unknown'
}

export type ProfileStatusSource = {
  src: string
  uri: string
  val: string
  handle: string
  email: string
  appealUrl?: string
}

export const RQKEY_STATUS_SOURCE = (did: string) => [
  'profile-status-source',
  did,
]

export function useProfileStatusSource(
  did: string | undefined,
  {
    enabled = true,
    retryOnError = false,
  }: {
    enabled?: boolean
    retryOnError?: boolean
  } = {},
) {
  const client = useAppviewClient()
  return useQuery<ProfileStatusSource | null>({
    queryKey: RQKEY_STATUS_SOURCE(did ?? ''),
    staleTime: STALE.MINUTES.FIVE,
    retry: false,
    enabled: !!did && enabled,
    refetchInterval: query =>
      retryOnError && query.state.status === 'error'
        ? STALE.SECONDS.THIRTY
        : false,
    queryFn: async () => {
      if (!did) return null

      const labelsRes = await client.call(com.atproto.label.queryLabels, {
        uriPatterns: [did],
        sources: KNOWN_MOD_DIDS as DidString[],
      })

      const suspensions = labelsRes.labels.filter(
        l => !l.neg && SUSPEND_LABEL_VALUES.has(l.val),
      )
      const label =
        suspensions.find(l => l.src === BLACKSKY_MOD_DID) ?? suspensions[0]
      if (!label) return null

      const src = label.src
      let email = ''
      let appealUrl: string | undefined
      if (src === BLACKSKY_MOD_DID) {
        appealUrl = BLACKSKY_MOD_APPEAL_URL
      } else if (src === BLUESKY_MOD_DID) {
        email = BLUESKY_MOD_EMAIL
      }

      let handle: string = src
      try {
        const profileRes = await client.call(app.bsky.actor.getProfile, {
          actor: src,
        })
        handle = profileRes.handle || src
      } catch {
        // Best-effort: fall back to the DID if the labeler profile can't be
        // resolved on our AppView.
      }

      return {src, uri: label.uri, val: label.val, handle, email, appealUrl}
    },
  })
}

export type AccountSuspension = {
  /** Absent for Blacksky's own AppView takedown, which carries no label. */
  label?: {src: string; uri: string; val: string}
  isSourceUnknown?: boolean
}

/**
 * The AppView refuses the account's own profile when a moderation authority it
 * redacts for has suspended the account, even though the PDS session is fine.
 */
export function useAccountSuspension(): AccountSuspension | undefined {
  const {currentAccount} = useSession()
  const client = useAppviewClient()
  const did = currentAccount && !currentAccount.status ? currentAccount.did : ''
  const {data: isSuspended = false} = useQuery({
    queryKey: createQueryKey('account-suspended', {did}),
    enabled: !!did,
    staleTime: STALE.MINUTES.ONE,
    queryFn: () =>
      client.call(app.bsky.actor.getProfile, {actor: did as DidString}).then(
        () => false,
        (e: unknown) => classifyProfileError(e) === 'suspendedOrTakedown',
      ),
  })
  const {
    data: source,
    isLoading,
    isError,
  } = useProfileStatusSource(did, {enabled: isSuspended, retryOnError: true})
  if (!isSuspended || isLoading) return undefined
  if (isError) return {isSourceUnknown: true}
  return {
    label: source
      ? {src: source.src, uri: source.uri, val: source.val}
      : undefined,
  }
}
