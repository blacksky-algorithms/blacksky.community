// The repo-wide stub of this module cannot encode a blob reference.
jest.unmock('multiformats/cid')

import {type Client} from '@atproto/lex'
import {describe, expect, it, jest} from '@jest/globals'

import {
  assertBlackskySpaceWrite,
  BLACKSKY_SPACE_URI,
  type BlackskyOnlyAccessError,
  deleteLegacyBlackskyOnlyPost,
  hasBlackskySpaceScope,
  isRepostableUri,
  needsBlackskySpaceReauth,
} from '#/lib/api/blacksky-only'
import {BLACKSKY_COMMUNITY_DID} from '#/lib/constants'
import {OAUTH_SCOPE} from '#/state/session/oauth-config'

const LEGACY_SCOPE =
  'atproto transition:generic transition:email transition:chat.bsky'
const oauth = (scope: string) => ({isOauthSession: true, oauthScope: scope})

describe('OAuth scope', () => {
  it('requests the Blacksky space with its declared default collections', () => {
    const spaceScopes = OAUTH_SCOPE.split(' ').filter(s =>
      s.startsWith('space:'),
    )
    expect(spaceScopes).toEqual(['space:community.blacksky.feed?authority=*'])
    expect(OAUTH_SCOPE).not.toContain('collection=')
  })

  it('is granted by the scope it requests', () => {
    expect(hasBlackskySpaceScope(oauth(OAUTH_SCOPE))).toBe(true)
  })
})

describe('hasBlackskySpaceScope', () => {
  it.each([
    'space:community.blacksky.feed?authority=*',
    `space:community.blacksky.feed?authority=${BLACKSKY_COMMUNITY_DID}`,
    'space:community.blacksky.feed?authority=*&collection=app.bsky.feed.like&collection=app.bsky.feed.post',
    'space:community.blacksky.feed?authority=*&collection=*',
    'space:community.blacksky.feed?authority=*&skey=blacksky',
    'space:community.blacksky.feed?authority=*&skey=*',
    'space:community.blacksky.feed?authority=*&action=read&action=create&action=delete',
    'space:community.blacksky.feed?authority=*&action=read_self&action=create&action=delete',
  ])('accepts %s', scope => {
    expect(hasBlackskySpaceScope(oauth(`${LEGACY_SCOPE} ${scope}`))).toBe(true)
  })

  it.each([
    ['transition:generic only', LEGACY_SCOPE],
    ['another space type', 'space:community.blacksky.private?authority=*'],
    ['self authority', 'space:community.blacksky.feed'],
    ['another authority', 'space:community.blacksky.feed?authority=did:plc:x'],
    [
      'no post collection',
      'space:community.blacksky.feed?authority=*&collection=app.bsky.feed.like',
    ],
    ['read only', 'space:community.blacksky.feed?authority=*&action=read'],
    ['another skey', 'space:community.blacksky.feed?authority=*&skey=other'],
    [
      'a repeated authority',
      'space:community.blacksky.feed?authority=*&authority=did:plc:other',
    ],
    [
      'a repeated skey',
      'space:community.blacksky.feed?authority=*&skey=blacksky&skey=other',
    ],
    [
      'no delete',
      'space:community.blacksky.feed?authority=*&action=read&action=create',
    ],
    [
      'no read',
      'space:community.blacksky.feed?authority=*&action=create&action=delete',
    ],
  ])('rejects %s', (_, scope) => {
    expect(hasBlackskySpaceScope(oauth(scope))).toBe(false)
  })

  it('rejects an app-password session and a missing scope', () => {
    expect(
      hasBlackskySpaceScope({
        isOauthSession: false,
        oauthScope: OAUTH_SCOPE,
      }),
    ).toBe(false)
    expect(hasBlackskySpaceScope({isOauthSession: true})).toBe(false)
    expect(hasBlackskySpaceScope(undefined)).toBe(false)
  })
})

describe('assertBlackskySpaceWrite', () => {
  const reasonOf = (
    account?: Parameters<typeof assertBlackskySpaceWrite>[0],
  ) => {
    try {
      assertBlackskySpaceWrite(account)
      return null
    } catch (e) {
      return (e as BlackskyOnlyAccessError).reason
    }
  }

  it('asks a legacy OAuth session to re-authorize', () => {
    expect(reasonOf(oauth(LEGACY_SCOPE))).toBe('reauth')
  })

  it('dead-ends an app-password session', () => {
    expect(reasonOf({isOauthSession: false})).toBe('appPassword')
  })

  it('lets a re-authorized session through', () => {
    expect(reasonOf(oauth(OAUTH_SCOPE))).toBeNull()
  })
})

