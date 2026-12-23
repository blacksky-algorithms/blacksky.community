import {useTheme} from '#/alf'
import {type Props as SVGIconProps} from '#/components/icons/common'
import {PostControlButton, PostControlButtonIcon} from './PostControlButton'

/** Keeps a control's place in the row on a post where it does nothing. */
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
  return (
    <PostControlButton testID={testID} big={big} label={label} disabled>
      <PostControlButtonIcon
        icon={icon}
        style={{color: t.palette.contrast_300}}
      />
    </PostControlButton>
  )
}
