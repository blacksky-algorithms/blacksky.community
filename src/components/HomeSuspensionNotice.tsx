import {useState, useSyncExternalStore} from 'react'
import {View} from 'react-native'
import {msg} from '@lingui/core/macro'
import {useLingui} from '@lingui/react'
import {Trans} from '@lingui/react/macro'
import {useNavigation} from '@react-navigation/native'

import {HITSLOP_10} from '#/lib/constants'
import {type NavigationProp} from '#/lib/routes/types'
import {matchXrpcError} from '#/lib/xrpc-error'
import {listenSignedIn} from '#/state/events'
import {useModerationInboxSubjectQuery} from '#/state/queries/moderation-inbox'
import {useProfileQuery} from '#/state/queries/profile'
import {
  BLUESKY_MOD_DID,
  BLUESKY_MOD_EMAIL,
  classifyProfileError,
  useProfileStatusSource,
} from '#/state/queries/profile-status'
import {useSession} from '#/state/session'
import {BLACKSKY_MOD_SERVICE_DID} from '#/state/session/additional-moderation-authorities'
import {atoms as a, useTheme} from '#/alf'
import {Button, ButtonText} from '#/components/Button'
import {TimesLarge_Stroke2_Corner0_Rounded as XIcon} from '#/components/icons/Times'
import {Warning_Stroke2_Corner0_Rounded as WarningIcon} from '#/components/icons/Warning'
import {InlineLinkText} from '#/components/Link'
import {
  LabelsOnMeDialog,
  useLabelsOnMeDialogControl,
} from '#/components/moderation/LabelsOnMeDialog'
import {Text} from '#/components/Typography'
import {useAnalytics} from '#/analytics'
import {tools} from '#/lexicons'

let dismissed = new Set<string>()
const listeners = new Set<() => void>()
function setDismissed(next: Set<string>) {
  dismissed = next
  listeners.forEach(fn => fn())
}
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
listenSignedIn(() => setDismissed(new Set()))

export function HomeSuspensionNotice() {
  const t = useTheme()
  const {_} = useLingui()
  const ax = useAnalytics()
  const navigation = useNavigation<NavigationProp>()
  const labelsControl = useLabelsOnMeDialogControl()
  const did = useSession().currentAccount?.did
  const dismissedDids = useSyncExternalStore(subscribe, () => dismissed)

  const {error, isFetching} = useProfileQuery({did})
  const isSuspendedNow =
    !!error && classifyProfileError(error) === 'suspendedOrTakedown'
  // A refetch clears the error of a query that never loaded data.
  const [wasSuspended, setWasSuspended] = useState(false)
  if (!isFetching && wasSuspended !== isSuspendedNow) {
    setWasSuspended(isSuspendedNow)
  }
  const isSuspended = isFetching ? wasSuspended : isSuspendedNow

  const source = useProfileStatusSource(did, {enabled: isSuspended})
  const inbox = useModerationInboxSubjectQuery({
    moderationService: BLACKSKY_MOD_SERVICE_DID,
    subject: did,
    enabled:
      isSuspended && ax.features.enabled(ax.features.ModerationInboxEnable),
  })

  if (!did || !isSuspended || dismissedDids.has(did)) return null
  if (source.isLoading || inbox.isLoading) return null

  const inboxSubject = inbox.data?.pages[0]
  const isInboxNotFound =
    matchXrpcError(inbox.error, tools.ozone.inbox.getActionedSubject) ===
    'NotFound'
  const isFailed = source.isError || (inbox.isError && !isInboxNotFound)
  const blueskyLabel =
    source.data?.src === BLUESKY_MOD_DID ? source.data.label : undefined

  const openInbox = () =>
    navigation.navigate('ModerationInboxNoticeDetails', {
      moderationService: BLACKSKY_MOD_SERVICE_DID,
      subject: did,
    })
  const retry = () => {
    void source.refetch()
    if (inbox.isError) void inbox.refetch()
  }

  return (
    <View
      style={[
        a.flex_row,
        a.align_start,
        a.gap_sm,
        a.px_lg,
        a.py_md,
        t.atoms.bg_contrast_25,
      ]}>
      <WarningIcon size="sm" style={[a.mt_2xs, t.atoms.text_contrast_medium]} />
      <View style={[a.flex_1, a.gap_xs]}>
        <Text style={[a.text_sm, a.font_semi_bold, a.leading_snug]}>
          {isFailed ? (
            <Trans>Your account has been suspended.</Trans>
          ) : blueskyLabel ? (
            <Trans>Bluesky Moderation suspended your account.</Trans>
          ) : (
            <Trans>Blacksky Moderation suspended your account.</Trans>
          )}
        </Text>
        <Text style={[a.text_sm, a.leading_snug, t.atoms.text_contrast_medium]}>
          <Trans>Your posts are hidden on Blacksky.</Trans>
        </Text>
        {!isFailed && blueskyLabel && (
          <Text
            style={[a.text_sm, a.leading_snug, t.atoms.text_contrast_medium]}>
            <Trans>
              To appeal to Bluesky, email{' '}
              <InlineLinkText
                label={BLUESKY_MOD_EMAIL}
                to={`mailto:${BLUESKY_MOD_EMAIL}`}
                style={[a.text_sm, a.leading_snug]}>
                {BLUESKY_MOD_EMAIL}
              </InlineLinkText>
              .
            </Trans>
          </Text>
        )}
        <View style={a.flex_row}>
          {isFailed ? (
            <Button
              label={_(msg`Retry`)}
              size="small"
              color="secondary"
              onPress={retry}>
              <ButtonText>
                <Trans>Retry</Trans>
              </ButtonText>
            </Button>
          ) : inboxSubject ? (
            inboxSubject.availableActions?.includes('appeal') ? (
              <Button
                label={_(msg`Appeal`)}
                size="small"
                color="primary"
                onPress={openInbox}>
                <ButtonText>
                  <Trans>Appeal</Trans>
                </ButtonText>
              </Button>
            ) : (
              <Button
                label={_(msg`Details`)}
                size="small"
                color="secondary"
                onPress={openInbox}>
                <ButtonText>
                  <Trans>Details</Trans>
                </ButtonText>
              </Button>
            )
          ) : blueskyLabel ? (
            <Button
              label={_(msg`Appeal`)}
              size="small"
              color="primary"
              onPress={labelsControl.open}>
              <ButtonText>
                <Trans>Appeal</Trans>
              </ButtonText>
            </Button>
          ) : null}
        </View>
      </View>
      <Button
        label={_(msg`Dismiss`)}
        hitSlop={HITSLOP_10}
        onPress={() => setDismissed(new Set(dismissedDids).add(did))}
        hoverStyle={[a.bg_transparent, {opacity: 0.5}]}>
        <XIcon size="xs" style={t.atoms.text_contrast_medium} />
      </Button>
      {blueskyLabel && (
        <LabelsOnMeDialog
          control={labelsControl}
          labels={[blueskyLabel]}
          type="account"
        />
      )}
    </View>
  )
}
