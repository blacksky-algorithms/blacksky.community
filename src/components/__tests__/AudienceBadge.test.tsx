import {fireEvent, render} from '@testing-library/react-native'

jest.mock('@lingui/react', () => ({
  useLingui: () => ({
    _: (
      message: {message?: string; values?: Record<string, string>} | string,
    ) =>
      typeof message === 'string'
        ? message
        : message.message?.replace(
            /{(\w+)}/g,
            (_, key: string) => message.values?.[key] ?? '',
          ),
  }),
  Trans: ({id, message}: {id: string; message?: string}) => message ?? id,
}))
jest.mock('#/alf', () => ({
  atoms: new Proxy({}, {get: () => ({})}),
  useTheme: () => ({
    atoms: {text_contrast_high: {}},
    palette: {primary_500: '#000', contrast_500: '#000'},
  }),
}))
jest.mock('#/lib/api/audience', () => ({
  audienceOwnerOf: (uri: string) =>
    uri.startsWith('at:space/') ? uri.split('/')[1] : undefined,
  isLimitedView: (post: {viewer?: {limitedView?: boolean}}) =>
    !!post.viewer?.limitedView,
  isCloseFriendsUri: (uri: string) => uri.includes('/close-friends/'),
}))
jest.mock('#/lib/strings/handles', () => ({
  sanitizeHandle: (handle: string, prefix = '') => `${prefix}${handle}`,
}))
jest.mock('#/components/icons/Chevron', () => ({
  ChevronBottom_Stroke2_Corner0_Rounded: () => null,
}))
jest.mock('#/components/icons/Group', () => ({
  Group3_Stroke2_Corner0_Rounded: () => null,
}))
jest.mock('#/components/icons/Handshake', () => ({
  Handshake_Stroke2_Corner2_Rounded: () => null,
}))
jest.mock('#/components/icons/Heart2', () => ({
  Heart2_Filled_Stroke2_Corner0_Rounded: () => null,
}))
jest.mock('#/components/Typography', () => {
  const {Text} = require('react-native')
  return {Text}
})
jest.mock('#/components/Tooltip', () => {
  const {Text, View} = require('react-native')
  return {
    Outer: ({children}: {children: React.ReactNode}) => <View>{children}</View>,
    Target: ({children}: {children: React.ReactNode}) => children,
    Content: ({children}: {children: React.ReactNode}) => (
      <View>{children}</View>
    ),
    BubbleText: ({children}: {children: React.ReactNode}) => (
      <Text>{children}</Text>
    ),
  }
})

import {AudienceBadge, AudienceIndicator, audienceOf} from '../AudienceBadge'

describe('AudienceBadge', () => {
  it.each([
    [{ownerHandle: 'alice.test'}, 'Mutuals of @alice.test can see this post'],
    [
      {ownerHandle: 'alice.test', isReply: true},
      'Mutuals of @alice.test can see this reply',
    ],
    [{}, 'Mutuals of the author can see this post'],
    [{isReply: true}, 'Mutuals of the original poster can see this reply'],
  ])('says who can see it: %j', (props, note) => {
    const {getByTestId, getByText} = render(<AudienceBadge {...props} />)

    expect(getByTestId('audienceBadge').props).toMatchObject({
      accessibilityLabel: 'Mutuals',
      accessibilityHint: note,
    })
    expect(getByText(note)).toBeTruthy()
    fireEvent.press(getByTestId('audienceBadge'))
  })

  it.each([
    [
      {ownerHandle: 'alice.test'},
      'Close Friends of @alice.test can see this post',
    ],
    [
      {ownerHandle: 'alice.test', isReply: true},
      'Close Friends of @alice.test can see this reply',
    ],
    [{}, 'Close Friends of the author can see this post'],
    [
      {isReply: true},
      'Close Friends of the original poster can see this reply',
    ],
  ])('says so when it is for close friends: %j', (props, note) => {
    const {getByTestId, getByText} = render(
      <AudienceBadge {...props} isCloseFriends />,
    )

    expect(getByTestId('audienceBadge').props).toMatchObject({
      accessibilityLabel: 'Close Friends',
      accessibilityHint: note,
    })
    expect(getByText(note)).toBeTruthy()
  })

  it('tells a quoted author why they see the post, and that it is all they see', () => {
    const {getByTestId, getByText} = render(
      <AudienceBadge ownerHandle="alice.test" isLimitedView />,
    )

    expect(getByTestId('audienceBadge').props).toMatchObject({
      accessibilityLabel: 'Limited view',
    })
    expect(
      getByText(
        "You can see this post because it quotes yours. Its replies are for the author's mutuals.",
      ),
    ).toBeTruthy()
  })

  it('names close friends to a quoted author when the post is for them', () => {
    const {getByText} = render(
      <AudienceBadge ownerHandle="alice.test" isLimitedView isCloseFriends />,
    )

    expect(
      getByText(
        "You can see this post because it quotes yours. Its replies are for the author's close friends.",
      ),
    ).toBeTruthy()
  })
})

