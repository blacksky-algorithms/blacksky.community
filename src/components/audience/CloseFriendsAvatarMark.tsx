import {useEffect, useState} from 'react'
import {type GestureResponderEvent, Pressable, View} from 'react-native'
import Svg, {Circle, Defs, LinearGradient, Stop} from 'react-native-svg'
import {nanoid} from 'nanoid/non-secure'

import {atoms as a, tokens, useTheme} from '#/alf'
import {
  type Audience,
  useAudienceLabel,
  useAudienceNote,
} from '#/components/AudienceBadge'
import {GradientFill} from '#/components/GradientFill'
import {Heart2_Stroke2_Corner0_Rounded as HeartIcon} from '#/components/icons/Heart2'
import * as Tooltip from '#/components/Tooltip'

/** The avatar size the ring and the heart are drawn for; other sizes scale from it. */
const DRAWN_FOR = 42

/** Whether an avatar of this size is marked for a post with this audience. */
export function isMarkedForCloseFriends(
  audience: Audience | undefined,
  size: number,
): audience is Audience {
  return !!audience?.isCloseFriends && size >= 32
}

/** Whether the mark for this audience goes beside the author's name, as it does when no avatar of `avatarSize` carries it. */
export function isMarkedBesideName(
  audience: Audience | undefined,
  avatarSize = 0,
): audience is Audience {
  return !!audience && !isMarkedForCloseFriends(audience, avatarSize)
}

/** The gradient border around the avatar on a post for close friends. */
export function CloseFriendsRing({size}: {size: number}) {
  const [id] = useState(() => 'closeFriendsRing_' + nanoid())
  const width = Math.max(1, (1.5 * size) / DRAWN_FOR)
  return (
    <Svg
      testID="closeFriendsRing"
      width={size}
      height={size}
      style={[a.absolute, a.inset_0, a.pointer_events_none]}>
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          {tokens.gradients.primary.values.map(([offset, color]) => (
            <Stop key={offset} offset={offset} stopColor={color} />
          ))}
        </LinearGradient>
      </Defs>
      <Circle
        cx={size / 2}
        cy={size / 2}
        r={(size - width) / 2}
        fill="none"
        stroke={`url(#${id})`}
        strokeWidth={width}
      />
    </Svg>
  )
}

/** The heart on the avatar of a post for close friends. A press says who can see the post. */
export function CloseFriendsAvatarBadge({
  size,
  audience,
  raised,
}: {
  size: number
  audience: Audience
  /** Sits at the top of the avatar, clear of a badge at the bottom. */
  raised?: boolean
}) {
  const t = useTheme()
  const [visible, setVisible] = useState(false)
  const label = useAudienceLabel(audience)
  const note = useAudienceNote(audience)
  const badge = size / 2
  const overhang = (4 * size) / DRAWN_FOR

  useEffect(() => () => setVisible(false), [])

  const onPress = (e: GestureResponderEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setVisible(v => !v)
  }

  return (
    <View
      testID="closeFriendsAvatarBadgeFrame"
      style={[
        a.absolute,
        a.rounded_full,
        t.atoms.shadow_sm,
        {right: 0},
        raised ? {top: -overhang} : {bottom: -overhang},
      ]}>
      <Tooltip.Outer
        visible={visible}
        onVisibleChange={setVisible}
        position="top">
        <Tooltip.Target>
          <Pressable
            testID="closeFriendsAvatarBadge"
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityHint={note}
            hitSlop={8}
            onPress={onPress}
            style={[
              a.rounded_full,
              a.overflow_hidden,
              a.align_center,
              a.justify_center,
              {width: badge, height: badge},
            ]}>
            <GradientFill gradient={tokens.gradients.primary} />
            {/* On web the positioned gradient paints over an unpositioned sibling, whatever their order. */}
            <View
              testID="closeFriendsHeartLayer"
              style={{position: 'relative'}}>
              <HeartIcon width={badge * 0.65} fill={t.palette.white} />
            </View>
          </Pressable>
        </Tooltip.Target>
        <Tooltip.BubbleText label={note}>{note}</Tooltip.BubbleText>
      </Tooltip.Outer>
    </View>
  )
}
