import {Trans} from '@lingui/react/macro'

import {closeFriendsOffered} from '#/lib/api/audience'
import {
  type CommonNavigatorParams,
  type NativeStackScreenProps,
} from '#/lib/routes/types'
import {NotFoundScreen} from '#/view/screens/NotFound'
import {CloseFriendsPicker} from '#/components/audience/CloseFriendsPicker'
import * as Layout from '#/components/Layout'
import {useAnalytics} from '#/analytics'

type Props = NativeStackScreenProps<CommonNavigatorParams, 'ManageCloseFriends'>
export function ManageCloseFriendsScreen(_props: Props) {
  const ax = useAnalytics()
  return closeFriendsOffered(ax.features) ? (
    <Layout.Screen testID="manageCloseFriendsScreen">
      <Layout.Header.Outer>
        <Layout.Header.BackButton />
        <Layout.Header.Content>
          <Layout.Header.TitleText>
            <Trans>Close friends</Trans>
          </Layout.Header.TitleText>
        </Layout.Header.Content>
        <Layout.Header.Slot />
      </Layout.Header.Outer>
      <CloseFriendsPicker />
    </Layout.Screen>
  ) : (
    <NotFoundScreen />
  )
}
