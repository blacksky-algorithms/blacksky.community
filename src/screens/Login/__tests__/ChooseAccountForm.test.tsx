import {i18n} from '@lingui/core'
import {I18nProvider} from '@lingui/react'
import {act, render} from '@testing-library/react-native'

import {OAUTH_SCOPE} from '#/state/session/oauth-config'
import {ChooseAccountForm} from '../ChooseAccountForm'

i18n.activate('en')

const LEGACY_SCOPE =
  'atproto transition:generic transition:email transition:chat.bsky'

const mockResumeSession = jest.fn()
const mockMigrated = jest.fn(() => true)
let mockSelect: (account: unknown) => void = () => {}

jest.mock('#/state/session', () => ({
  useSession: () => ({currentAccount: undefined}),
  useSessionApi: () => ({resumeSession: mockResumeSession}),
}))
jest.mock('#/state/shell/logged-out', () => ({
  useLoggedOutViewControls: () => ({setShowLoggedOut: jest.fn()}),
}))
jest.mock('#/analytics', () => ({
  useAnalytics: () => ({
    metric: jest.fn(),
    features: {
      enabled: () => mockMigrated(),
      BlackskyOnlyMigration: 'blacksky_only_migration',
    },
  }),
}))
jest.mock('#/components/AccountList', () => ({
  AccountList: ({
    onSelectAccount,
  }: {
    onSelectAccount: (account: unknown) => void
  }) => {
    mockSelect = onSelectAccount
    return null
  },
}))
jest.mock('#/components/Toast', () => ({show: jest.fn()}))

const account = (oauthScope: string) => ({
  did: 'did:plc:me',
  handle: 'me.test',
  service: 'http://localhost:47583',
  isOauthSession: true,
  oauthScope,
})

function select(oauthScope: string) {
  const onSelectAccount = jest.fn()
  render(
    <I18nProvider i18n={i18n}>
      <ChooseAccountForm
        onSelectAccount={onSelectAccount}
        onPressBack={jest.fn()}
      />
    </I18nProvider>,
  )
  return {onSelectAccount, choose: () => mockSelect(account(oauthScope))}
}

describe('ChooseAccountForm', () => {
  beforeEach(() => {
    mockResumeSession.mockReset().mockResolvedValue(undefined)
    mockMigrated.mockReturnValue(true)
  })

  it('sends an old-scope account to a fresh sign-in once migrated', async () => {
    const {onSelectAccount, choose} = select(LEGACY_SCOPE)

    await act(async () => {
      choose()
      await Promise.resolve()
    })

    expect(mockResumeSession).not.toHaveBeenCalled()
    expect(onSelectAccount).toHaveBeenCalledWith(account(LEGACY_SCOPE))
  })

  it('resumes an account that already holds the space scope', async () => {
    const {onSelectAccount, choose} = select(OAUTH_SCOPE)

    await act(async () => {
      choose()
      await Promise.resolve()
    })

    expect(mockResumeSession).toHaveBeenCalledWith(account(OAUTH_SCOPE), true)
    expect(onSelectAccount).not.toHaveBeenCalled()
  })

  it('still resumes an old-scope account before the migration', async () => {
    mockMigrated.mockReturnValue(false)
    const {choose} = select(LEGACY_SCOPE)

    await act(async () => {
      choose()
      await Promise.resolve()
    })

    expect(mockResumeSession).toHaveBeenCalled()
  })
})
