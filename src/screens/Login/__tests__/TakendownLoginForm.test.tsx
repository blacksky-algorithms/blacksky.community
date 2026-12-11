import {LexError, XrpcResponseError} from '@atproto/lex'
import {act, fireEvent, render, screen} from '@testing-library/react-native'

import {BSKY_SERVICE} from '#/lib/constants'
import {AccountTakendownError} from '#/state/session/resolveForLogin'
import {LoginForm} from '../LoginForm'
import {
  classifyTakendownLoginError,
  TakendownLoginForm,
} from '../TakendownLoginForm'

const mockLogin = jest.fn()
const mockLoginWithOAuth = jest.fn()
const mockSignInWithOAuth = jest.fn()
const mockPasswordLogin = jest.fn()

jest.mock('@atproto/lex-password-session', () => ({
  PasswordSession: {
    login: (...args: unknown[]) => mockPasswordLogin(...args),
  },
}))

jest.mock('@lingui/react', () => {
  const format = (
    message:
      {message?: string; values?: Record<string, string | number>} | string,
  ) => {
    if (typeof message === 'string') return message
    return (message.message ?? '').replace(/{(\w+)}/g, (_, key: string) =>
      String(message.values?.[key] ?? ''),
    )
  }
  return {
    useLingui: () => ({_: format, i18n: {locale: 'en-US'}}),
    Trans: ({
      id,
      message,
      values,
    }: {
      id: string
      message?: string
      values?: Record<string, string>
    }) => format({message: message ?? id, values}),
  }
})
jest.mock('#/state/session', () => ({
  useSessionApi: () => ({
    login: mockLogin,
    loginWithOAuth: mockLoginWithOAuth,
  }),
}))
jest.mock('#/state/session/oauth-agent', () => ({
  isBffOAuthEnabled: () => false,
  signInWithOAuth: (...args: unknown[]) => mockSignInWithOAuth(...args),
}))
jest.mock('#/analytics', () => ({
  useAnalytics: () => ({metric: jest.fn()}),
}))
jest.mock('#/env', () => ({IS_E2E: false}))
jest.mock('#/logger', () => ({logger: {warn: jest.fn(), error: jest.fn()}}))
jest.mock('#/alf', () => ({
  atoms: new Proxy({}, {get: () => ({})}),
  useBreakpoints: () => ({gtMobile: false}),
  useGutters: () => ({}),
  useTheme: () => ({atoms: new Proxy({}, {get: () => ({})})}),
}))
jest.mock('#/components/Typography', () => {
  const {Text} = require('react-native') as typeof import('react-native')
  return {Text}
})
jest.mock('#/components/forms/FormError', () => {
  const {Text} = require('react-native') as typeof import('react-native')
  return {
    FormError: ({error}: {error?: string}) =>
      error ? <Text testID="formError">{error}</Text> : null,
  }
})
jest.mock('#/components/Loader', () => ({Loader: () => null}))
jest.mock('#/components/icons/At', () => ({
  At_Stroke2_Corner0_Rounded: () => null,
}))
jest.mock('#/components/icons/Lock', () => ({
  Lock_Stroke2_Corner0_Rounded: () => null,
}))
jest.mock('#/components/icons/Ticket', () => ({
  Ticket_Stroke2_Corner0_Rounded: () => null,
}))
jest.mock('#/components/Button', () => {
  const {Pressable, Text} =
    require('react-native') as typeof import('react-native')
  return {
    Button: ({
      testID,
      onPress,
      disabled,
      children,
    }: {
      testID?: string
      onPress?: () => void
      disabled?: boolean
      children: React.ReactNode
    }) => (
      <Pressable
        accessibilityRole="button"
        testID={testID}
        onPress={onPress}
        disabled={disabled}>
        {children}
      </Pressable>
    ),
    ButtonText: ({children}: {children: React.ReactNode}) => (
      <Text>{children}</Text>
    ),
    ButtonIcon: () => null,
  }
})
jest.mock('#/components/forms/TextField', () => {
  const {Text, TextInput, View} =
    require('react-native') as typeof import('react-native')
  return {
    LabelText: ({children}: {children: React.ReactNode}) => (
      <Text>{children}</Text>
    ),
    Root: ({children}: {children: React.ReactNode}) => <View>{children}</View>,
    Icon: () => null,
    Input: ({
      label,
      ...rest
    }: React.ComponentProps<typeof TextInput> & {label: string}) => (
      <TextInput {...rest} aria-label={label} />
    ),
  }
})

