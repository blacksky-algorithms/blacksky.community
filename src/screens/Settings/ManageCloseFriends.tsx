import {Trans, useLingui} from '@lingui/react/macro'

import {closeFriendsOffered} from '#/lib/api/audience'
import {
  type CommonNavigatorParams,
  type NativeStackScreenProps,
} from '#/lib/routes/types'
import {NotFoundScreen} from '#/view/screens/NotFound'
import {atoms as a} from '#/alf'
import {CloseFriendsPicker} from '#/components/audience/CloseFriendsPicker'
import {ButtonIcon} from '#/components/Button'
import {SettingsGear2_Stroke2_Corner0_Rounded as SettingsIcon} from '#/components/icons/SettingsGear2'
import * as Layout from '#/components/Layout'
import {Link} from '#/components/Link'
import {useAnalytics} from '#/analytics'

type Props = NativeStackScreenProps<CommonNavigatorParams, 'ManageCloseFriends'>
export function ManageCloseFriendsScreen(_props: Props) {
  const ax = useAnalytics()
  const {t: l} = useLingui()
  return closeFriendsOffered(ax.features) ? (
    <Layout.Screen testID="manageCloseFriendsScreen">
      <Layout.Header.Outer>
        <Layout.Header.BackButton />
        <Layout.Header.Content>
          <Layout.Header.TitleText>
            <Trans>Close friends</Trans>
          </Layout.Header.TitleText>
        </Layout.Header.Content>
        <Layout.Header.Slot>
          <Link
            testID="closeFriendsSettingsLink"
            to={{screen: 'CloseFriendsSettings'}}
            label={l`Close Friends settings`}
            size="small"
            variant="ghost"
            color="secondary"
            shape="round"
            style={[a.justify_center]}>
            <ButtonIcon icon={SettingsIcon} size="lg" />
          </Link>
        </Layout.Header.Slot>
      </Layout.Header.Outer>
      <CloseFriendsPicker />
    </Layout.Screen>
  ) : (
    <NotFoundScreen />
  )
}
