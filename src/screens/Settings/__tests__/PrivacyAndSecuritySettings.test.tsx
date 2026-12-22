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
jest.mock('#/analytics', () => ({
  useAnalytics: () => ({
    features: {
      AudienceMutualsEnable: 'audience:mutuals:enable',
      enabled: () => mockEnabled,
    },
  }),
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
  APP_ACCESS_TITLE: {id: 'appAccess', message: 'Apps with Mutuals access'},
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
    const view = render(<PrivacyAndSecuritySettingsScreen {...PROPS} />)

    expect(view.queryByTestId('appAccessSettingsLink')).toBeNull()
    expect(view.queryByTestId('mutualsSettingsLink')).toBeNull()
    expect(JSON.stringify(view.toJSON())).not.toContain('Mutuals')
  })
})
