import {useEffect, useState} from 'react'

import {useTheme} from '#/alf'
import {type Props as SVGIconProps} from '#/components/icons/common'
import * as Tooltip from '#/components/Tooltip'
import {PostControlButton, PostControlButtonIcon} from './PostControlButton'

/** Keeps a control's place in the row on a post where it does nothing. A press says so. */
export function DisabledControlButton({
  testID,
  label,
  icon,
  big,
}: {
  testID: string
  label: string
  icon: React.ComponentType<SVGIconProps>
  big?: boolean
}) {
  const t = useTheme()
  const [visible, setVisible] = useState(false)

  useEffect(() => () => setVisible(false), [])

  return (
    <Tooltip.Outer
      visible={visible}
      onVisibleChange={setVisible}
      position="top">
      <Tooltip.Target>
        <PostControlButton
          testID={testID}
          big={big}
          label={label}
          onPress={() => setVisible(v => !v)}>
          <PostControlButtonIcon
            icon={icon}
            style={{color: t.palette.contrast_300}}
          />
        </PostControlButton>
      </Tooltip.Target>
      <Tooltip.BubbleText label={label}>{label}</Tooltip.BubbleText>
    </Tooltip.Outer>
  )
}
