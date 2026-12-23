import {act, fireEvent, render} from '@testing-library/react-native'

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
}))
jest.mock('#/alf', () => ({
  atoms: new Proxy({}, {get: () => ({})}),
  useTheme: () => ({atoms: {text_contrast_medium: {}}}),
}))
jest.mock('#/lib/strings/handles', () => ({
  sanitizeHandle: (handle: string, prefix = '') => `${prefix}${handle}`,
}))
let mockQuoted: unknown
const mockResolve = jest.fn()
jest.mock('#/state/queries/resolve-link', () => ({
  useResolveLinkQuery: (uri: string) => {
    mockResolve(uri)
    return {data: mockQuoted}
  },
}))
jest.mock('#/state/session', () => ({
  useSession: () => ({currentAccount: {did: 'did:plc:me'}}),
}))
jest.mock('#/components/Typography', () => {
  const {Text} = require('react-native')
  return {Text}
})
jest.mock('#/components/Tooltip', () => {
  const {Text, View} = require('react-native')
  return {
    Outer: ({
      children,
      visible,
    }: {
      children: React.ReactNode
      visible: boolean
    }) => <View testID={visible ? 'noteShown' : 'noteHidden'}>{children}</View>,
    Target: ({children}: {children: React.ReactNode}) => children,
    BubbleText: ({children}: {children: React.ReactNode}) => (
      <Text testID="note">{children}</Text>
    ),
  }
})

import {QuoteAudienceNote} from '../QuoteAudienceNote'

const QUOTE = 'https://bsky.app/profile/maya.test/post/3k'
const quoted = (did: string, viewer: object = {}) => ({
  type: 'record',
  kind: 'post',
  view: {author: {did, handle: 'maya.test', viewer}},
})
const MUTUAL = {following: 'at://follow', followedBy: 'at://followed'}

describe('QuoteAudienceNote', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
  })
  afterEach(() => jest.useRealTimers())

  it('says the quote goes to mutuals, and that its author sees it too', () => {
    mockQuoted = quoted('did:plc:maya', {following: 'at://follow'})
    const view = render(
      <QuoteAudienceNote quoteUri={QUOTE} isCloseFriends={false} />,
    )

    expect(mockResolve).toHaveBeenCalledWith(QUOTE)
    expect(view.getByTestId('quoteAudienceLabel').props.children).toBe(
      'Posting to Mutuals',
    )
    expect(view.getByTestId('note').props.children).toBe(
      'Your mutuals and @maya.test will see your quote post',
    )
    // It shows by itself once the composer has opened.
    expect(view.queryByTestId('noteShown')).toBeNull()
    act(() => jest.advanceTimersByTime(1000))
    expect(view.getByTestId('noteShown')).toBeTruthy()

    fireEvent.press(view.getByTestId('quoteAudienceNote'), {
      preventDefault: jest.fn(),
      stopPropagation: jest.fn(),
    })
    expect(view.getByTestId('noteHidden')).toBeTruthy()
  })

  it('has nothing to add when the quoted author is a mutual', () => {
    mockQuoted = quoted('did:plc:maya', MUTUAL)
    const view = render(
      <QuoteAudienceNote quoteUri={QUOTE} isCloseFriends={false} />,
    )

    act(() => jest.advanceTimersByTime(5000))

    expect(view.getByTestId('quoteAudienceLabel')).toBeTruthy()
    expect(view.queryByTestId('note')).toBeNull()
    expect(view.queryByTestId('quoteAudienceNote')).toBeNull()
  })

  it('tells the author of a quote for close friends, mutual or not', () => {
    mockQuoted = quoted('did:plc:maya', MUTUAL)
    const view = render(<QuoteAudienceNote quoteUri={QUOTE} isCloseFriends />)

    expect(view.getByTestId('quoteAudienceLabel').props.children).toBe(
      'Posting to Close Friends',
    )
    expect(view.getByTestId('note').props.children).toBe(
      'Your close friends and @maya.test will see your quote post',
    )
  })

  it.each([
    ['their own post', quoted('did:plc:me')],
    ['a post that is not known yet', undefined],
    ['something that is not a post', {type: 'record', kind: 'feed', view: {}}],
  ])('has nothing to add for %s', (_name, data) => {
    mockQuoted = data
    const view = render(
      <QuoteAudienceNote quoteUri={QUOTE} isCloseFriends={false} />,
    )

    act(() => jest.advanceTimersByTime(5000))

    expect(view.getByTestId('quoteAudienceLabel')).toBeTruthy()
    expect(view.queryByTestId('note')).toBeNull()
  })
})
