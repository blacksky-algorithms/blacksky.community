import {render} from '@testing-library/react-native'

const mockSaid = (message: {message?: string} | string) =>
  typeof message === 'string' ? message : message.message
jest.mock('@lingui/react', () => ({
  useLingui: () => ({_: mockSaid, i18n: {_: mockSaid}}),
  Trans: ({message, id}: {message?: string; id: string}) => message ?? id,
}))
jest.mock('#/alf', () => ({
  atoms: new Proxy({}, {get: () => ({})}),
  useTheme: () => ({palette: {}}),
}))
let mockEnabled = true
let mockCloseFriends = false
let mockLeft: {did: string}[] | undefined
const mockAskedLeft = jest.fn<void, [boolean]>()
jest.mock('#/analytics', () => ({
  useAnalytics: () => ({
    features: {
      AudienceMutualsEnable: 'audience:mutuals:enable',
      enabled: () => mockEnabled,
    },
  }),
}))
jest.mock('#/state/queries/audience', () => ({
  useCloseFriendsEnabled: () => mockCloseFriends,
  useCloseFriendsLeftQuery: (enabled: boolean) => {
    mockAskedLeft(enabled)
    return {data: mockLeft ? {pages: [{actors: mockLeft}]} : undefined}
  },
}))
jest.mock('#/lib/community/BrandContext', () => ({
  useBrand: () => ({metadata: {displayName: 'Blacksky'}}),
}))
jest.mock('#/lib/hooks/useIsBlackskyPds', () => ({
  useIsBlackskyPds: () => true,
}))
jest.mock('#/state/queries/activity-subscriptions', () => ({
  useNotificationDeclarationQuery: () => ({isPending: false, isError: false}),
}))
jest.mock('#/state/queries/app-passwords', () => ({
  useAppPasswordsQuery: () => ({data: []}),
}))
jest.mock('#/state/session', () => ({
  useSession: () => ({currentAccount: {did: 'did:plc:me'}}),
}))
jest.mock('#/state/session/auth-kind', () => ({isOAuthAccount: () => true}))
jest.mock('#/lexicons', () => ({}))
jest.mock('../AppAccessSettings', () => ({
  useAppAccessTitle: () =>
    mockCloseFriends
      ? 'Apps with Mutuals and Close Friends Access'
      : 'Apps with Mutuals access',
}))
jest.mock('../components/AlgoVisibilityOptOut', () => ({
  AlgoVisibilityOptOut: () => null,
}))
jest.mock('../components/Email2FAToggle', () => ({Email2FAToggle: () => null}))
jest.mock('../components/PwiOptOut', () => ({PwiOptOut: () => null}))
jest.mock('../NotificationSettings/components/ItemTextWithSubtitle', () => ({
  ItemTextWithSubtitle: () => null,
}))
jest.mock('#/components/Admonition', () => {
  const none = () => null
  return {Outer: none, Row: none, Icon: none, Content: none, Text: none}
})
jest.mock('#/components/Link', () => ({InlineLinkText: () => null}))
jest.mock('#/components/icons/BellRinging', () => ({}))
jest.mock('#/components/icons/EyeSlash', () => ({}))
jest.mock('#/components/icons/Group', () => ({}))
jest.mock('#/components/icons/Heart2', () => ({}))
jest.mock('#/components/icons/Key', () => ({}))
jest.mock('#/components/icons/MagnifyingGlass', () => ({}))
jest.mock('#/components/icons/Shield', () => ({}))
jest.mock('#/components/icons/Window', () => ({}))
jest.mock('#/components/Layout', () => {
  const {View} = require('react-native')
  const shown = ({children}: {children?: React.ReactNode}) => (
    <View>{children}</View>
  )
  return {
    Screen: shown,
    Content: shown,
    Header: {
      Outer: shown,
      Content: shown,
      BackButton: () => null,
      Slot: () => null,
      TitleText: () => null,
    },
  }
})
jest.mock('#/screens/Settings/components/SettingsList', () => {
  const {Text, View} = require('react-native')
  const shown = ({children}: {children?: React.ReactNode}) => (
    <View>{children}</View>
  )
  const link = ({
    children,
    label,
    testID,
    to,
  }: {
    children: React.ReactNode
    label: string
    testID?: string
    to?: {screen: string} | string
  }) => (
    <View
      accessibilityHint={typeof to === 'string' ? to : to?.screen}
      accessibilityLabel={label}
      testID={testID}>
      {children}
    </View>
  )
  return {
    Container: shown,
    Item: shown,
    Divider: () => null,
    ItemIcon: () => null,
    Chevron: () => null,
    LinkItem: link,
    PressableItem: link,
    ItemText: ({children}: {children: React.ReactNode}) => (
      <Text>{children}</Text>
    ),
    BadgeText: () => null,
  }
})