describe('deleteLegacyBlackskyOnlyPost', () => {
  const URI = 'at://did:plc:me/community.blacksky.feed.post/3legacy'

  function clientWith(spaceResponse: {status: number; body?: unknown}) {
    const repoDeletes: unknown[] = []
    const requests: {path: string; body: Record<string, unknown>}[] = []
    const fetchHandler = jest.fn((path: string, init: RequestInit) => {
      requests.push({
        path,
        body: JSON.parse(
          typeof init.body === 'string' ? init.body : '{}',
        ) as Record<string, unknown>,
      })
      const res = path.includes('com.atproto.space.deleteRecord')
        ? spaceResponse
        : {status: 200, body: {}}
      return Promise.resolve({
        ok: res.status < 400,
        status: res.status,
        json: () => Promise.resolve(res.body ?? {}),
      } as unknown as Response)
    })
    const client = {
      did: 'did:plc:me',
      agent: {fetchHandler},
      xrpcDefaults: {},
      labelers: [],
      call: (_method: unknown, input: unknown) => {
        repoDeletes.push(input)
        return Promise.resolve({})
      },
    } as unknown as Client
    return {client, repoDeletes, requests}
  }

  const spaceDeletes = (requests: {path: string; body: unknown}[]) =>
    requests.filter(r => r.path.includes('com.atproto.space.deleteRecord'))

  it('deletes the stub, the AppView row and the space copy by rkey', async () => {
    const {client, repoDeletes, requests} = clientWith({status: 200})

    await deleteLegacyBlackskyOnlyPost(client, URI, oauth(OAUTH_SCOPE))

    expect(repoDeletes).toEqual([
      {
        repo: 'did:plc:me',
        collection: 'community.blacksky.feed.post',
        rkey: '3legacy',
      },
    ])
    expect(
      requests.some(r => r.path.includes('community.blacksky.feed.deletePost')),
    ).toBe(true)
    expect(spaceDeletes(requests).map(r => r.body)).toEqual([
      {
        space: BLACKSKY_SPACE_URI,
        repo: 'did:plc:me',
        collection: 'app.bsky.feed.post',
        rkey: '3legacy',
      },
    ])
  })

  it.each([
    ['RecordNotFound', {status: 400, body: {error: 'RecordNotFound'}}],
    ['a PDS without spaces', {status: 404}],
  ])('treats %s on the space copy as done', async (_, response) => {
    const {client} = clientWith(response)
    await expect(
      deleteLegacyBlackskyOnlyPost(client, URI, oauth(OAUTH_SCOPE)),
    ).resolves.toBeUndefined()
  })

  it('surfaces any other space failure so the delete can be retried', async () => {
    const {client} = clientWith({status: 500, body: {error: 'InternalError'}})
    await expect(
      deleteLegacyBlackskyOnlyPost(client, URI, oauth(OAUTH_SCOPE)),
    ).rejects.toThrow('InternalError')
  })

  it('leaves the space alone for a session that cannot reach it', async () => {
    const {client, requests} = clientWith({status: 200})
    await deleteLegacyBlackskyOnlyPost(client, URI, oauth(LEGACY_SCOPE))
    expect(spaceDeletes(requests)).toEqual([])
  })
})

describe('isRepostableUri', () => {
  it.each([
    ['a public post', 'at://did:plc:a/app.bsky.feed.post/3k', true],
    ['a legacy stub', 'at://did:plc:a/community.blacksky.feed.post/3k', true],
    [
      'a Blacksky space post',
      `${BLACKSKY_SPACE_URI}/did:plc:a/app.bsky.feed.post/3k`,
      true,
    ],
    [
      'another space’s post',
      'at:space/did:plc:c/community.blacksky.feed/main/did:plc:a/app.bsky.feed.post/3k',
      false,
    ],
  ])('%s: %s', (_n, uri, expected) => {
    expect(isRepostableUri(uri)).toBe(expected)
  })
})

describe('needsBlackskySpaceReauth', () => {
  it('refuses to resume an old-scope OAuth session once migrated', () => {
    expect(needsBlackskySpaceReauth(oauth(LEGACY_SCOPE), true)).toBe(true)
  })

  it('refuses to resume an OAuth session saved before scopes were kept', () => {
    expect(needsBlackskySpaceReauth({isOauthSession: true}, true)).toBe(true)
  })

  it.each([
    ['a session that already holds the space scope', oauth(OAUTH_SCOPE), true],
    ['an app-password session', {isOauthSession: false}, true],
    ['an old-scope session before the migration', oauth(LEGACY_SCOPE), false],
  ])('resumes %s', (_n, account, migrated) => {
    expect(needsBlackskySpaceReauth(account, migrated)).toBe(false)
  })
})
