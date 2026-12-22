import {useEffect, useState} from 'react'
import {Keyboard, View} from 'react-native'
import {Trans, useLingui} from '@lingui/react/macro'

import {
  type ComposerAction,
  type ThreadDraft,
  threadHasPoll,
} from '#/view/com/composer/state/composer'
import {atoms as a, useTheme, web} from '#/alf'
import {Button, ButtonIcon, ButtonText} from '#/components/Button'
import * as Dialog from '#/components/Dialog'
import * as Toggle from '#/components/forms/Toggle'
import {TinyChevronBottom_Stroke2_Corner0_Rounded as TinyChevronIcon} from '#/components/icons/Chevron'
import {Earth_Stroke2_Corner0_Rounded as EarthIcon} from '#/components/icons/Globe'
import {Group3_Stroke2_Corner0_Rounded as GroupIcon} from '#/components/icons/Group'
import * as Toast from '#/components/Toast'
import * as Tooltip from '#/components/Tooltip'
import {Text} from '#/components/Typography'
import {IS_NATIVE} from '#/env'
import {useAudienceNudged} from '#/storage/hooks/audience-nudged'

type Audience = 'public' | 'mutuals'

export function AudienceBtn({
  thread,
  dispatch,
  onPressInteraction,
}: {
  thread: ThreadDraft
  dispatch: (action: ComposerAction) => void
  /** Opens who can interact with a public post, once this sheet has closed. */
  onPressInteraction: () => void
}) {
  const {t: l} = useLingui()
  const t = useTheme()
  const control = Dialog.useDialogControl()
  const [nudged, setNudged] = useAudienceNudged()
  const [showTooltip, setShowTooltip] = useState(false)
  const audience: Audience = thread.mutuals ? 'mutuals' : 'public'
  const label = thread.mutuals ? l`Mutuals` : l`Public`

  useEffect(() => {
    if (nudged) return
    const timeout = setTimeout(() => setShowTooltip(true), 1000)
    return () => clearTimeout(timeout)
  }, [nudged])

  const dismissTooltip = () => {
    setNudged(true)
    setShowTooltip(false)
  }

  const choose = (next: Audience) => {
    if (next === audience) return
    if (next === 'mutuals' && threadHasPoll(thread)) {
      Toast.show(
        l`Discussions are only available on public posts, so the discussion was removed.`,
        {type: 'info'},
      )
    }
    dispatch({type: 'set_post_target', target: next})
  }

  return (
    <>
      <Tooltip.Outer
        visible={showTooltip}
        onVisibleChange={visible => {
          if (!visible) dismissTooltip()
        }}
        position="top">
        <Tooltip.Target>
          <Button
            color={showTooltip ? 'primary_subtle' : 'secondary'}
            size="small"
            testID="openAudienceButton"
            onPress={() => {
              if (IS_NATIVE && Keyboard.isVisible()) Keyboard.dismiss()
              dismissTooltip()
              control.open()
            }}
            label={label}
            accessibilityHint={l`Opens a dialog to choose who can see this post`}>
            <ButtonIcon icon={thread.mutuals ? GroupIcon : EarthIcon} />
            <ButtonText numberOfLines={1} maxFontSizeMultiplier={2}>
              {label}
            </ButtonText>
            <ButtonIcon icon={TinyChevronIcon} size="2xs" />
          </Button>
        </Tooltip.Target>
        <Tooltip.BubbleText label={l`Choose your audience`}>
          <Trans>Choose your audience</Trans>
        </Tooltip.BubbleText>
      </Tooltip.Outer>
      <Dialog.Outer control={control} nativeOptions={{preventExpansion: true}}>
        <Dialog.Handle />
        <Dialog.ScrollableInner
          label={l`Who can see this?`}
          style={[web({maxWidth: 400}), a.w_full]}>
          <View style={[a.gap_lg]}>
            <Text style={[a.text_2xl, a.font_bold]}>
              <Trans>Who can see this?</Trans>
            </Text>
            <Toggle.Group
              label={l`Choose who can see this post`}
              type="radio"
              values={[audience]}
              onChange={values => choose(values[0] as Audience)}>
              <View style={[a.gap_sm]}>
                <Toggle.Item name="public" label={l`Public`}>
                  {({selected}) => (
                    <Toggle.Panel active={selected}>
                      <Toggle.Radio />
                      <Toggle.PanelText>
                        <Trans>Public</Trans>
                      </Toggle.PanelText>
                    </Toggle.Panel>
                  )}
                </Toggle.Item>
                {audience === 'public' && (
                  <Button
                    testID="audienceInteractionButton"
                    label={l`Who can interact`}
                    size="small"
                    variant="ghost"
                    color="secondary"
                    style={[a.justify_start]}
                    onPress={() => control.close(onPressInteraction)}>
                    <ButtonText>
                      <Trans>Who can interact</Trans>
                    </ButtonText>
                  </Button>
                )}
                <Toggle.Item name="mutuals" label={l`Mutuals`}>
                  {({selected}) => (
                    <Toggle.Panel active={selected}>
                      <Toggle.Radio />
                      <View style={[a.flex_1, a.gap_2xs]}>
                        <Toggle.PanelText>
                          <Trans>Mutuals</Trans>
                        </Toggle.PanelText>
                        <Text style={[t.atoms.text_contrast_medium]}>
                          <Trans>
                            Your mutuals can reply, like, and repost but not
                            quote post
                          </Trans>
                        </Text>
                      </View>
                    </Toggle.Panel>
                  )}
                </Toggle.Item>
              </View>
            </Toggle.Group>
            <Button
              testID="audienceDoneButton"
              label={l`Done`}
              size="large"
              color="primary"
              onPress={() => control.close()}>
              <ButtonText>
                <Trans>Done</Trans>
              </ButtonText>
            </Button>
          </View>
          <Dialog.Close />
        </Dialog.ScrollableInner>
      </Dialog.Outer>
    </>
  )
}
