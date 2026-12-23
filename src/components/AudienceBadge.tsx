import {useEffect, useState} from 'react'
import {type GestureResponderEvent, Pressable, View} from 'react-native'
import {Trans, useLingui} from '@lingui/react/macro'

import {audienceOwnerOf, isLimitedView} from '#/lib/api/audience'
import {sanitizeHandle} from '#/lib/strings/handles'
import {atoms as a, useTheme} from '#/alf'
import {useOnScreenBlur} from '#/components/hooks/useOnScreenBlur'
import {ChevronBottom_Stroke2_Corner0_Rounded as ChevronDown} from '#/components/icons/Chevron'
import {Group3_Stroke2_Corner0_Rounded as GroupIcon} from '#/components/icons/Group'
import {Handshake_Stroke2_Corner2_Rounded as HandshakeIcon} from '#/components/icons/Handshake'
import * as Tooltip from '#/components/Tooltip'
import {Text} from '#/components/Typography'

type Audience = {
  /** Whose mutuals: the owner of the space, when that is known. */
  ownerHandle?: string
  isReply?: boolean
  isLimitedView?: boolean
}

/** Says who can see a post or reply that is for someone's mutuals. */
function useAudienceNote({
  ownerHandle,
  isReply,
  isLimitedView,
}: Audience): string {
  const {t: l} = useLingui()
  if (isLimitedView) {
    return l`You can see this post because it quotes yours. Its replies are for the author's mutuals.`
  }
  const owner = ownerHandle && sanitizeHandle(ownerHandle, '@')
  if (owner) {
    return isReply
      ? l`Mutuals of ${owner} can see this reply`
      : l`Mutuals of ${owner} can see this post`
  }
  return isReply
    ? l`Mutuals of the original poster can see this reply`
    : l`Mutuals of the author can see this post`
}

/** Who can see `post`, if it is for someone's mutuals. */
export function audienceOf(post: {
  uri: string
  author: {did: string; handle: string}
  viewer?: unknown
}): Audience | undefined {
  const owner = audienceOwnerOf(post.uri)
  if (!owner) return undefined
  const isAuthors = owner === post.author.did
  return {
    ownerHandle: isAuthors ? post.author.handle : undefined,
    isReply: !isAuthors,
    isLimitedView: isLimitedView(post),
  }
}

/** The mark beside an author's name on a post for someone's mutuals. */
export function AudienceIndicator(props: Audience) {
  const t = useTheme()
  const {t: l} = useLingui()
  const [visible, setVisible] = useState(false)
  const label = props.isLimitedView ? l`Limited view` : l`Mutuals`
  const note = useAudienceNote(props)

  useEffect(() => () => setVisible(false), [])
  useOnScreenBlur(() => setVisible(false))

  const onPress = (e: GestureResponderEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setVisible(v => !v)
  }

  return (
    <Tooltip.Outer
      visible={visible}
      onVisibleChange={setVisible}
      position="top">
      <Tooltip.Target>
        <Pressable
          testID="audienceIndicator"
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityHint={note}
          hitSlop={8}
          onPress={onPress}
          style={[a.rounded_full]}>
          <HandshakeIcon width={18} fill={t.palette.contrast_500} />
        </Pressable>
      </Tooltip.Target>
      <Tooltip.BubbleText label={note}>{note}</Tooltip.BubbleText>
    </Tooltip.Outer>
  )
}

export function AudienceBadge(props: Audience) {
  const t = useTheme()
  const {t: l} = useLingui()
  const [visible, setVisible] = useState(false)
  const label = props.isLimitedView ? l`Limited view` : l`Mutuals`
  const note = useAudienceNote(props)

  useEffect(() => () => setVisible(false), [])
  useOnScreenBlur(() => setVisible(false))

  return (
    <Tooltip.Outer
      visible={visible}
      onVisibleChange={setVisible}
      position="bottom">
      <Tooltip.Target>
        <Pressable
          testID="audienceBadge"
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityHint={note}
          onPress={() => setVisible(v => !v)}
          style={[
            a.flex_row,
            a.align_center,
            a.gap_xs,
            a.px_sm,
            a.py_2xs,
            a.rounded_full,
            {backgroundColor: t.palette.primary_500},
          ]}>
          <GroupIcon width={14} fill="#FFFFFF" />
          <ChevronDown width={10} fill="#FFFFFF" />
        </Pressable>
      </Tooltip.Target>
      <Tooltip.Content label={label}>
        <View style={[a.gap_xs, {maxWidth: 260}]}>
          <Text style={[a.font_bold]}>
            {props.isLimitedView ? (
              <Trans>Limited view</Trans>
            ) : (
              <Trans>Mutuals</Trans>
            )}
          </Text>
          <Text style={[t.atoms.text_contrast_high]}>{note}</Text>
        </View>
      </Tooltip.Content>
    </Tooltip.Outer>
  )
}
