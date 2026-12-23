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
}: {
  size: number
  audience: Audience
}) {
  const t = useTheme()
  const [visible, setVisible] = useState(false)
  const label = useAudienceLabel(audience)
  const note = useAudienceNote(audience)
  const badge = size / 2

  useEffect(() => () => setVisible(false), [])

  const onPress = (e: GestureResponderEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setVisible(v => !v)
  }

  return (
    <View
      style={[
        a.absolute,
        a.rounded_full,
        t.atoms.shadow_sm,
        {right: 0, bottom: -(4 * size) / DRAWN_FOR},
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
            <HeartIcon width={badge * 0.65} fill={t.palette.white} />
          </Pressable>
        </Tooltip.Target>
        <Tooltip.BubbleText label={note}>{note}</Tooltip.BubbleText>
      </Tooltip.Outer>
    </View>
  )
}
