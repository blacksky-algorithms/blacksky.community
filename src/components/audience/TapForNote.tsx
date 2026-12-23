import {useEffect, useState} from 'react'
import {
  type GestureResponderEvent,
  Pressable,
  type StyleProp,
  type ViewStyle,
} from 'react-native'

import * as Tooltip from '#/components/Tooltip'

/** A mark that says more when pressed. The press stays with the mark, so it never opens what the mark sits on. */
export function TapForNote({
  testID,
  label,
  note,
  style,
  showAfter,
  children,
}: {
  testID: string
  label: string
  note: string
  style?: StyleProp<ViewStyle>
  /** Shows the note by itself after this many milliseconds. */
  showAfter?: number
  children: React.ReactNode
}) {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (showAfter === undefined) return
    const timeout = setTimeout(() => setVisible(true), showAfter)
    return () => clearTimeout(timeout)
  }, [showAfter])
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
          testID={testID}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityHint={note}
          hitSlop={8}
          onPress={onPress}
          style={style}>
          {children}
        </Pressable>
      </Tooltip.Target>
      <Tooltip.BubbleText label={note}>{note}</Tooltip.BubbleText>
    </Tooltip.Outer>
  )
}
