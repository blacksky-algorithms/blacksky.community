import {StyleSheet, Text} from 'react-native'
import {render} from '@testing-library/react-native'

import {NON_BREAKING_SPACE} from '#/lib/strings/constants'
import {PostMeta} from '../PostMeta'

jest.mock('@lingui/react', () => ({
  useLingui: () => ({
    i18n: {},
    _: (message: {message?: string} | string) =>
      typeof message === 'string' ? message : message.message,
  }),
}))
jest.mock('@tanstack/react-query', () => ({useQueryClient: () => ({})}))
jest.mock('#/alf', () => ({
  atoms: new Proxy({}, {get: (_, name: string) => ({[name]: true})}),
  useTheme: () => ({atoms: {text: {}, text_contrast_medium: {}}}),
  web: () => ({}),
}))
jest.mock('#/env', () => ({IS_ANDROID: false, IS_WEB: true}))
jest.mock('#/lib/routes/links', () => ({makeProfileLink: () => '/profile'}))
jest.mock('#/lib/strings/handles', () => ({
  sanitizeHandle: (handle: string, prefix = '') => `${prefix}${handle}`,
}))
jest.mock('#/lib/strings/time', () => ({niceDate: () => 'date'}))
jest.mock('#/state/cache/profile-shadow', () => ({
  useProfileShadow: (profile: unknown) => profile,
}))
jest.mock('#/state/queries/profile', () => ({
  unstableCacheProfileView: jest.fn(),
}))
jest.mock('#/components/audience/CloseFriendsAvatarMark', () => ({
  isMarkedBesideName: () => false,
}))
jest.mock('#/components/AudienceBadge', () => ({
  AudienceIndicator: () => null,
  audienceOf: () => undefined,
}))
jest.mock('#/components/Link', () => {
  const {Text} = require('react-native')
  return {WebOnlyInlineLinkText: Text}
})
jest.mock('#/components/ProfileBadges', () => ({ProfileBadges: () => null}))
jest.mock('#/components/ProfileHoverCard', () => ({
  ProfileHoverCard: ({children}: {children: React.ReactNode}) => children,
}))
jest.mock('#/components/Typography', () => {
  const {Text} = require('react-native')
  return {Text}
})
jest.mock('#/features/liveNow', () => ({
  useActorStatus: () => ({isActive: false}),
}))
jest.mock('../TimeElapsed', () => ({
  TimeElapsed: ({
    children,
  }: {
    children: (opts: {timeElapsed: string}) => React.ReactNode
  }) => children({timeElapsed: '2h'}),
}))
jest.mock('../UserAvatar', () => ({PreviewableUserAvatar: () => null}))

const HANDLE = 'alice.test'

function meta(displayName: string, handleBelow: boolean) {
  return render(
    <PostMeta
      author={{did: 'did:plc:alice', handle: HANDLE, displayName} as never}
      moderation={undefined}
      postHref="/post"
      timestamp="2026-12-28T00:00:00.000Z"
      handleBelow={handleBelow}
    />,
  )
}

function atomsOf(node: {props: {style?: unknown}}) {
  return Object.keys(StyleSheet.flatten(node.props.style as never) ?? {})
}

describe('the handle of a post', () => {
  it('follows the name on the same line by default', () => {
    const view = meta('Alice', false)

    const handle = view.getByText(`@${HANDLE}`)
    expect(handle.props.children).toBe(`${NON_BREAKING_SPACE}@${HANDLE}`)
    expect(atomsOf(handle)).toContain('text_md')
  })

  it('sits on a smaller line of its own under the name and time in a feed row', () => {
    const view = meta('Alice', true)

    const handle = view.getByText(`@${HANDLE}`)
    expect(atomsOf(handle)).toEqual(
      expect.arrayContaining(['text_sm', 'leading_snug']),
    )
    expect(atomsOf(handle)).not.toContain('font_semi_bold')
    expect(handle.props.children).toBe(`@${HANDLE}`)

    const texts = view
      .UNSAFE_getAllByType(Text)
      .map(node => [node.props.children].flat().join(''))
    expect(texts.indexOf(`@${HANDLE}`)).toBeGreaterThan(
      texts.findIndex(text => text.endsWith('2h')),
    )
  })

  it.each(['', '\u200B', '\u3164'])(
    'stands in for a name that shows nothing in a feed row: %j',
    displayName => {
      const view = meta(displayName, true)

      expect(view.getByText(HANDLE)).toBeTruthy()
      expect(view.getByText(`@${HANDLE}`)).toBeTruthy()
    },
  )
})
