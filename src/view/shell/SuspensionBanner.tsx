import {useState} from 'react'
import {View} from 'react-native'
import {msg} from '@lingui/core/macro'
import {useLingui} from '@lingui/react'
import {Trans} from '@lingui/react/macro'

import {HITSLOP_10} from '#/lib/constants'
import {useAccountSuspension} from '#/state/queries/account-suspension'
import {BLUESKY_MOD_EMAIL} from '#/state/queries/profile-status'
import {isMirroredBlueskySuspension} from '#/state/session/additional-moderation-authorities'
import {useSuspensionNoticeDismissal} from '#/state/shell/suspension-notice'
import {Takendown} from '#/screens/Takendown'
import {atoms as a, useTheme} from '#/alf'
import {Button, ButtonText} from '#/components/Button'
import * as Dialog from '#/components/Dialog'
import {CircleInfo_Stroke2_Corner0_Rounded as CircleInfo} from '#/components/icons/CircleInfo'
import {TimesLarge_Stroke2_Corner0_Rounded as XIcon} from '#/components/icons/Times'
import {SimpleInlineLinkText} from '#/components/Link'
import {Text} from '#/components/Typography'

export function SuspensionBanner() {
  const {_} = useLingui()
  const t = useTheme()
  const suspension = useAccountSuspension()
  const [opened, setOpened] = useState<'details' | 'appeal'>('details')
  const control = Dialog.useDialogControl()
  const {isDismissed, dismiss} = useSuspensionNoticeDismissal()

  if (!suspension || isDismissed) return null

  const label = suspension.label
  const isMirrored = !!label && isMirroredBlueskySuspension(label)

  return (
    <View
      testID="suspensionBanner"
      style={[a.flex_row, a.gap_sm, a.px_lg, a.py_md, t.atoms.bg_contrast_25]}>
      <CircleInfo size="sm" style={[a.mt_2xs, t.atoms.text_contrast_medium]} />
      <View style={[a.flex_1, a.gap_xs]}>
        <Text style={[a.text_sm, a.font_semi_bold, a.leading_snug]}>
          {suspension.isSourceUnknown ? (
            <Trans>Your account is suspended</Trans>
          ) : isMirrored ? (
            <Trans>Bluesky Moderation suspended your account</Trans>
          ) : (
            <Trans>Blacksky Moderation suspended your account</Trans>
          )}
        </Text>
        <Text style={[a.text_sm, a.leading_snug, t.atoms.text_contrast_medium]}>
          {suspension.isSourceUnknown ? (
            <Trans>
              Your posts are hidden on Blacksky. We're checking which moderation
              service made this decision.
            </Trans>
          ) : isMirrored ? (
            <Trans>
              Blacksky applies this suspension, so your posts are hidden on
              Blacksky. To appeal to Bluesky, email{' '}
              <SimpleInlineLinkText
                label={BLUESKY_MOD_EMAIL}
                to={`mailto:${BLUESKY_MOD_EMAIL}`}
                style={[a.text_sm, a.leading_snug]}>
                {BLUESKY_MOD_EMAIL}
              </SimpleInlineLinkText>
              .
            </Trans>
          ) : (
            <Trans>Your posts are hidden on Blacksky.</Trans>
          )}
        </Text>
        <View style={[a.flex_row, a.flex_wrap, a.gap_sm, a.pt_xs]}>
          {!suspension.isSourceUnknown && (
            <Button
              size="small"
              color="primary"
              label={
                isMirrored ? _(msg`Request review on Blacksky`) : _(msg`Appeal`)
              }
              onPress={() => {
                setOpened('appeal')
                control.open()
              }}>
              <ButtonText>
                {isMirrored ? (
                  <Trans>Request review on Blacksky</Trans>
                ) : (
                  <Trans>Appeal</Trans>
                )}
              </ButtonText>
            </Button>
          )}
          <Button
            size="small"
            color="secondary"
            label={_(msg`Details`)}
            onPress={() => {
              setOpened('details')
              control.open()
            }}>
            <ButtonText>
              <Trans>Details</Trans>
            </ButtonText>
          </Button>
        </View>
      </View>
      <Button
        label={_(msg`Dismiss`)}
        hitSlop={HITSLOP_10}
        onPress={dismiss}
        hoverStyle={[a.bg_transparent, {opacity: 0.5}]}>
        <XIcon size="xs" style={t.atoms.text_contrast_medium} />
      </Button>
      <Dialog.Outer control={control} nativeOptions={{fullHeight: true}}>
        <Dialog.Handle />
        <Dialog.ScrollableInner label={_(msg`Account suspension`)}>
          <Takendown
            suspension={suspension}
            startAppealing={opened === 'appeal'}
            onDismiss={() => control.close()}
            inDialog
          />
        </Dialog.ScrollableInner>
      </Dialog.Outer>
    </View>
  )
}
