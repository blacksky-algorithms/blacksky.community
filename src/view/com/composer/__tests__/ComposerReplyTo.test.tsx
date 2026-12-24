import {render} from '@testing-library/react-native'

import {type ComposerOptsPostRef} from '#/state/shell/composer'

jest.mock('@lingui/react', () => ({
  useLingui: () => ({_: (message: {message?: string}) => message.message}),
  Trans: ({message, id}: {message?: string; id: string}) => message ?? id,
}))
jest.mock('@lingui/core/macro', () => ({
  msg: (strings: TemplateStringsArray) => ({message: strings[0]}),
}))
jest.mock('expo-image', () => ({Image: () => null}))
jest.mock('#/alf', () => ({
  atoms: new Proxy({}, {get: () => ({})}),
  useTheme: () => ({
    atoms: {border_contrast_medium: {}, text_contrast_high: {}},
    palette: {contrast_600: '#666'},
  }),
  utils: {},
  web: () => ({}),
}))
jest.mock('#/lib/api/audience', () => ({
  // Only a record has an owner to name, as in the real module.
  audienceOwnerOf: (uri: string) =>
    uri.startsWith('at:space/') && uri.split('/').length > 4
      ? uri.split('/')[1]
      : undefined,
  isCloseFriendsUri: (uri: string) => uri.includes('/close-friends'),
}))
jest.mock('#/lib/strings/display-names', () => ({
  sanitizeDisplayName: (name: string) => name,
}))
jest.mock('#/lib/strings/handles', () => ({
  sanitizeHandle: (handle: string, prefix = '') => `${prefix}${handle}`,
}))
const mockProfileQuery = jest.fn()
jest.mock('#/state/queries/profile', () => ({
  useProfileQuery: (args: {did: string | undefined}) => mockProfileQuery(args),
}))
jest.mock('#/view/com/util/UserAvatar', () => ({
  PreviewableUserAvatar: () => null,
}))
jest.mock('#/components/AudienceBadge', () => {
  const {View} = require('react-native')
  return {
    AudienceBadge: (props: object) => (
      <View testID="audienceBadge" {...props} />
    ),
  }
})
jest.mock('#/components/Post/Embed', () => ({QuoteEmbed: () => null}))
jest.mock('#/components/ProfileBadges', () => ({ProfileBadges: () => null}))
jest.mock('#/components/Typography', () => {
  const {Text} = require('react-native')
  return {Text}
})
jest.mock('#/lexicons', () => ({
  // Every schema asked for is there; none of them matches.
  app: new Proxy({}, {get: (target, _key, self: unknown) => self ?? target}),
}))
jest.mock('#/types/bsky', () => ({isType: () => false}))
jest.mock('#/types/bsky/post', () => ({parseEmbed: jest.fn()}))

import {ComposerReplyTo} from '../ComposerReplyTo'

const MUTUALS = 'at:space/did:plc:alice/community.blacksky.audience/mutuals'
const CLOSE_FRIENDS =
  'at:space/did:plc:alice/community.blacksky.audience/close-friends'
const post = (
  overrides: Partial<ComposerOptsPostRef>,
): ComposerOptsPostRef => ({
  uri: 'at://did:plc:alice/app.bsky.feed.post/1',
  cid: 'bafy',
  text: 'hello',
  author: {did: 'did:plc:alice', handle: 'alice.test'},
  ...overrides,
})

describe('ComposerReplyTo', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockProfileQuery.mockReturnValue({data: undefined})
  })

  it('has no pill on a reply to a public post', () => {
    const view = render(<ComposerReplyTo replyTo={post({})} />)

    expect(view.queryByTestId('audienceBadge')).toBeNull()
    expect(view.queryByTestId('composerReplyToHandle')).toBeNull()
    expect(mockProfileQuery).toHaveBeenCalledWith({did: undefined})
  })

  it('names the audience of the post replied to, with its owner’s handle', () => {
    const view = render(
      <ComposerReplyTo
        replyTo={post({
          uri: `${MUTUALS}/did:plc:alice/app.bsky.feed.post/1`,
        })}
      />,
    )

    expect(view.getByTestId('audienceBadge').props).toMatchObject({
      isReply: true,
      isCloseFriends: false,
      ownerHandle: 'alice.test',
    })
    expect(view.getByTestId('composerReplyToHandle').props.children).toBe(
      '@alice.test',
    )
    // The author's handle is at hand, so nobody is looked up.
    expect(mockProfileQuery).toHaveBeenCalledWith({did: undefined})
  })

  it('knows a space for close friends', () => {
    const view = render(
      <ComposerReplyTo
        replyTo={post({
          uri: `${CLOSE_FRIENDS}/did:plc:alice/app.bsky.feed.post/1`,
        })}
      />,
    )

    expect(view.getByTestId('audienceBadge').props.isCloseFriends).toBe(true)
  })

  it('looks up the owner when the post replied to is someone else’s reply', () => {
    mockProfileQuery.mockReturnValue({data: {handle: 'alice.test'}})
    const view = render(
      <ComposerReplyTo
        replyTo={post({
          uri: `${MUTUALS}/did:plc:bob/app.bsky.feed.post/2`,
          author: {did: 'did:plc:bob', handle: 'bob.test'},
        })}
      />,
    )

    expect(mockProfileQuery).toHaveBeenCalledWith({did: 'did:plc:alice'})
    expect(view.getByTestId('audienceBadge').props.ownerHandle).toBe(
      'alice.test',
    )
  })

  it('shows the pill before the owner is known', () => {
    const view = render(
      <ComposerReplyTo
        replyTo={post({
          uri: `${MUTUALS}/did:plc:bob/app.bsky.feed.post/2`,
          author: {did: 'did:plc:bob', handle: 'bob.test'},
        })}
      />,
    )

    expect(view.getByTestId('audienceBadge').props.ownerHandle).toBeUndefined()
  })
})