const method = {
  nsid: 'com.atproto.server.createSession',
  type: 'procedure',
  errors: ['AccountTakedown', 'AuthFactorTokenRequired'],
} as unknown as ConstructorParameters<typeof XrpcResponseError>[0]

function xrpcError(error: string, message: string, status: number) {
  return new XrpcResponseError(method, new Response(null, {status}), {
    encoding: 'application/json',
    body: {error, message},
  })
}

const SERVICE = 'https://blacksky.app'
const HANDLE = 'alice.blacksky.app'

const takedownError = () =>
  xrpcError('AccountTakedown', 'Account has been taken down', 401)
const authFactorError = () =>
  xrpcError('AuthFactorTokenRequired', 'A sign in code has been sent', 401)

function renderTakendownForm({confirmed = true} = {}) {
  const onPressBack = jest.fn()
  render(
    <TakendownLoginForm
      identifier={HANDLE}
      service={SERVICE}
      confirmed={confirmed}
      onPressBack={onPressBack}
    />,
  )
  return {onPressBack}
}

async function flush() {
  await new Promise(resolve => setTimeout(resolve, 0))
}

async function submitPassword(password = 'hunter2') {
  fireEvent.changeText(screen.getByTestId('takendownPasswordInput'), password)
  await act(async () => {
    fireEvent.press(screen.getByTestId('takendownLoginButton'))
    await flush()
  })
}

describe('classifyTakendownLoginError', () => {
  it.each([
    ['takendown', takedownError()],
    [
      'needs2fa',
      xrpcError('AuthFactorTokenRequired', 'A sign in code has been sent', 401),
    ],
    ['invalid2fa', xrpcError('InvalidToken', 'Token is invalid', 400)],
    [
      'wrongPassword',
      xrpcError(
        'AuthenticationRequired',
        'Invalid identifier or password',
        401,
      ),
    ],
    ['wrongPassword', new LexError('AuthenticationRequired')],
    ['rateLimited', xrpcError('RateLimitExceeded', 'Rate Limit Exceeded', 429)],
    ['network', new TypeError('Network request failed')],
    ['unknown', xrpcError('InternalServerError', 'boom', 500)],
  ] as const)('classifies a %s error', (kind, error) => {
    expect(classifyTakendownLoginError(error)).toBe(kind)
  })
})

describe('TakendownLoginForm', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('signs in with the password session login', async () => {
    mockLogin.mockResolvedValue(undefined)
    renderTakendownForm()
    expect(
      screen.getByText(`@${HANDLE} has been taken down.`, {exact: false}),
    ).toBeTruthy()

    await submitPassword()

    expect(mockLogin).toHaveBeenCalledTimes(1)
    expect(mockLogin).toHaveBeenCalledWith(
      {
        service: SERVICE,
        identifier: HANDLE,
        password: 'hunter2',
        authFactorToken: undefined,
      },
      'LoginForm',
    )
    expect(screen.queryByTestId('formError')).toBeNull()
  })

  it('does not submit without a password', async () => {
    renderTakendownForm()
    await act(async () => {
      fireEvent.press(screen.getByTestId('takendownLoginButton'))
      await Promise.resolve()
    })
    expect(mockLogin).not.toHaveBeenCalled()
  })

  it('asks for a 2FA code, then sends it with the password', async () => {
    mockLogin
      .mockRejectedValueOnce(
        xrpcError(
          'AuthFactorTokenRequired',
          'A sign in code has been sent',
          401,
        ),
      )
      .mockResolvedValueOnce(undefined)
    renderTakendownForm()
    expect(screen.queryByTestId('takendownAuthFactorInput')).toBeNull()

    await submitPassword()

    expect(screen.getByTestId('takendownAuthFactorInput')).toBeTruthy()
    expect(screen.queryByTestId('formError')).toBeNull()

    fireEvent.changeText(
      screen.getByTestId('takendownAuthFactorInput'),
      ' ABCDE-12345 ',
    )
    await act(async () => {
      fireEvent.press(screen.getByTestId('takendownLoginButton'))
      await Promise.resolve()
    })

    expect(mockLogin).toHaveBeenLastCalledWith(
      {
        service: SERVICE,
        identifier: HANDLE,
        password: 'hunter2',
        authFactorToken: 'ABCDE-12345',
      },
      'LoginForm',
    )
  })

  it.each([
    [
      'Incorrect password. Please try again.',
      xrpcError(
        'AuthenticationRequired',
        'Invalid identifier or password',
        401,
      ),
    ],
    [
      'Invalid 2FA code. Please try again.',
      xrpcError('InvalidToken', 'Token is invalid', 400),
    ],
    [
      'Unable to contact your service. Please check your Internet connection.',
      new TypeError('Network request failed'),
    ],
    [
      'Too many attempts. Please wait a few minutes and try again.',
      xrpcError('RateLimitExceeded', 'Rate Limit Exceeded', 429),
    ],
    [
      "Couldn't sign in. Please try again.",
      xrpcError('InternalServerError', 'boom', 500),
    ],
  ])('shows "%s"', async (message, error) => {
    mockLogin.mockRejectedValue(error)
    renderTakendownForm()

    await submitPassword()

    expect(screen.getByTestId('formError').props.children).toBe(message)
  })

  it('goes back', () => {
    const {onPressBack} = renderTakendownForm()
    fireEvent.press(screen.getByText('Back'))
    expect(onPressBack).toHaveBeenCalledTimes(1)
  })
})

