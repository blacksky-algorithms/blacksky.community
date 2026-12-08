export const OAUTH_BASE_URL: string =
  process.env.EXPO_PUBLIC_OAUTH_BASE_URL || 'https://blacksky.community'

export const OAUTH_CLIENT_NAME: string =
  process.env.EXPO_PUBLIC_OAUTH_CLIENT_NAME || 'Blacksky Community'

// A local stack can sign in with an older scope set to exercise re-auth.
export const OAUTH_SCOPE: string =
  (__DEV__ && process.env.EXPO_PUBLIC_OAUTH_SCOPE) ||
  'atproto transition:generic transition:email transition:chat.bsky identity:handle account:email?action=manage account:status?action=manage space:community.blacksky.feed?authority=*'
