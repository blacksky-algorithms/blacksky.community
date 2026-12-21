import type * as RN from 'react-native'
import {i18n} from '@lingui/core'
import {I18nProvider} from '@lingui/react'
import {render, screen} from '@testing-library/react-native'

import {FeedPage} from './FeedPage'

const mockHeaders: unknown[] = []

jest.mock('@react-navigation/native', () => ({
  useIsFocused: () => true,
  useNavigation: () => ({}),
}))
jest.mock('#/lib/hooks/useOpenComposer', () => ({
  useOpenComposer: () => ({openComposer: jest.fn()}),
}))
jest.mock('#/state/feed-feedback', () => ({
  FeedFeedbackProvider: ({children}: {children: React.ReactNode}) => children,
  useFeedFeedback: () => ({}),
}))
jest.mock('#/state/home-badge', () => ({useSetHomeBadge: () => jest.fn()}))
jest.mock('#/state/session', () => ({useSession: () => ({hasSession: false})}))
jest.mock('#/analytics', () => ({useAnalytics: () => ({})}))
jest.mock('#/features/followingV2/eligibility', () => ({
  isFollowingV2Eligible: () => true,
  isFollowingV2HomeDotEnabled: () => false,
}))
jest.mock('#/view/com/util/fab/FAB', () => ({FAB: () => null}))
jest.mock('#/view/com/util/load-latest/LoadLatestBtn', () => ({
  LoadLatestBtn: () => null,
}))
jest.mock('#/view/com/util/MainScrollProvider', () => ({
  MainScrollProvider: ({children}: {children: React.ReactNode}) => children,
}))
jest.mock('#/components/hooks/useHeaderOffset', () => ({
  useHeaderOffset: () => 0,
}))
jest.mock('#/components/HomeSuspensionNotice', () => {
  const {Text} = require('react-native') as typeof RN
  return {HomeSuspensionNotice: () => <Text>suspension notice</Text>}
})
jest.mock('./PostFeed', () => ({
  PostFeed: ({
    ListHeaderComponent,
  }: {
    ListHeaderComponent: () => React.ReactElement
  }) => {
    mockHeaders.push(ListHeaderComponent)
    return <ListHeaderComponent />
  },
}))

i18n.activate('en')

function renderPage(isPageFocused: boolean) {
  return (
    <I18nProvider i18n={i18n}>
      <FeedPage
        feed="following"
        isPageFocused={isPageFocused}
        isPageAdjacent={false}
        renderEmptyState={() => <></>}
        feedInfo={{uri: 'following'} as never}
      />
    </I18nProvider>
  )
}

describe('following v2 FeedPage header', () => {
  it('renders the suspension notice through one stable header component', () => {
    const {rerender} = render(renderPage(true))
    rerender(renderPage(false))

    expect(screen.getByText('suspension notice')).toBeTruthy()
    expect(mockHeaders.length).toBeGreaterThan(1)
    expect(new Set(mockHeaders).size).toBe(1)
  })
})
