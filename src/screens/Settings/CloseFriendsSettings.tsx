import {Trans, useLingui} from '@lingui/react/macro'

import {CLOSE_FRIENDS} from '#/lib/api/audience'
import {
  type CommonNavigatorParams,
  type NativeStackScreenProps,
} from '#/lib/routes/types'
import {cleanError} from '#/lib/strings/errors'
import {
  useAudienceSpaceQuery,
  useDeleteAudienceSpaceMutation,
} from '#/state/queries/audience'
import {NotFoundScreen} from '#/view/screens/NotFound'
import * as SettingsList from '#/screens/Settings/components/SettingsList'
import {atoms as a, useTheme} from '#/alf'
import {Heart2_Stroke2_Corner0_Rounded as HeartIcon} from '#/components/icons/Heart2'
import {PeopleRemove2_Stroke1_Corner0_Rounded as PeopleRemoveIcon} from '#/components/icons/PeopleRemove2'
import {Trash_Stroke2_Corner0_Rounded as TrashIcon} from '#/components/icons/Trash'
import * as Layout from '#/components/Layout'
import {Loader} from '#/components/Loader'
import * as Prompt from '#/components/Prompt'
import * as Toast from '#/components/Toast'
import {Text} from '#/components/Typography'
import {useAnalytics} from '#/analytics'

type Props = NativeStackScreenProps<
  CommonNavigatorParams,
  'CloseFriendsSettings'
>
export function CloseFriendsSettingsScreen(_props: Props) {
  const ax = useAnalytics()
  return ax.features.enabled(ax.features.AudienceCloseFriendsEnable) ? (
    <CloseFriendsSettings />
  ) : (
    <NotFoundScreen />
  )
}

function CloseFriendsSettings() {
  const {t: l} = useLingui()
  const t = useTheme()
  const {data: space} = useAudienceSpaceQuery(CLOSE_FRIENDS)
  const {mutate: deleteSpace, isPending: isDeleting} =
    useDeleteAudienceSpaceMutation(CLOSE_FRIENDS)
  const deleteControl = Prompt.usePromptControl()

  const onDelete = () => {
    if (!space) return
    deleteSpace(space, {
      onSuccess: () => Toast.show(l`Your posts for close friends were deleted`),
      onError: error => Toast.show(cleanError(error), {type: 'error'}),
    })
  }

  return (
    <Layout.Screen testID="closeFriendsSettingsScreen">
      <Layout.Header.Outer>
        <Layout.Header.BackButton />
        <Layout.Header.Content>
          <Layout.Header.TitleText>
            <Trans>Close Friends</Trans>
          </Layout.Header.TitleText>
        </Layout.Header.Content>
        <Layout.Header.Slot />
      </Layout.Header.Outer>
      <Layout.Content>
        <SettingsList.Container>
          <SettingsList.Item>
            <Text
              style={[a.flex_1, a.leading_snug, t.atoms.text_contrast_medium]}>
              <Trans>
                Close friends are the mutuals you choose. A post for close
                friends is seen only by them. Nobody else can see who you chose.
              </Trans>
            </Text>
          </SettingsList.Item>
          <SettingsList.LinkItem
            testID="manageCloseFriendsLink"
            to={{screen: 'ManageCloseFriends'}}
            label={l`Choose your close friends`}>
            <SettingsList.ItemIcon icon={HeartIcon} />
            <SettingsList.ItemText>
              <Trans>Choose your close friends</Trans>
            </SettingsList.ItemText>
          </SettingsList.LinkItem>
          <SettingsList.LinkItem
            testID="closeFriendsLeftLink"
            to={{screen: 'CloseFriendsLeft'}}
            label={l`Close Friends lists you left`}>
            <SettingsList.ItemIcon icon={PeopleRemoveIcon} />
            <SettingsList.ItemText>
              <Trans>Close Friends lists you left</Trans>
            </SettingsList.ItemText>
          </SettingsList.LinkItem>
          {space ? (
            <>
              <SettingsList.Divider />
              <SettingsList.PressableItem
                testID="deleteCloseFriendsPostsButton"
                destructive
                disabled={isDeleting}
                label={l`Delete all my Close Friends posts`}
                onPress={() => deleteControl.open()}>
                <SettingsList.ItemIcon icon={TrashIcon} />
                <SettingsList.ItemText>
                  <Trans>Delete all my Close Friends posts</Trans>
                </SettingsList.ItemText>
                {isDeleting && <Loader />}
              </SettingsList.PressableItem>
            </>
          ) : null}
        </SettingsList.Container>
      </Layout.Content>
      <Prompt.Basic
        control={deleteControl}
        title={l`Delete all your Close Friends posts?`}
        description={l`Every post you made for close friends is deleted, in this app and any other. Replies to them can no longer be seen. Who you chose stays as it is. This cannot be undone.`}
        confirmButtonCta={l`Delete`}
        confirmButtonColor="negative"
        onConfirm={onDelete}
      />
    </Layout.Screen>
  )
}