describe('TakendownLoginForm without a confirmed takedown', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('checks without allowTakendown, then signs in with allowTakendown', async () => {
    mockPasswordLogin.mockRejectedValue(takedownError())
    mockLogin.mockResolvedValue(undefined)
    renderTakendownForm({confirmed: false})
    expect(
      screen.getByText(`If @${HANDLE} has been taken down`, {exact: false}),
    ).toBeTruthy()

    await submitPassword()

    expect(mockPasswordLogin).toHaveBeenCalledWith({
      service: SERVICE,
      identifier: HANDLE,
      password: 'hunter2',
      authFactorToken: undefined,
    })
    expect(mockPasswordLogin).not.toHaveBeenCalledWith(
      expect.objectContaining({allowTakendown: expect.anything()}),
    )
    expect(mockLogin).toHaveBeenCalledWith(
      {
        service: SERVICE,
        identifier: HANDLE,
        password: 'hunter2',
        authFactorToken: undefined,
      },
      'LoginForm',
    )
  })

  it('revokes the session and stops when the account is active', async () => {
    const logout = jest.fn().mockResolvedValue(undefined)
    mockPasswordLogin.mockResolvedValue({logout})
    renderTakendownForm({confirmed: false})

    await submitPassword()

    expect(logout).toHaveBeenCalledTimes(1)
    expect(mockLogin).not.toHaveBeenCalled()
    expect(screen.getByTestId('formError').props.children).toBe(
      'This account is active. Go back and sign in.',
    )
  })

  it('shows wrong password from the check without signing in', async () => {
    mockPasswordLogin.mockRejectedValue(
      xrpcError(
        'AuthenticationRequired',
        'Invalid identifier or password',
        401,
      ),
    )
    renderTakendownForm({confirmed: false})

    await submitPassword()

    expect(mockLogin).not.toHaveBeenCalled()
    expect(screen.getByTestId('formError').props.children).toBe(
      'Incorrect password. Please try again.',
    )
  })

  it('asks for a new code when the check used up the first one', async () => {
    mockPasswordLogin
      .mockRejectedValueOnce(authFactorError())
      .mockRejectedValueOnce(takedownError())
    mockLogin
      .mockRejectedValueOnce(authFactorError())
      .mockResolvedValueOnce(undefined)
    renderTakendownForm({confirmed: false})

    await submitPassword()
    fireEvent.changeText(
      screen.getByTestId('takendownAuthFactorInput'),
      'FIRST-CODE1',
    )
    await act(async () => {
      fireEvent.press(screen.getByTestId('takendownLoginButton'))
      await flush()
    })

    expect(mockPasswordLogin).toHaveBeenLastCalledWith(
      expect.objectContaining({authFactorToken: 'FIRST-CODE1'}),
    )
    expect(mockLogin).toHaveBeenLastCalledWith(
      expect.objectContaining({authFactorToken: undefined}),
      'LoginForm',
    )
    expect(screen.getByTestId('takendownAuthFactorInput').props.value).toBe('')
    expect(screen.getByText('new sign-in code', {exact: false})).toBeTruthy()

    fireEvent.changeText(
      screen.getByTestId('takendownAuthFactorInput'),
      'NEXT-CODE22',
    )
    await act(async () => {
      fireEvent.press(screen.getByTestId('takendownLoginButton'))
      await flush()
    })

    expect(mockPasswordLogin).toHaveBeenCalledTimes(2)
    expect(mockLogin).toHaveBeenLastCalledWith(
      expect.objectContaining({authFactorToken: 'NEXT-CODE22'}),
      'LoginForm',
    )
  })
})

