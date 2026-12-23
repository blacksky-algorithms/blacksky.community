import {StyleSheet} from 'react-native'
import {fireEvent, render, within} from '@testing-library/react-native'

jest.mock('react-native-svg', () => {
  const {View} = require('react-native')
  const Part = ({children}: {children?: React.ReactNode}) => children ?? null
  return {
    __esModule: true,
    default: View,
    Circle: (props: object) => (
      <View testID="closeFriendsRingStroke" {...props} />
    ),
    Defs: Part,
    LinearGradient: Part,
    Stop: () => null,
  }
})
jest.mock('nanoid/non-secure', () => ({nanoid: () => 'id'}))
jest.mock('#/alf', () => ({
  atoms: new Proxy({}, {get: () => ({})}),
  tokens: {
    gradients: {
      primary: {
        values: [
          [0, '#464985'],
          [1, '#8686FF'],
        ],
      },
    },
  },
  useTheme: () => ({atoms: {shadow_sm: {}}, palette: {white: '#F8FAF9'}}),
}))
jest.mock('#/components/AudienceBadge', () => ({
  useAudienceLabel: () => 'Close Friends',
  useAudienceNote: ({ownerHandle}: {ownerHandle?: string}) =>
    `Close Friends of @${ownerHandle} can see this post`,
}))
jest.mock('#/components/GradientFill', () => ({GradientFill: () => null}))
jest.mock('#/components/icons/Heart2', () => {
  const {View} = require('react-native')
  return {
    Heart2_Stroke2_Corner0_Rounded: (props: object) => (
      <View testID="closeFriendsHeart" {...props} />
    ),
  }
})
jest.mock('#/components/Tooltip', () => {
  const {Text, View} = require('react-native')
  const {createContext, useContext} =
    jest.requireActual<typeof import('react')>('react')
  const Shown = createContext(false)
  return {
    Outer: ({
      visible,
      children,
    }: {
      visible: boolean
      children: React.ReactNode
    }) => (
      <Shown.Provider value={visible}>
        <View>{children}</View>
      </Shown.Provider>
    ),
    Target: ({children}: {children: React.ReactNode}) => children,
    BubbleText: ({children}: {children: React.ReactNode}) =>
      useContext(Shown) ? <Text testID="tooltip">{children}</Text> : null,
  }
})

import {
  CloseFriendsAvatarBadge,
  CloseFriendsRing,
  isMarkedBesideName,
  isMarkedForCloseFriends,
} from '../CloseFriendsAvatarMark'

describe('isMarkedForCloseFriends', () => {
  it.each([
    [{isCloseFriends: true}, 42, true],
    [{isCloseFriends: true}, 32, true],
    [{isCloseFriends: true}, 24, false],
    [{isCloseFriends: false}, 42, false],
    [{}, 42, false],
    [undefined, 42, false],
  ])('%j at %i: %s', (audience, size, marked) => {
    expect(isMarkedForCloseFriends(audience, size)).toBe(marked)
  })
})

describe('isMarkedBesideName', () => {
  it.each([
    [{isCloseFriends: true}, 42, false],
    [{isCloseFriends: true}, 24, true],
    [{isCloseFriends: true}, undefined, true],
    [{isCloseFriends: false}, 42, true],
    [{}, undefined, true],
    [undefined, 42, false],
  ])('%j beside a %s avatar: %s', (audience, size, beside) => {
    expect(isMarkedBesideName(audience, size)).toBe(beside)
  })
})

describe('CloseFriendsRing', () => {
  it.each([
    [42, 1.5, 20.25],
    [84, 3, 40.5],
  ])('scales its border with a %i avatar', (size, strokeWidth, r) => {
    const {getByTestId} = render(<CloseFriendsRing size={size} />)

    expect(getByTestId('closeFriendsRing').props).toMatchObject({
      width: size,
      height: size,
    })
    expect(getByTestId('closeFriendsRingStroke').props).toMatchObject({
      cx: size / 2,
      cy: size / 2,
      r,
      strokeWidth,
      stroke: 'url(#closeFriendsRing_id)',
      fill: 'none',
    })
  })
})

describe('CloseFriendsAvatarBadge', () => {
  const audience = {ownerHandle: 'alice.test', isCloseFriends: true}

  it('is half the avatar wide, with a white heart', () => {
    const {getByTestId} = render(
      <CloseFriendsAvatarBadge size={42} audience={audience} />,
    )

    expect(
      StyleSheet.flatten(getByTestId('closeFriendsAvatarBadge').props.style),
    ).toMatchObject({width: 21, height: 21})
    expect(getByTestId('closeFriendsHeart').props).toMatchObject({
      width: 21 * 0.65,
      fill: '#F8FAF9',
    })
  })

  it('draws the heart in a positioned layer, so the gradient cannot cover it on web', () => {
    const {getByTestId} = render(
      <CloseFriendsAvatarBadge size={42} audience={audience} />,
    )
    const layer = getByTestId('closeFriendsHeartLayer')

    expect(layer.props.style).toEqual({position: 'relative'})
    expect(within(layer).getByTestId('closeFriendsHeart')).toBeTruthy()
  })

  it.each([
    [false, {bottom: -4}],
    [true, {top: -4}],
  ])('hangs off the avatar, at the top when raised: %s', (raised, edge) => {
    const {getByTestId} = render(
      <CloseFriendsAvatarBadge size={42} audience={audience} raised={raised} />,
    )

    expect(
      StyleSheet.flatten(
        getByTestId('closeFriendsAvatarBadgeFrame').props.style,
      ),
    ).toEqual({right: 0, ...edge})
  })

  it('says who can see the post when tapped, and stops saying so on the next tap', () => {
    const {getByTestId, queryByTestId} = render(
      <CloseFriendsAvatarBadge size={42} audience={audience} />,
    )
    const badge = getByTestId('closeFriendsAvatarBadge')
    const event = {preventDefault: jest.fn(), stopPropagation: jest.fn()}

    expect(badge.props).toMatchObject({
      accessibilityLabel: 'Close Friends',
      accessibilityHint: 'Close Friends of @alice.test can see this post',
    })
    expect(queryByTestId('tooltip')).toBeNull()

    fireEvent.press(badge, event)
    expect(getByTestId('tooltip').props.children).toBe(
      'Close Friends of @alice.test can see this post',
    )

    fireEvent.press(badge, event)
    expect(queryByTestId('tooltip')).toBeNull()
  })

  it('keeps a tap from opening the profile or the post around it', () => {
    const {getByTestId} = render(
      <CloseFriendsAvatarBadge size={42} audience={audience} />,
    )
    const event = {preventDefault: jest.fn(), stopPropagation: jest.fn()}

    fireEvent.press(getByTestId('closeFriendsAvatarBadge'), event)

    expect(event.preventDefault).toHaveBeenCalled()
    expect(event.stopPropagation).toHaveBeenCalled()
  })
})
