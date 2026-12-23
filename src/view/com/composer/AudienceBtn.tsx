import {useEffect, useState} from 'react'
import {Keyboard, View} from 'react-native'
import {Trans, useLingui} from '@lingui/react/macro'

import {closeFriendsOffered} from '#/lib/api/audience'
import {useAudienceSupportedQuery} from '#/state/queries/audience'
import {
  type ComposerAction,
  type ThreadDraft,
  threadHasPoll,
} from '#/view/com/composer/state/composer'
import {atoms as a, useTheme, web} from '#/alf'
import {CloseFriendsPicker} from '#/components/audience/CloseFriendsPicker'
import {MutualsList} from '#/components/audience/MutualsList'
import {Button, ButtonIcon, ButtonText} from '#/components/Button'
import * as Dialog from '#/components/Dialog'
import * as Toggle from '#/components/forms/Toggle'
import {TinyChevronBottom_Stroke2_Corner0_Rounded as TinyChevronIcon} from '#/components/icons/Chevron'
import {type Props as SVGIconProps} from '#/components/icons/common'
import {
  Earth_Stroke2_Corner0_Rounded as EarthIcon,
  Globe_Stroke2_Corner0_Rounded as GlobeIcon,
} from '#/components/icons/Globe'
import {Handshake_Stroke2_Corner2_Rounded as HandshakeIcon} from '#/components/icons/Handshake'
import {Heart2_Stroke2_Corner0_Rounded as HeartIcon} from '#/components/icons/Heart2'
import * as Toast from '#/components/Toast'
import * as Tooltip from '#/components/Tooltip'
import {Text} from '#/components/Typography'
import {useAnalytics} from '#/analytics'
import {IS_NATIVE} from '#/env'
import {useAudienceNudged} from '#/storage/hooks/audience-nudged'
import {
  type LastAudience as Audience,
  useLastAudience,
} from '#/storage/hooks/last-audience'

