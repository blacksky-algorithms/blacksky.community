import {RichText} from '@bsky/sdk/richtext'

import {type LinkResolvers} from '#/lib/api/resolve'
import {
  type ComposerState,
  type ThreadDraft,
} from '#/view/com/composer/state/composer'
import {type app} from '#/lexicons'
import {composerStateToDraft, readDraftAudience} from '../api'

jest.mock('../storage', () => ({}))
jest.mock('../logger', () => ({logger: {debug: jest.fn()}}))
jest.mock('#/lib/media/manip', () => ({getImageDim: jest.fn()}))
jest.mock('#/lib/media/video/util', () => ({mimeToExt: jest.fn()}))
jest.mock('#/lib/deviceName', () => ({getDeviceName: () => 'Test device'}))
jest.mock('#/analytics/identifiers', () => ({getDeviceId: () => 'device-1'}))
jest.mock('#/lib/api/resolve', () => ({resolveLink: jest.fn()}))
jest.mock('#/state/queries/threadgate/util', () => ({
  threadgateAllowUISettingToAllowRecordValue: jest.fn(),
}))
jest.mock('#/state/gallery', () => ({}))
jest.mock('#/view/com/composer/state/composer', () => ({}))

async function savedDraft(audience: Partial<ThreadDraft>) {
  const {draft} = await composerStateToDraft(
    {} as LinkResolvers,
    {
      thread: {
        posts: [
          {
            id: 'p',
            richtext: new RichText({text: 'hi'}),
            labels: [],
            embed: {},
          },
        ],
        postgate: {},
        threadgate: [],
        blackskyOnly: false,
        ...audience,
      },
    } as unknown as ComposerState,
  )
  return JSON.parse(JSON.stringify(draft)) as app.bsky.draft.defs.Draft
}

describe('draft audience', () => {
  it('keeps mutuals', async () => {
    const draft = await savedDraft({mutuals: true})

    expect(draft).toHaveProperty('communityBlackskyAudience', {
      type: 'mutuals',
    })
    expect(readDraftAudience(draft)).toEqual({
      mutuals: true,
      closeFriends: false,
    })
  })

  it('keeps close friends', async () => {
    const draft = await savedDraft({closeFriends: true})

    expect(draft).toHaveProperty('communityBlackskyAudience', {
      type: 'close-friends',
    })
    expect(readDraftAudience(draft)).toEqual({
      mutuals: false,
      closeFriends: true,
    })
  })

  it.each<[string, Partial<ThreadDraft>]>([
    ['a public draft', {}],
    ['a Blacksky Only draft', {blackskyOnly: true}],
    [
      'a community feed draft',
      {communityFeedUri: 'at://did:plc:c/app.bsky.feed.generator/main'},
    ],
  ])('saves %s as it was saved before', async (_, audience) => {
    const draft = await savedDraft(audience)

    expect(draft).not.toHaveProperty('communityBlackskyAudience')
    expect(readDraftAudience(draft)).toEqual({
      mutuals: false,
      closeFriends: false,
    })
  })

  it.each([
    null,
    'mutuals',
    {type: 'closeFriends'},
    {type: 'blacksky'},
    {type: 'space', uri: 'at:space/did:plc:c/community.blacksky.feed/private'},
    {},
  ])('never reads the unknown audience %p as public', saved => {
    const draft = {posts: [], communityBlackskyAudience: saved}
    expect(readDraftAudience(draft as never)).toBeNull()
  })
})
