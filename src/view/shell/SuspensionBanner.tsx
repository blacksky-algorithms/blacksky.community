import {useState} from 'react'
import {View} from 'react-native'
import Animated, {useAnimatedStyle} from 'react-native-reanimated'
import {msg} from '@lingui/core/macro'
import {useLingui} from '@lingui/react'
import {Trans} from '@lingui/react/macro'

import {BLUESKY_MOD_EMAIL} from '#/state/queries/profile-status'
import {BLUESKY_MOD_LABELER} from '#/state/session/additional-moderation-authorities'
import {useShellLayout} from '#/state/shell/shell-layout'
import {Takendown, useAccountSuspension} from '#/screens/Takendown'
import {atoms as a, useTheme} from '#/alf'
import {Button, ButtonText} from '#/components/Button'
import {SimpleInlineLinkText} from '#/components/Link'
import {Text} from '#/components/Typography'
import {IS_WEB} from '#/env'

export function SuspensionBanner() {
  const {_} = useLingui()
  const t = useTheme()
  const suspension = useAccountSuspension()
  const [opened, setOpened] = useState<'details' | 'appeal'>()
  const {footerHeight} = useShellLayout()
  const bottomStyle = useAnimatedStyle(() => ({bottom: footerHeight.get()}))

  if (!suspension) return null

  const position = IS_WEB ? a.fixed : a.absolute
  if (opened) {
    return (
      <View style={[position, a.inset_0, a.z_50, t.atoms.bg]}>
        <Takendown
          suspension={suspension}
          startAppealing={opened === 'appeal'}
          onDismiss={() => setOpened(undefined)}
        />
      </View>
    )
  }

  const label = suspension.label
  const isMirrored = label?.src === BLUESKY_MOD_LABELER

  return (
    <Animated.View
      style={[
        position,
        a.z_50,
        a.align_center,
        a.px_md,
        a.pb_md,
        a.pointer_events_box_none,
        {left: 0, right: 0},
        bottomStyle,
      ]}>
      <View
        testID="suspensionBanner"
        style={[
          a.w_full,
          a.p_md,
          a.gap_sm,
          a.rounded_md,
          a.border,
          t.atoms.bg,
          t.atoms.border_contrast_low,
          t.atoms.shadow_md,
          {maxWidth: 600},
        ]}>
        <Text style={[a.text_md, a.font_semi_bold, a.leading_snug]}>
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
              onPress={() => setOpened('appeal')}>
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
            onPress={() => setOpened('details')}>
            <ButtonText>
              <Trans>Details</Trans>
            </ButtonText>
          </Button>
        </View>
      </View>
    </Animated.View>
  )
}
