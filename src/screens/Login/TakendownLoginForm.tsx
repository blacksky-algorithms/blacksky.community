import {useState} from 'react'
import {Keyboard, View} from 'react-native'
import {PasswordSession} from '@atproto/lex-password-session'
import {msg} from '@lingui/core/macro'
import {useLingui} from '@lingui/react'
import {Trans} from '@lingui/react/macro'

import {isNetworkError} from '#/lib/strings/errors'
import {getErrorName, getErrorStatus} from '#/lib/xrpc-error'
import {logger} from '#/logger'
import {useSessionApi} from '#/state/session'
import {atoms as a, useTheme} from '#/alf'
import {Button, ButtonIcon, ButtonText} from '#/components/Button'
import {FormError} from '#/components/forms/FormError'
import * as TextField from '#/components/forms/TextField'
import {Lock_Stroke2_Corner0_Rounded as Lock} from '#/components/icons/Lock'
import {Ticket_Stroke2_Corner0_Rounded as Ticket} from '#/components/icons/Ticket'
import {Loader} from '#/components/Loader'
import {Text} from '#/components/Typography'
import {FormContainer} from './FormContainer'

export type TakendownLoginErrorKind =
  | 'takendown'
  | 'needs2fa'
  | 'invalid2fa'
  | 'wrongPassword'
  | 'rateLimited'
  | 'network'
  | 'unknown'

export function classifyTakendownLoginError(
  e: unknown,
): TakendownLoginErrorKind {
  if (isNetworkError(e)) return 'network'
  if (getErrorName(e) === 'AccountTakedown') return 'takendown'
  if (getErrorName(e) === 'AuthFactorTokenRequired') return 'needs2fa'
  if (e instanceof Error && e.message.includes('Token is invalid')) {
    return 'invalid2fa'
  }
  if (
    getErrorStatus(e) === 401 ||
    getErrorName(e) === 'AuthenticationRequired'
  ) {
    return 'wrongPassword'
  }
  if (getErrorStatus(e) === 429) return 'rateLimited'
  return 'unknown'
}

/**
 * Signs in without `allowTakendown`, so the server answers `AccountTakedown`
 * for a taken-down account. A session it does create is revoked straight away
 * and never stored.
 */
export async function isAccountActive(params: {
  service: string
  identifier: string
  password: string
  authFactorToken?: string
}): Promise<boolean> {
  let session: PasswordSession
  try {
    session = await PasswordSession.login(params)
  } catch (e) {
    if (getErrorName(e) === 'AccountTakedown') return false
    throw e
  }
  try {
    await session.logout()
  } catch {
    // best-effort cleanup; the throwaway session expires anyway
  }
  return true
}