describe('AudienceIndicator', () => {
  it.each([
    [{ownerHandle: 'alice.test'}, 'Mutuals of @alice.test can see this post'],
    [{isReply: true}, 'Mutuals of the original poster can see this reply'],
  ])('says who can see it when tapped: %j', (props, note) => {
    const {getByTestId, getByText} = render(<AudienceIndicator {...props} />)

    expect(getByTestId('audienceIndicator').props).toMatchObject({
      accessibilityLabel: 'Mutuals',
      accessibilityHint: note,
    })
    expect(getByText(note)).toBeTruthy()
  })

  it('names close friends when the post is for them', () => {
    const {getByTestId} = render(
      <AudienceIndicator ownerHandle="alice.test" isCloseFriends />,
    )

    expect(getByTestId('audienceIndicator').props).toMatchObject({
      accessibilityLabel: 'Close Friends',
      accessibilityHint: 'Close Friends of @alice.test can see this post',
    })
  })

  it('keeps a tap from opening the post or the profile around it', () => {
    const {getByTestId} = render(<AudienceIndicator ownerHandle="alice.test" />)
    const event = {preventDefault: jest.fn(), stopPropagation: jest.fn()}

    fireEvent.press(getByTestId('audienceIndicator'), event)

    expect(event.preventDefault).toHaveBeenCalled()
    expect(event.stopPropagation).toHaveBeenCalled()
  })
})

describe('audienceOf', () => {
  const alice = {did: 'did:plc:alice', handle: 'alice.test'}
  const bob = {did: 'did:plc:bob', handle: 'bob.test'}
  const space = 'at:space/did:plc:alice/community.blacksky.audience/mutuals'

  it('is nothing for a public post', () => {
    expect(
      audienceOf({
        uri: 'at://did:plc:alice/app.bsky.feed.post/1',
        author: alice,
      }),
    ).toBeUndefined()
  })

  it("names the owner on the owner's own post", () => {
    expect(
      audienceOf({
        uri: `${space}/did:plc:alice/app.bsky.feed.post/1`,
        author: alice,
      }),
    ).toEqual({
      ownerHandle: 'alice.test',
      isReply: false,
      isLimitedView: false,
      isCloseFriends: false,
    })
  })

  it("treats another writer's record in the space as a reply", () => {
    expect(
      audienceOf({
        uri: `${space}/did:plc:bob/app.bsky.feed.post/1`,
        author: bob,
      }),
    ).toEqual({
      ownerHandle: undefined,
      isReply: true,
      isLimitedView: false,
      isCloseFriends: false,
    })
  })

  it('knows a post for close friends by its space', () => {
    expect(
      audienceOf({
        uri: 'at:space/did:plc:alice/community.blacksky.audience/close-friends/did:plc:alice/app.bsky.feed.post/1',
        author: alice,
      })?.isCloseFriends,
    ).toBe(true)
  })

  it('carries the limited view of a quoted author', () => {
    expect(
      audienceOf({
        uri: `${space}/did:plc:alice/app.bsky.feed.post/1`,
        author: alice,
        viewer: {limitedView: true},
      })?.isLimitedView,
    ).toBe(true)
  })
})