/** Lines a note up with its title, past the icon. */
const NOTE_INDENT = 32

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
  const ax = useAnalytics()
  const control = Dialog.useDialogControl()
  const reviewControl = Dialog.useDialogControl()
  const [nudged, setNudged] = useAudienceNudged()
  const [lastAudience, setLastAudience] = useLastAudience()
  const [chosen, setChosen] = useState<Audience>()
  const {data: supported} = useAudienceSupportedQuery()
  // Until the PDS has answered, nothing is held back.
  const unsupported = supported === false
  const [showTooltip, setShowTooltip] = useState(false)
  const audience: Audience = thread.closeFriends
    ? 'closeFriends'
    : thread.mutuals
      ? 'mutuals'
      : 'public'
  const [label, icon] = {
    public: [l`Public`, EarthIcon] as const,
    mutuals: [l`Mutuals`, HandshakeIcon] as const,
    closeFriends: [l`Close Friends`, HeartIcon] as const,
  }[audience]
  const canChooseCloseFriends = closeFriendsOffered(ax.features)
  const anyoneCanInteract =
    thread.threadgate.length === 1 &&
    thread.threadgate[0].type === 'everybody' &&
    !thread.postgate.embeddingRules?.length
  const interactionLabel = anyoneCanInteract
    ? l`Anyone can interact`
    : l`Interaction limited`
  const reviewLabel =
    audience === 'mutuals' ? l`Review Mutuals` : l`Review Close Friends`
  const unavailable = l`Feature unavailable on your PDS`

  useEffect(() => {
    if (nudged) return
    const timeout = setTimeout(() => setShowTooltip(true), 1000)
    return () => clearTimeout(timeout)
  }, [nudged])

  const dismissTooltip = () => {
    setNudged(true)
    setShowTooltip(false)
  }

  // Only an audience the PDS is known to hold is remembered, so that a new post never starts where it can't go.
  useEffect(() => {
    const next = unsupported
      ? 'public'
      : supported || chosen === 'public'
        ? chosen
        : undefined
    if (next && next !== lastAudience) setLastAudience(next)
  }, [supported, unsupported, chosen, lastAudience, setLastAudience])

  const choose = (next: Audience) => {
    if (next === audience) return
    setChosen(next)
    if (next !== 'public' && threadHasPoll(thread)) {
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
            <ButtonIcon icon={icon} />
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
              <View style={[a.gap_lg]}>
                <View style={[a.gap_md]}>
                  <Toggle.Item name="public" label={l`Public`}>
                    {() => (
                      <AudienceChoice
                        icon={GlobeIcon}
                        title={l`Public`}
                        note={l`Anyone`}
                      />
                    )}
                  </Toggle.Item>
                  {audience === 'public' && (
                    <View style={[a.flex_row, {paddingLeft: NOTE_INDENT}]}>
                      <Button
                        testID="audienceInteractionButton"
                        label={interactionLabel}
                        accessibilityHint={l`Opens a dialog to choose who can interact with this post`}
                        size="small"
                        color="secondary"
                        onPress={() => control.close(onPressInteraction)}>
                        <ButtonIcon icon={EarthIcon} />
                        <ButtonText>{interactionLabel}</ButtonText>
                        <ButtonIcon icon={TinyChevronIcon} size="2xs" />
                      </Button>
                    </View>
                  )}
                </View>
                {/* A post already for an audience stays there: moved to the public by itself, it would reach more people than it was written for. */}
                <Toggle.Item
                  name="mutuals"
                  label={l`Mutuals`}
                  disabled={unsupported}>
                  {() => (
                    <AudienceChoice
                      icon={HandshakeIcon}
                      title={l`Mutuals`}
                      note={
                        unsupported
                          ? unavailable
                          : l`People you follow who also follow you can see and interact with your post`
                      }
                      disabled={unsupported}
                    />
                  )}
                </Toggle.Item>
                {canChooseCloseFriends && (
                  <Toggle.Item
                    name="closeFriends"
                    label={l`Close Friends`}
                    disabled={unsupported}>
                    {() => (
                      <AudienceChoice
                        icon={HeartIcon}
                        title={l`Close Friends`}
                        note={
                          unsupported
                            ? unavailable
                            : l`Only mutuals you've selected can see and interact with your post`
                        }
                        disabled={unsupported}
                      />
                    )}
                  </Toggle.Item>
                )}
              </View>
            </Toggle.Group>
            {audience !== 'public' && (
              <Button
                testID={
                  audience === 'mutuals'
                    ? 'audienceReviewMutualsButton'
                    : 'audienceReviewCloseFriendsButton'
                }
                label={reviewLabel}
                size="large"
                color="secondary"
                onPress={() => control.close(reviewControl.open)}>
                <ButtonText>{reviewLabel}</ButtonText>
              </Button>
            )}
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
      <Dialog.Outer control={reviewControl} nativeOptions={{fullHeight: true}}>
        <Dialog.Handle />
        {audience === 'mutuals' ? (
          <MutualsList inDialog />
        ) : (
          <CloseFriendsPicker inDialog />
        )}
      </Dialog.Outer>
    </>
  )
}

function AudienceChoice({
  icon: Icon,
  title,
  note,
  disabled,
}: {
  icon: React.ComponentType<SVGIconProps>
  title: string
  note: string
  disabled?: boolean
}) {
  const t = useTheme()
  return (
    <View style={[a.flex_1, a.gap_2xs, disabled && {opacity: 0.5}]}>
      <View style={[a.flex_row, a.align_center, a.gap_sm]}>
        <Icon size="lg" style={[t.atoms.text_contrast_medium]} />
        <Text style={[a.flex_1, a.text_md, a.font_medium]}>{title}</Text>
        <Toggle.Radio />
      </View>
      <Text
        style={[
          a.text_sm,
          a.leading_snug,
          t.atoms.text_contrast_medium,
          {paddingLeft: NOTE_INDENT, paddingRight: NOTE_INDENT},
        ]}>
        {note}
      </Text>
    </View>
  )
}
