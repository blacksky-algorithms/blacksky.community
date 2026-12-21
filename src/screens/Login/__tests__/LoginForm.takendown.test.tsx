import {useState} from 'react'
import {i18n} from '@lingui/core'
import {I18nProvider} from '@lingui/react'
import {fireEvent, render, screen, waitFor} from '@testing-library/react-native'

import {AccountTakendownError} from '#/state/session/resolveForLogin'
import {LoginForm} from '../LoginForm'

const mockLogin = jest.fn()
const mockSignInWithOAuth = jest.fn()

jest.mock('#/state/session', () => ({
  useSessionApi: () => ({login: mockLogin, loginWithOAuth: jest.fn()}),
}))
jest.mock('#/state/session/oauth-agent', () => ({
  isBffOAuthEnabled: () => false,
  signInWithOAuth: (...args: unknown[]) => mockSignInWithOAuth(...args),
}))
jest.mock('#/components/Loader', () => ({Loader: () => null}))
jest.mock('#/analytics', () => ({useAnalytics: () => ({metric: jest.fn()})}))

i18n.activate('en')

function Harness() {
  const [error, setError] = useState('')
  return (
    <I18nProvider i18n={i18n}>
      <LoginForm
        error={error}
        setError={setError}
        serviceUrl="https://other.example"
        serviceDescription={undefined}
        initialHandle="alice.blacksky.app"
        onPressBack={() => {}}
      />
    </I18nProvider>
  )
}

describe('LoginForm takedown sign-in', () => {
  beforeEach(() => jest.clearAllMocks())

  it('offers password sign-in to the Blacksky PDS for a taken-down account', async () => {
    mockSignInWithOAuth.mockRejectedValue(new AccountTakendownError())
    mockLogin.mockResolvedValue(undefined)
    render(<Harness />)

    expect(screen.queryByTestId('loginPasswordInput')).toBeNull()
    fireEvent.press(screen.getByTestId('loginNextButton'))

    const passwordInput = await screen.findByTestId('loginPasswordInput')
    fireEvent.changeText(passwordInput, 'hunter2')
    fireEvent.press(screen.getByTestId('loginNextButton'))

    await waitFor(() =>
      expect(mockLogin).toHaveBeenCalledWith(
        {
          service: 'https://blacksky.app',
          identifier: 'alice.blacksky.app',
          password: 'hunter2',
        },
        'LoginForm',
      ),
    )
    expect(mockSignInWithOAuth).toHaveBeenCalledTimes(1)
  })

  it('returns to OAuth sign-in when the handle is edited', async () => {
    mockSignInWithOAuth.mockRejectedValue(new AccountTakendownError())
    render(<Harness />)

    fireEvent.press(screen.getByTestId('loginNextButton'))
    await screen.findByTestId('loginPasswordInput')
    fireEvent.changeText(
      screen.getByTestId('loginUsernameInput'),
      'bob.blacksky.app',
    )

    expect(screen.queryByTestId('loginPasswordInput')).toBeNull()
  })
})
