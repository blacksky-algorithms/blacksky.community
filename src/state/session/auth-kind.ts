import {type SessionAccount} from './types'

export type OAuthKind = 'oauth' | 'bff'

export function getOAuthKind(
  account: Pick<SessionAccount, 'authKind' | 'isOauthSession'> | undefined,
): OAuthKind | undefined {
  if (!account) return undefined
  if (account.authKind) return account.authKind
  if (account.isOauthSession) return 'oauth'
  return undefined
}

export function isOAuthAccount(
  account: Pick<SessionAccount, 'authKind' | 'isOauthSession'> | undefined,
): boolean {
  return getOAuthKind(account) !== undefined
}

export function clearOAuthKind(account: SessionAccount): SessionAccount {
  if (account.authKind === undefined && account.isOauthSession === undefined) {
    return account
  }
  const {authKind: _authKind, isOauthSession: _oauth, ...rest} = account
  return rest
}
