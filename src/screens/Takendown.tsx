import {useEffect, useState, useSyncExternalStore} from 'react'
import {View} from 'react-native'
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller'
import {useSafeAreaInsets} from 'react-native-safe-area-context'
import {type DidString} from '@atproto/syntax'
import {msg} from '@lingui/core/macro'
import {useLingui} from '@lingui/react'
import {Trans} from '@lingui/react/macro'
import {useQuery} from '@tanstack/react-query'
import {countGraphemes} from 'unicode-segmenter/grapheme'

import {useBrand} from '#/lib/community/BrandContext'
import {MAX_REPORT_REASON_GRAPHEME_LENGTH} from '#/lib/constants'
import {matchXrpcError} from '#/lib/xrpc-error'
import {listenSessionDropped} from '#/state/events'
import {STALE} from '#/state/queries'
import {
  useAppealModerationInboxSubjectMutation,
  useModerationInboxCacheMutation,
  useModerationInboxSubjectQuery,
} from '#/state/queries/moderation-inbox'
import {
  BLUESKY_MOD_EMAIL,
  classifyProfileError,
  useProfileStatusSource,
} from '#/state/queries/profile-status'
import {useAppviewClient, useSession, useSessionApi} from '#/state/session'
import {
  BLACKSKY_MOD_SERVICE_DID,
  isMirroredBlueskySuspension,
} from '#/state/session/additional-moderation-authorities'
import {type SessionAccount} from '#/state/session/types'
import {CharProgress} from '#/view/com/composer/char-progress/CharProgress'
import {Logo} from '#/view/icons/Logo'
import {TakendownLoginForm} from '#/screens/Login/TakendownLoginForm'
import {atoms as a, useBreakpoints, useTheme} from '#/alf'
import {Admonition} from '#/components/Admonition'
import {Button, ButtonIcon, ButtonText} from '#/components/Button'
import * as TextField from '#/components/forms/TextField'
import {SimpleInlineLinkText} from '#/components/Link'
import {Loader} from '#/components/Loader'
import {
  appealErrorMessage,
  classifyAppealError,
} from '#/components/moderation/appealErrors'
import {P, Text} from '#/components/Typography'
import {IS_WEB} from '#/env'
import {app, tools} from '#/lexicons'

const COL_WIDTH = 400

type SuspensionLabel = {src: string; uri: string; val: string}

export type TakendownProps = {
  /**
   * Set when the AppView suspends the account; absent for a PDS takedown. No
   * label means Blacksky's own AppView takedown.
   */
  suspension?: {label?: SuspensionLabel; isSourceUnknown?: boolean}
  /** Set when the PDS ended a taken-down account's session. */
  signedOutAccount?: SessionAccount
  onDismiss?: () => void
  startAppealing?: boolean
}

/*
 * Read during render rather than set from the event: the session store drops
 * the account synchronously, and a state update from the event would land one
 * render later, after the logged-out app has already mounted.
 */
let droppedTakendownAccount: SessionAccount | undefined
function subscribeDroppedAccount(onChange: () => void) {
  return listenSessionDropped(account => {
    droppedTakendownAccount =
      account?.status === 'takendown' ? account : undefined
    onChange()
  })
}
const getDroppedAccount = () => droppedTakendownAccount

/**
 * Which suspended state, if any, replaces the app: a PDS takedown, or a
 * taken-down session the PDS refused to refresh.
 */
export function useTakendownScreen(): TakendownProps | undefined {
  const {currentAccount} = useSession()
  const droppedAccount = useSyncExternalStore(
    subscribeDroppedAccount,
    getDroppedAccount,
  )
  const [dismissedAccount, setDismissedAccount] = useState<SessionAccount>()
  useEffect(() => {
    if (currentAccount) droppedTakendownAccount = undefined
  }, [currentAccount])

  if (currentAccount?.status === 'takendown') return {}
  if (
    !currentAccount &&
    droppedAccount &&
    droppedAccount !== dismissedAccount
  ) {
    return {
      signedOutAccount: droppedAccount,
      onDismiss: () => setDismissedAccount(droppedAccount),
    }
  }
  return undefined
}

