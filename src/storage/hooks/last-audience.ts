import {useSession} from '#/state/session'
import {account, useStorage} from '#/storage'
import {type Account} from '#/storage/schema'

export type LastAudience = NonNullable<Account['lastAudience']>

/** Who the signed-in account last chose to post to. Public until they choose. */
export function useLastAudience() {
  const {currentAccount} = useSession()
  const [lastAudience = 'public', setLastAudience] = useStorage(account, [
    currentAccount?.did ?? 'pwi',
    'lastAudience',
  ])

  return [lastAudience, setLastAudience] as const
}