describe('LoginForm', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  function renderLoginForm() {
    const setError = jest.fn()
    render(
      <LoginForm
        error=""
        serviceUrl="https://other.example"
        serviceDescription={undefined}
        initialHandle={HANDLE}
        setError={setError}
        onPressBack={jest.fn()}
      />,
    )
    return {setError}
  }

  async function pressLogin() {
    await act(async () => {
      fireEvent.press(screen.getByTestId('loginNextButton'))
      await flush()
    })
  }

  it('offers the appeal sign-in when the account is taken down', async () => {
    mockSignInWithOAuth.mockRejectedValue(new AccountTakendownError(SERVICE))
    renderLoginForm()
    expect(screen.queryByTestId('loginPasswordInput')).toBeNull()

    await pressLogin()

    expect(screen.getByTestId('takendownLoginForm')).toBeTruthy()
    await submitPassword()
    expect(mockLogin).toHaveBeenCalledWith(
      expect.objectContaining({service: SERVICE, identifier: HANDLE}),
      'LoginForm',
    )

    fireEvent.press(screen.getByText('Back'))
    expect(screen.getByTestId('loginForm')).toBeTruthy()
  })

  it('offers a takedown appeal when the handle cannot be resolved', async () => {
    mockSignInWithOAuth.mockRejectedValue(new Error('Unable to resolve handle'))
    mockPasswordLogin.mockRejectedValue(takedownError())
    mockLogin.mockResolvedValue(undefined)
    const {setError} = renderLoginForm()

    await pressLogin()

    expect(setError).toHaveBeenLastCalledWith(
      expect.stringContaining("We couldn't find an account"),
    )
    expect(screen.queryByTestId('takendownLoginForm')).toBeNull()
    fireEvent.press(screen.getByTestId('takendownAppealButton'))
    expect(screen.getByTestId('takendownLoginForm')).toBeTruthy()

    await submitPassword()

    expect(mockPasswordLogin).toHaveBeenCalledWith(
      expect.objectContaining({service: BSKY_SERVICE, identifier: HANDLE}),
    )
    expect(mockLogin).toHaveBeenCalledWith(
      expect.objectContaining({service: BSKY_SERVICE, identifier: HANDLE}),
      'LoginForm',
    )
  })

  it('skips the check when the takedown is already known', async () => {
    mockSignInWithOAuth.mockRejectedValue(new AccountTakendownError(SERVICE))
    mockLogin.mockResolvedValue(undefined)
    renderLoginForm()

    await pressLogin()
    await submitPassword()

    expect(mockPasswordLogin).not.toHaveBeenCalled()
    expect(mockLogin).toHaveBeenCalledTimes(1)
  })

  it.each([
    new Error('Account has been suspended'),
    new TypeError('Network request failed'),
  ])('does not offer the appeal for %s', async error => {
    mockSignInWithOAuth.mockRejectedValue(error)
    renderLoginForm()

    await pressLogin()

    expect(screen.queryByTestId('takendownAppealButton')).toBeNull()
  })

  it('keeps other sign-in errors on the OAuth form', async () => {
    mockSignInWithOAuth.mockRejectedValue(
      new Error('Account has been suspended'),
    )
    const {setError} = renderLoginForm()

    await pressLogin()

    expect(screen.queryByTestId('takendownLoginForm')).toBeNull()
    expect(screen.queryByTestId('loginPasswordInput')).toBeNull()
    expect(setError).toHaveBeenLastCalledWith('Account has been suspended')
  })
})
