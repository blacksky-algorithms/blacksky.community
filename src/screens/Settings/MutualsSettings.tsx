import {Plural, Trans, useLingui} from '@lingui/react/macro'

import {
  type CommonNavigatorParams,
  type NativeStackScreenProps,
} from '#/lib/routes/types'
import {cleanError} from '#/lib/strings/errors'
import {
  useDeleteMutualsSpaceMutation,
  useMutualsQuery,
  useMutualsSpaceQuery,
} from '#/state/queries/audience'
import {NotFoundScreen} from '#/view/screens/NotFound'
import * as SettingsList from '#/screens/Settings/components/SettingsList'
import {atoms as a, useTheme} from '#/alf'
import {Group3_Stroke2_Corner0_Rounded as GroupIcon} from '#/components/icons/Group'
import {Trash_Stroke2_Corner0_Rounded as TrashIcon} from '#/components/icons/Trash'
import * as Layout from '#/components/Layout'
import {Loader} from '#/components/Loader'
import * as Prompt from '#/components/Prompt'
import * as Toast from '#/components/Toast'
import {Text} from '#/components/Typography'
import {useAnalytics} from '#/analytics'

type Props = NativeStackScreenProps<CommonNavigatorParams, 'MutualsSettings'>
export function MutualsSettingsScreen(_props: Props) {
  const ax = useAnalytics()
  return ax.features.enabled(ax.features.AudienceMutualsEnable) ? (
    <MutualsSettings />
  ) : (
    <NotFoundScreen />
  )
}

function MutualsSettings() {
  const {t: l} = useLingui()
  const t = useTheme()
  const {data: mutuals} = useMutualsQuery()
  const {data: space} = useMutualsSpaceQuery()
  const {mutate: deleteSpace, isPending: isDeleting} =
    useDeleteMutualsSpaceMutation()
  const deleteControl = Prompt.usePromptControl()
  const count = mutuals?.pages[0]?.count

  const onDelete = () => {
    if (!space) return
    deleteSpace(space, {
      onSuccess: () =>
        Toast.show(
          <Toast.Outer>
            <Toast.Icon icon={TrashIcon} />
            <Toast.Text>{l`Mutuals posts deleted`}</Toast.Text>
          </Toast.Outer>,
        ),
      onError: error => Toast.show(cleanError(error), {type: 'error'}),
    })
  }

  return (
    <Layout.Screen testID="mutualsSettingsScreen">
      <Layout.Header.Outer>
        <Layout.Header.BackButton />
        <Layout.Header.Content>
          <Layout.Header.TitleText>
            <Trans>Mutuals</Trans>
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
                Mutuals are the people you follow who follow you back. A post
                for mutuals is seen only by them.
              </Trans>
            </Text>
          </SettingsList.Item>
          <SettingsList.LinkItem
            testID="manageMutualsLink"
            to={{screen: 'ManageMutuals'}}
            label={l`Manage Mutuals`}>
            <SettingsList.ItemIcon icon={GroupIcon} />
            <SettingsList.ItemText>
              <Trans>Manage Mutuals</Trans>
            </SettingsList.ItemText>
            {count !== undefined && (
              <SettingsList.BadgeText>
                <Plural value={count} one="# Mutual" other="# Mutuals" />
              </SettingsList.BadgeText>
            )}
          </SettingsList.LinkItem>
          {space ? (
            <>
              <SettingsList.Divider />
              <SettingsList.PressableItem
                testID="deleteMutualsPostsButton"
                destructive
                disabled={isDeleting}
                label={l`Delete all my Mutuals posts`}
                onPress={() => deleteControl.open()}>
                <SettingsList.ItemIcon icon={TrashIcon} />
                <SettingsList.ItemText>
                  <Trans>Delete all my Mutuals posts</Trans>
                </SettingsList.ItemText>
                {isDeleting && <Loader />}
              </SettingsList.PressableItem>
            </>
          ) : null}
        </SettingsList.Container>
      </Layout.Content>
      <Prompt.Basic
        control={deleteControl}
        title={l`Delete all your Mutuals posts?`}
        description={l`All Mutuals posts will be deleted. This cannot be undone.`}
        confirmButtonCta={l`Delete`}
        confirmButtonColor="negative_subtle"
        onConfirm={onDelete}
      />
    </Layout.Screen>
  )
}
