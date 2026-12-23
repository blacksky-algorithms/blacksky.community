import {useEffect, useState} from 'react'
import {type GestureResponderEvent, Pressable, View} from 'react-native'
import {useLingui} from '@lingui/react/macro'

import {
  audienceOwnerOf,
  isCloseFriendsUri,
  isLimitedView,
} from '#/lib/api/audience'
import {sanitizeHandle} from '#/lib/strings/handles'
import {atoms as a, useTheme} from '#/alf'
import {ChevronBottom_Stroke2_Corner0_Rounded as ChevronDown} from '#/components/icons/Chevron'
import {Group3_Stroke2_Corner0_Rounded as GroupIcon} from '#/components/icons/Group'
import {Handshake_Stroke2_Corner2_Rounded as HandshakeIcon} from '#/components/icons/Handshake'
import {Heart2_Filled_Stroke2_Corner0_Rounded as HeartIcon} from '#/components/icons/Heart2'
import * as Tooltip from '#/components/Tooltip'
import {Text} from '#/components/Typography'

export type Audience = {
  /** Whose audience: the owner of the space, when that is known. */
  ownerHandle?: string
  isReply?: boolean
  isLimitedView?: boolean
  /** For the mutuals the owner chose as close friends, not for all of them. */
  isCloseFriends?: boolean
}

/** Says who can see a post or reply that is for someone's audience. */
export function useAudienceNote({
  ownerHandle,
  isReply,
  isLimitedView,
  isCloseFriends,
}: Audience): string {
  const {t: l} = useLingui()
  if (isLimitedView) {
    return isCloseFriends
      ? l`You can see this post because it quotes yours. Its replies are for the author's close friends.`
      : l`You can see this post because it quotes yours. Its replies are for the author's mutuals.`
  }
  const owner = ownerHandle && sanitizeHandle(ownerHandle, '@')
  if (isCloseFriends) {
    if (owner) {
      return isReply
        ? l`Close Friends of ${owner} can see this reply`
        : l`Close Friends of ${owner} can see this post`
    }
    return isReply
      ? l`Close Friends of the original poster can see this reply`
      : l`Close Friends of the author can see this post`
  }
  if (owner) {
    return isReply
      ? l`Mutuals of ${owner} can see this reply`
      : l`Mutuals of ${owner} can see this post`
  }
  return isReply
    ? l`Mutuals of the original poster can see this reply`
    : l`Mutuals of the author can see this post`
}

/** What the mark for an audience is called. */
export function useAudienceLabel({
  isLimitedView,
  isCloseFriends,
}: Audience): string {
  const {t: l} = useLingui()
  if (isLimitedView) return l`Limited view`
  return isCloseFriends ? l`Close Friends` : l`Mutuals`
}

/** Who can see `post`, if it is for someone's audience. */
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
    isCloseFriends: isCloseFriendsUri(post.uri),
  }
}

/** The mark beside an author's name on a post for someone's audience. */
export function AudienceIndicator(props: Audience) {
  const t = useTheme()
  const [visible, setVisible] = useState(false)
  const label = useAudienceLabel(props)
  const note = useAudienceNote(props)

  useEffect(() => () => setVisible(false), [])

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
          {props.isCloseFriends ? (
            <HeartIcon width={18} gradient="primary" />
          ) : (
            <HandshakeIcon width={18} fill={t.palette.contrast_500} />
          )}
        </Pressable>
      </Tooltip.Target>
      <Tooltip.BubbleText label={note}>{note}</Tooltip.BubbleText>
    </Tooltip.Outer>
  )
}

export function AudienceBadge(props: Audience) {
  const t = useTheme()
  const [visible, setVisible] = useState(false)
  const label = useAudienceLabel(props)
  const note = useAudienceNote(props)

  useEffect(() => () => setVisible(false), [])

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
          {props.isCloseFriends ? (
            <HeartIcon width={14} fill="#FFFFFF" />
          ) : (
            <GroupIcon width={14} fill="#FFFFFF" />
          )}
          <ChevronDown width={10} fill="#FFFFFF" />
        </Pressable>
      </Tooltip.Target>
      <Tooltip.Content label={label}>
        <View style={[a.gap_xs, {maxWidth: 260}]}>
          <Text style={[a.font_bold]}>{label}</Text>
          <Text style={[t.atoms.text_contrast_high]}>{note}</Text>
        </View>
      </Tooltip.Content>
    </Tooltip.Outer>
  )
}
