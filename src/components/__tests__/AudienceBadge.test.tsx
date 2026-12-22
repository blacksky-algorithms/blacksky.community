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
    palette: {primary_500: '#000'},
  }),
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
jest.mock('#/components/Typography', () => {
  const {Text} = require('react-native')
  return {Text}
})
jest.mock('#/components/Tooltip', () => {
  const {View} = require('react-native')
  return {
    Outer: ({children}: {children: React.ReactNode}) => <View>{children}</View>,
    Target: ({children}: {children: React.ReactNode}) => children,
    Content: ({children}: {children: React.ReactNode}) => (
      <View>{children}</View>
    ),
  }
})

import {AudienceBadge} from '../AudienceBadge'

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
})