import {PrivacyAndSecuritySettingsScreen} from '../PrivacyAndSecuritySettings'

const PROPS = {} as React.ComponentProps<
  typeof PrivacyAndSecuritySettingsScreen
>

describe('PrivacyAndSecuritySettingsScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockEnabled = true
    mockCloseFriends = false
    mockLeft = undefined
  })

  it('leads to the apps with Mutuals access, after the Mutuals settings', () => {
    mockEnabled = true
    const view = render(<PrivacyAndSecuritySettingsScreen {...PROPS} />)

    const row = view.getByTestId('appAccessSettingsLink')
    expect(row.props.accessibilityHint).toBe('AppAccessSettings')
    expect(row.props.accessibilityLabel).toBe('Apps with Mutuals access')
    expect(JSON.stringify(view.toJSON())).toContain('Apps with Mutuals access')
    expect(
      view
        .getAllByTestId(/SettingsLink$/)
        .map(link => link.props.testID as string),
    ).toEqual(['mutualsSettingsLink', 'appAccessSettingsLink'])
  })

  it('has neither row for someone without the feature', () => {
    mockEnabled = false
    mockLeft = [{did: 'did:plc:alice'}]
    const view = render(<PrivacyAndSecuritySettingsScreen {...PROPS} />)

    expect(view.queryAllByTestId(/SettingsLink$/)).toEqual([])
    expect(JSON.stringify(view.toJSON())).not.toContain('Mutuals')
    expect(JSON.stringify(view.toJSON())).not.toContain('Close Friends')
    expect(mockAskedLeft).toHaveBeenLastCalledWith(false)
  })

  it('leads to the Close Friends settings, between Mutuals and the apps, for someone who has them', () => {
    mockCloseFriends = true
    mockLeft = [{did: 'did:plc:alice'}]
    const view = render(<PrivacyAndSecuritySettingsScreen {...PROPS} />)

    const row = view.getByTestId('closeFriendsSettingsLink')
    expect(row.props.accessibilityHint).toBe('CloseFriendsSettings')
    expect(row.props.accessibilityLabel).toBe('Close Friends')
    expect(
      view.getByTestId('appAccessSettingsLink').props.accessibilityLabel,
    ).toBe('Apps with Mutuals and Close Friends Access')
    expect(
      view
        .getAllByTestId(/SettingsLink$/)
        .map(link => link.props.testID as string),
    ).toEqual([
      'mutualsSettingsLink',
      'closeFriendsSettingsLink',
      'appAccessSettingsLink',
    ])
    // Their own settings lead to the lists they left.
    expect(mockAskedLeft).toHaveBeenLastCalledWith(false)
  })

  it('leads someone without Close Friends to the lists they left, so that they can undo it', () => {
    mockLeft = [{did: 'did:plc:alice'}]
    const view = render(<PrivacyAndSecuritySettingsScreen {...PROPS} />)

    const row = view.getByTestId('closeFriendsLeftSettingsLink')
    expect(row.props.accessibilityHint).toBe('CloseFriendsLeft')
    expect(row.props.accessibilityLabel).toBe('Close Friends lists you left')
    expect(view.queryByTestId('closeFriendsSettingsLink')).toBeNull()
    expect(mockAskedLeft).toHaveBeenLastCalledWith(true)
  })

  it.each([[undefined], [[]]])(
    'shows no such row to someone who left none: %j',
    left => {
      mockLeft = left
      const view = render(<PrivacyAndSecuritySettingsScreen {...PROPS} />)

      expect(view.queryByTestId('closeFriendsLeftSettingsLink')).toBeNull()
    },
  )
})
