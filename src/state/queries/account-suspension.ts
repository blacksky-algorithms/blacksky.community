import {useState} from 'react'

import {useProfileQuery} from '#/state/queries/profile'
import {
  classifyProfileError,
  useProfileStatusSource,
} from '#/state/queries/profile-status'
import {useSession} from '#/state/session'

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
  const did = currentAccount && !currentAccount.status ? currentAccount.did : ''
  const {error, isFetching} = useProfileQuery({did: did || undefined})
  const isSuspendedNow =
    !!error && classifyProfileError(error) === 'suspendedOrTakedown'
  // A refetch clears the error of a query that never loaded data, so hold the last settled answer meanwhile.
  const [settled, setSettled] = useState(false)
  if (!isFetching && settled !== isSuspendedNow) setSettled(isSuspendedNow)
  const isSuspended = isFetching ? settled : isSuspendedNow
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