export function TakendownLoginForm({
  identifier,
  service,
  confirmed: initialConfirmed,
  onPressBack,
}: {
  identifier: string
  service: string
  confirmed: boolean
  onPressBack: () => void
}) {
  const {_} = useLingui()
  const t = useTheme()
  const {login} = useSessionApi()
  const [password, setPassword] = useState('')
  const [authFactorToken, setAuthFactorToken] = useState('')
  const [needs2fa, setNeeds2fa] = useState(false)
  const [codeResent, setCodeResent] = useState(false)
  const [confirmed, setConfirmed] = useState(initialConfirmed)
  const [isProcessing, setIsProcessing] = useState(false)
  const [error, setError] = useState('')

  const canSubmit =
    !isProcessing &&
    !!password.trim() &&
    (!needs2fa || !!authFactorToken.trim())

  const onSubmit = async () => {
    if (!canSubmit) return
    Keyboard.dismiss()
    setError('')
    setIsProcessing(true)
    const code = needs2fa ? authFactorToken.trim() : undefined
    let codeUsed = false
    try {
      if (!confirmed) {
        const active = await isAccountActive({
          service,
          identifier,
          password,
          authFactorToken: code,
        })
        if (active) {
          setError(_(msg`This account is active. Go back and sign in.`))
          return
        }
        setConfirmed(true)
        codeUsed = !!code
      }
      await login(
        {
          service,
          identifier,
          password,
          authFactorToken: codeUsed ? undefined : code,
        },
        'LoginForm',
      )
    } catch (e) {
      const kind = classifyTakendownLoginError(e)
      switch (kind) {
        case 'needs2fa':
          setCodeResent(codeUsed)
          if (codeUsed) setAuthFactorToken('')
          setNeeds2fa(true)
          return
        case 'invalid2fa':
          setError(_(msg`Invalid 2FA code. Please try again.`))
          break
        case 'wrongPassword':
          setError(_(msg`Incorrect password. Please try again.`))
          break
        case 'rateLimited':
          setError(
            _(msg`Too many attempts. Please wait a few minutes and try again.`),
          )
          break
        case 'network':
          setError(
            _(
              msg`Unable to contact your service. Please check your Internet connection.`,
            ),
          )
          break
        default:
          setError(_(msg`Couldn't sign in. Please try again.`))
      }
      logger.warn('Failed to sign in to taken down account', {
        reason: kind,
        error: String(e),
      })
    } finally {
      setIsProcessing(false)
    }
  }

  return (
    <FormContainer
      testID="takendownLoginForm"
      titleText={<Trans>Account taken down</Trans>}>
      <Text style={[a.text_md, a.leading_snug]}>
        {confirmed ? (
          <Trans>
            @{identifier} has been taken down. To appeal, sign in with your
            password.
          </Trans>
        ) : (
          <Trans>
            If @{identifier} has been taken down, sign in with your password to
            appeal.
          </Trans>
        )}
      </Text>
      <View>
        <TextField.LabelText>
          <Trans>Password</Trans>
        </TextField.LabelText>
        <TextField.Root>
          <TextField.Icon icon={Lock} />
          <TextField.Input
            testID="takendownPasswordInput"
            label={_(msg`Password`)}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="password"
            textContentType="password"
            secureTextEntry
            value={password}
            onChangeText={setPassword}
            onSubmitEditing={() => void onSubmit()}
            editable={!isProcessing}
          />
        </TextField.Root>
      </View>
      {needs2fa && (
        <View>
          <TextField.LabelText>
            <Trans>2FA confirmation</Trans>
          </TextField.LabelText>
          <TextField.Root>
            <TextField.Icon icon={Ticket} />
            <TextField.Input
              testID="takendownAuthFactorInput"
              label={_(msg`Confirmation code`)}
              autoFocus
              autoCapitalize="characters"
              autoCorrect={false}
              value={authFactorToken}
              onChangeText={setAuthFactorToken}
              onSubmitEditing={() => void onSubmit()}
              editable={!isProcessing}
            />
          </TextField.Root>
          <Text style={[a.text_sm, a.pt_xs, t.atoms.text_contrast_medium]}>
            {codeResent ? (
              <Trans>
                Check your email for a new sign-in code and enter it here.
              </Trans>
            ) : (
              <Trans>
                Check your email for a sign-in code and enter it here.
              </Trans>
            )}
          </Text>
        </View>
      )}
      <FormError error={error} />
      <View style={[a.flex_row, a.align_center, a.pt_md]}>
        <Button
          label={_(msg`Back`)}
          variant="solid"
          color="secondary"
          size="large"
          onPress={onPressBack}>
          <ButtonText>
            <Trans>Back</Trans>
          </ButtonText>
        </Button>
        <View style={a.flex_1} />
        <Button
          testID="takendownLoginButton"
          label={_(msg`Sign in to appeal`)}
          variant="solid"
          color="primary"
          size="large"
          disabled={!canSubmit}
          onPress={() => void onSubmit()}>
          <ButtonText>
            <Trans>Sign in to appeal</Trans>
          </ButtonText>
          {isProcessing && <ButtonIcon icon={Loader} />}
        </Button>
      </View>
    </FormContainer>
  )
}
