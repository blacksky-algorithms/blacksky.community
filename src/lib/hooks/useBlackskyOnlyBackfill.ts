import {useEffect} from 'react'

import {hasBlackskySpaceScope} from '#/lib/api/blacksky-only'
import {backfillLegacyPosts} from '#/lib/api/blacksky-only-backfill'
import {logger} from '#/logger'
import {useCommunityMembership} from '#/state/queries/community-membership'
import {useAppviewClient, usePdsClient, useSession} from '#/state/session'
import {Features, features} from '#/analytics/features'

/**
 * Copies the signed-in account's legacy Blacksky Only posts into the Blacksky
 * space once per session, which covers both the session right after
 * re-authorizing and resuming an unfinished copy on a later launch.
 */
export function useBlackskyOnlyBackfill() {
  const {currentAccount} = useSession()
  const appviewClient = useAppviewClient()
  const pdsClient = usePdsClient()
  const {data: isMember = false} = useCommunityMembership()
  const did = currentAccount?.did
  const enabled =
    isMember &&
    features.isOn(Features.BlackskyOnlyMigration) &&
    hasBlackskySpaceScope(currentAccount)

  useEffect(() => {
    if (!did || !enabled) return
    backfillLegacyPosts({appviewClient, pdsClient, did}).then(
      result => logger.info('blacksky-only backfill', {result}),
      (e: unknown) =>
        logger.warn('blacksky-only backfill failed', {
          safeMessage: e instanceof Error ? e.message : String(e),
        }),
    )
  }, [did, enabled, appviewClient, pdsClient])
}