export function useAccountSuspension(): TakendownProps['suspension'] {
  const {currentAccount} = useSession()
  const client = useAppviewClient()
  const did = currentAccount && !currentAccount.status ? currentAccount.did : ''
  const {data: isSuspended = false} = useQuery({
    queryKey: ['account-suspended', did],
    enabled: !!did,
    staleTime: STALE.MINUTES.ONE,
    queryFn: () =>
      client.call(app.bsky.actor.getProfile, {actor: did as DidString}).then(
        () => false,
        (e: unknown) => classifyProfileError(e) === 'suspendedOrTakedown',
      ),
  })
  const {
    data: source,
    isLoading,
    isError,
  } = useProfileStatusSource(did, {enabled: isSuspended, retryOnError: true})
  if (!isSuspended || isLoading) return undefined
  if (isError) return {isSourceUnknown: true}
  return {
    label: source
      ? {src: source.src, uri: source.uri, val: source.val}
      : undefined,
  }
}

export function Takendown({
  suspension,
  signedOutAccount,
  onDismiss,
  startAppealing = false,
}: TakendownProps) {
  const {_, i18n} = useLingui()
  const t = useTheme()
  const brand = useBrand()
  const insets = useSafeAreaInsets()
  const {gtMobile} = useBreakpoints()
  const {currentAccount} = useSession()
  const {logoutCurrentAccount} = useSessionApi()
  const [isAppealling, setIsAppealling] = useState(startAppealing)
  const [isSigningIn, setIsSigningIn] = useState(false)
  const [reason, setReason] = useState('')
  const label = suspension?.label
  const isMirrored = !!label && isMirroredBlueskySuspension(label)
  const isSourceUnknown = !!suspension?.isSourceUnknown

  const subjectQuery = useModerationInboxSubjectQuery({
    moderationService: BLACKSKY_MOD_SERVICE_DID,
    subject: currentAccount?.did,
  })
  const {
    mutate: submitAppeal,
    data: appealed,
    isPending,
    error,
  } = useAppealModerationInboxSubjectMutation(BLACKSKY_MOD_SERVICE_DID)
  const invalidateInbox = useModerationInboxCacheMutation()

  const reasonGraphemeLength = countGraphemes(reason)
  const isOverMaxLength =
    reasonGraphemeLength > MAX_REPORT_REASON_GRAPHEME_LENGTH

  const errorKind = error ? classifyAppealError(error) : undefined
  const isSubjectMissing =
    matchXrpcError(subjectQuery.error, tools.ozone.inbox.getActionedSubject) ===
    'NotFound'
  const appeal = appealed?.appeal ?? subjectQuery.data?.pages[0]?.appeal
  const isPendingAppeal =
    !!appealed ||
    errorKind === 'recorded' ||
    errorKind === 'pending' ||
    appeal?.state === 'pending'
  const isLoadingStatus =
    !signedOutAccount && subjectQuery.isLoading && !isSubjectMissing
  const isFinalError =
    errorKind === 'alreadyAppealed' ||
    errorKind === 'decided' ||
    errorKind === 'notAppealable' ||
    errorKind === 'windowClosed'
  const subject = subjectQuery.data?.pages[0]
  // Ozone keeps a resolved appeal's state while offering a new appeal for a newer action.
  const isAppealOffered = subject
    ? !!subject.availableActions?.includes('appeal')
    : appeal?.state !== 'resolved' && appeal?.state !== 'expired'
  const canAppeal =
    !signedOutAccount &&
    !isSourceUnknown &&
    !isLoadingStatus &&
    !isPendingAppeal &&
    !isFinalError &&
    isAppealOffered

  const onSubmitAppeal = () => {
    if (!currentAccount) return
    submitAppeal(
      {
        action: label
          ? {
              $type: 'tools.ozone.inbox.appealActionedSubject#labelRef',
              val: label.val,
            }
          : {$type: 'tools.ozone.inbox.appealActionedSubject#takedownRef'},
        subject: {
          $type: 'com.atproto.admin.defs#repoRef',
          did: currentAccount.did,
        },
        reason,
      },
      {onSuccess: updatedSubject => void invalidateInbox(updatedSubject)},
    )
  }

  const formatDate = (date: string) =>
    i18n.date(new Date(date), {dateStyle: 'medium'})

  if (signedOutAccount && isSigningIn) {
    return (
      <Column>
        <View style={[a.pb_xl]}>
          <Logo allowVariants={false} width={64} />
        </View>
        <TakendownLoginForm
          identifier={signedOutAccount.handle}
          service={signedOutAccount.service}
          onPressBack={() => setIsSigningIn(false)}
        />
      </Column>
    )
  }

  const showForm = isAppealling && canAppeal

  const primaryBtn = signedOutAccount ? (
    <Button
      size="large"
      color="primary"
      label={_(msg`Sign in`)}
      onPress={() => setIsSigningIn(true)}>
      <ButtonText>
        <Trans>Sign in</Trans>
      </ButtonText>
    </Button>
  ) : showForm ? (
    <Button
      color="primary"
      size="large"
      label={_(msg`Submit appeal`)}
      onPress={onSubmitAppeal}
      disabled={isPending || isOverMaxLength}>
      <ButtonText>
        <Trans>Submit appeal</Trans>
      </ButtonText>
      {isPending && <ButtonIcon icon={Loader} />}
    </Button>
  ) : suspension ? (
    <Button
      size="large"
      color="secondary_inverted"
      label={_(msg`Close`)}
      onPress={onDismiss}>
      <ButtonText>
        <Trans>Close</Trans>
      </ButtonText>
    </Button>
  ) : (
    <Button
      size="large"
      color="secondary_inverted"
      label={_(msg`Sign out`)}
      onPress={() => logoutCurrentAccount('Takendown')}>
      <ButtonText>
        <Trans>Sign Out</Trans>
      </ButtonText>
    </Button>
  )

  const secondaryBtn = signedOutAccount ? (
    <Button
      variant="ghost"
      size="large"
      color="secondary"
      label={_(msg`Close`)}
      onPress={onDismiss}>
      <ButtonText>
        <Trans>Close</Trans>
      </ButtonText>
    </Button>
  ) : showForm ? (
    <Button
      variant="ghost"
      size="large"
      color="secondary"
      label={_(msg`Cancel`)}
      onPress={() => setIsAppealling(false)}>
      <ButtonText>
        <Trans>Cancel</Trans>
      </ButtonText>
    </Button>
  ) : (
    canAppeal && (
      <Button
        variant="ghost"
        size="large"
        color="secondary"
        label={
          isMirrored
            ? _(msg`Request review on Blacksky`)
            : _(msg`Appeal suspension`)
        }
        onPress={() => setIsAppealling(true)}>
        <ButtonText>
          {isMirrored ? (
            <Trans>Request review on Blacksky</Trans>
          ) : (
            <Trans>Appeal suspension</Trans>
          )}
        </ButtonText>
      </Button>
    )
  )

  const tosLink = (
    <SimpleInlineLinkText
      label={_(msg`${brand.metadata.displayName} Terms of Service`)}
      to={brand.web.links.tos}
      style={[a.text_md, a.leading_snug]}>
      {brand.metadata.displayName} Terms of Service
    </SimpleInlineLinkText>
  )

  let explanation: React.ReactNode
  if (signedOutAccount) {
    explanation = <Trans>Sign in again to check on your appeal.</Trans>
  } else if (isSourceUnknown) {
    explanation = (
      <Trans>
        We're checking which moderation service made this decision. You can
        appeal once we know.
      </Trans>
    )
  } else if (isMirrored) {
    explanation = (
      <Trans>
        Bluesky Moderation suspended this account, and the suspension also
        applies on Blacksky. To appeal to Bluesky, email{' '}
        <SimpleInlineLinkText
          label={BLUESKY_MOD_EMAIL}
          to={`mailto:${BLUESKY_MOD_EMAIL}`}
          style={[a.text_md, a.leading_snug]}>
          {BLUESKY_MOD_EMAIL}
        </SimpleInlineLinkText>
        . You can also ask Blacksky Moderation to review it.
      </Trans>
    )
  } else if (suspension) {
    explanation = (
      <Trans>
        Blacksky Moderation found this account in violation of the {tosLink}.
        You can appeal if you believe this was a mistake.
      </Trans>
    )
  } else {
    explanation = (
      <Trans>
        Your account was found to be in violation of the {tosLink}. You have
        been sent an email outlining the specific violation and suspension
        period, if applicable. You can appeal this decision if you believe it
        was made in error.
      </Trans>
    )
  }

  let appealStatus: React.ReactNode = null
  if (isPendingAppeal) {
    appealStatus = appeal?.appealedAt ? (
      <Trans>
        Your appeal is being reviewed. You sent it on{' '}
        {formatDate(appeal.appealedAt)}.
      </Trans>
    ) : (
      <Trans>Your appeal is being reviewed.</Trans>
    )
  } else if (canAppeal) {
    appealStatus = null
  } else if (appeal?.state === 'resolved' && appeal.outcome === 'approved') {
    appealStatus = <Trans>Your appeal was approved.</Trans>
  } else if (appeal?.state === 'resolved') {
    appealStatus = appeal.resolvedAt ? (
      <Trans>
        Your appeal was reviewed on {formatDate(appeal.resolvedAt)} and the
        decision stands.
      </Trans>
    ) : (
      <Trans>Your appeal was reviewed and the decision stands.</Trans>
    )
  } else if (appeal?.state === 'expired') {
    appealStatus = <Trans>The time to appeal this decision has passed.</Trans>
  } else if (errorKind && isFinalError) {
    appealStatus = appealErrorMessage(i18n, errorKind)
  }

  const webLayout = IS_WEB && gtMobile

  return (
    <View style={[a.util_screen_outer, a.flex_1]}>
      <KeyboardAwareScrollView style={[a.flex_1, t.atoms.bg]} centerContent>
        <Column>
          <View style={[a.pb_xl]}>
            <Logo allowVariants={false} width={64} />
          </View>

          <Text style={[a.text_4xl, a.font_bold, a.pb_md]}>
            {showForm ? (
              <Trans>Appeal suspension</Trans>
            ) : (
              <Trans>Your account has been suspended</Trans>
            )}
          </Text>

          {showForm ? (
            <View style={[a.w_full, a.mt_xl]}>
              <TextField.LabelText>
                <Trans>Reason for appeal</Trans>
              </TextField.LabelText>
              <View style={[a.relative]}>
                <TextField.Root isInvalid={isOverMaxLength || !!errorKind}>
                  <TextField.Input
                    label={_(msg`Reason for appeal`)}
                    value={reason}
                    onChangeText={setReason}
                    placeholder={_(msg`Why are you appealing?`)}
                    multiline
                    numberOfLines={5}
                    autoFocus
                    style={{paddingBottom: 40, minHeight: 150}}
                    maxLength={MAX_REPORT_REASON_GRAPHEME_LENGTH * 10}
                  />
                </TextField.Root>
                <View
                  style={[
                    a.absolute,
                    a.flex_row,
                    a.align_center,
                    a.pr_md,
                    a.pb_sm,
                    {bottom: 0, right: 0},
                  ]}>
                  <CharProgress
                    count={reasonGraphemeLength}
                    max={MAX_REPORT_REASON_GRAPHEME_LENGTH}
                  />
                </View>
              </View>
              {errorKind && (
                <Text
                  style={[
                    a.text_md,
                    a.leading_snug,
                    {color: t.palette.negative_500},
                    a.mt_lg,
                  ]}>
                  {appealErrorMessage(i18n, errorKind)}
                </Text>
              )}
            </View>
          ) : (
            <>
              <P style={[t.atoms.text_contrast_medium, a.leading_snug]}>
                {explanation}
              </P>
              {(isLoadingStatus || isSourceUnknown) && (
                <View style={[a.pt_lg, a.align_start]}>
                  <Loader />
                </View>
              )}
              {appealStatus && (
                <Admonition type="info" style={[a.mt_lg]}>
                  {appealStatus}
                </Admonition>
              )}
            </>
          )}

          {webLayout && (
            <View
              style={[
                a.w_full,
                a.flex_row,
                a.justify_between,
                a.pt_5xl,
                {paddingBottom: 200},
              ]}>
              {secondaryBtn || <View />}
              {primaryBtn}
            </View>
          )}
        </Column>
      </KeyboardAwareScrollView>

      {!webLayout && (
        <View
          style={[
            a.align_center,
            t.atoms.bg,
            gtMobile ? a.px_5xl : a.px_xl,
            {paddingBottom: Math.max(insets.bottom, a.pb_5xl.paddingBottom)},
          ]}>
          <View style={[a.w_full, a.gap_sm, {maxWidth: COL_WIDTH}]}>
            {primaryBtn}
            {secondaryBtn}
          </View>
        </View>
      )}
    </View>
  )
}

function Column({children}: {children: React.ReactNode}) {
  const {gtMobile} = useBreakpoints()
  return (
    <View
      style={[
        a.flex_row,
        a.justify_center,
        gtMobile ? a.pt_4xl : [a.px_xl, a.pt_4xl],
      ]}>
      <View style={[a.flex_1, {maxWidth: COL_WIDTH, minHeight: COL_WIDTH}]}>
        {children}
      </View>
    </View>
  )
}
