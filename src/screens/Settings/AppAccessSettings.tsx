import {useEffect, useMemo, useState} from 'react'
import {View} from 'react-native'
import {msg} from '@lingui/core/macro'
import {Trans, useLingui} from '@lingui/react/macro'

import {
  appsNotBlocked,
  type AudienceApp,
  audienceAppName,
  CLOSE_FRIENDS,
} from '#/lib/api/audience'
import {useInitialNumToRender} from '#/lib/hooks/useInitialNumToRender'
import {
  type CommonNavigatorParams,
  type NativeStackScreenProps,
} from '#/lib/routes/types'
import {cleanError} from '#/lib/strings/errors'
import {
  useAudienceAppRuleQuery,
  useAudienceAppsQuery,
  useAudienceSpaceQuery,
  useCloseFriendsEnabled,
  useMutualsSpaceQuery,
  useRevokeAudienceAppMutation,
} from '#/state/queries/audience'
import {List} from '#/view/com/util/List'
import {NotFoundScreen} from '#/view/screens/NotFound'
import {atoms as a, useTheme} from '#/alf'
import {Button, ButtonIcon, ButtonText} from '#/components/Button'
import {Window_Stroke2_Corner2_Rounded as WindowIcon} from '#/components/icons/Window'
import * as Layout from '#/components/Layout'
import {ListFooter, ListMaybePlaceholder} from '#/components/Lists'
import {Loader} from '#/components/Loader'
import * as Prompt from '#/components/Prompt'
import * as Toast from '#/components/Toast'
import {Text} from '#/components/Typography'
import {useAnalytics} from '#/analytics'

export const APP_ACCESS_TITLE = msg`Apps with Mutuals access`
const APP_ACCESS_TITLE_WITH_CLOSE_FRIENDS = msg`Apps with Mutuals and Close Friends Access`

/** What the list of apps is called, which names Close Friends once this account can use it. */
export function useAppAccessTitle(): string {
  const {i18n} = useLingui()
  return i18n._(
    useCloseFriendsEnabled()
      ? APP_ACCESS_TITLE_WITH_CLOSE_FRIENDS
      : APP_ACCESS_TITLE,
  )
}

const keyExtractor = (app: AudienceApp) => app.clientId

type Props = NativeStackScreenProps<CommonNavigatorParams, 'AppAccessSettings'>
export function AppAccessSettingsScreen(_props: Props) {
  const ax = useAnalytics()
  return ax.features.enabled(ax.features.AudienceMutualsEnable) ? (
    <AppAccessSettings />
  ) : (
    <NotFoundScreen />
  )
}

function AppAccessSettings() {
  const {t: l} = useLingui()
  const title = useAppAccessTitle()
  const withCloseFriends = useCloseFriendsEnabled()
  const initialNumToRender = useInitialNumToRender()
  const space = useMutualsSpaceQuery()
  const closeFriendsSpace = useAudienceSpaceQuery(
    CLOSE_FRIENDS,
    withCloseFriends,
  )
  const rule = useAudienceAppRuleQuery()
  const {
    data,
    isLoading,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    error: listError,
    refetch: refetchApps,
  } = useAudienceAppsQuery()
  const {
    mutate: revoke,
    isPending,
    variables: revoking,
  } = useRevokeAudienceAppMutation()
  const revokeControl = Prompt.usePromptControl()
  const [chosen, setChosen] = useState<AudienceApp>()
  const [isPTRing, setIsPTRing] = useState(false)

  const loading =
    isLoading ||
    space.isLoading ||
    closeFriendsSpace.isLoading ||
    rule.isLoading
  const ruleError = space.error ?? closeFriendsSpace.error ?? rule.error
  const error = listError ?? ruleError
  // An app is shown only once it is known not to be blocked.
  const checked = !loading && !ruleError
  const apps = useMemo(
    () => (checked ? appsNotBlocked(data?.pages ?? [], rule.data) : []),
    [checked, data, rule.data],
  )

  // Every app on a page may be blocked already, leaving nothing to scroll.
  useEffect(() => {
    if (!checked || apps.length > 0 || listError) return
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage().catch(() => {})
  }, [
    checked,
    apps.length,
    listError,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  ])

  const refetch = () =>
    Promise.all([
      space.refetch(),
      withCloseFriends ? closeFriendsSpace.refetch() : undefined,
      rule.refetch(),
      refetchApps(),
    ])
  const onRefresh = async () => {
    setIsPTRing(true)
    await refetch().catch(() => {})
    setIsPTRing(false)
  }
  const onEndReached = () => {
    if (isFetchingNextPage || !hasNextPage || error) return
    void fetchNextPage().catch(() => {})
  }
  const onAsk = (app: AudienceApp) => {
    setChosen(app)
    revokeControl.open()
  }
  const onRevoke = () => {
    if (!chosen) return
    revoke(chosen.clientId, {
      onError: failure => Toast.show(cleanError(failure), {type: 'error'}),
    })
  }
  const chosenName = chosen ? audienceAppName(chosen.clientId) : ''

  return (
    <Layout.Screen testID="appAccessScreen">
      <Layout.Header.Outer>
        <Layout.Header.BackButton />
        <Layout.Header.Content>
          <Layout.Header.TitleText>
            <Trans>Privacy and Security</Trans>
          </Layout.Header.TitleText>
        </Layout.Header.Content>
        <Layout.Header.Slot />
      </Layout.Header.Outer>
      {apps.length < 1 ? (
        <ListMaybePlaceholder
          isLoading={loading || (!error && !!hasNextPage)}
          isError={!!error}
          emptyType="results"
          emptyTitle={title}
          emptyMessage={
            withCloseFriends
              ? l`No apps have access to your Mutuals or Close Friends posts`
              : l`No apps have access to your Mutuals posts`
          }
          errorMessage={cleanError(error)}
          onRetry={error ? refetch : undefined}
          sideBorders={false}
          useEmptyState={true}
          emptyStateIcon={WindowIcon}
        />
      ) : (
        <List
          data={apps}
          renderItem={({item}: {item: AudienceApp}) => (
            <AppRow
              app={item}
              isRevoking={isPending && revoking === item.clientId}
              disabled={isPending}
              onRevoke={onAsk}
            />
          )}
          keyExtractor={keyExtractor}
          ListHeaderComponent={<SectionTitle />}
          refreshing={isPTRing}
          onRefresh={() => void onRefresh()}
          onEndReached={onEndReached}
          onEndReachedThreshold={4}
          ListFooterComponent={
            <ListFooter
              isFetchingNextPage={isFetchingNextPage}
              error={cleanError(error)}
              onRetry={fetchNextPage}
            />
          }
          desktopFixedHeight
          initialNumToRender={initialNumToRender}
          windowSize={11}
          sideBorders={false}
        />
      )}
      <Prompt.Basic
        control={revokeControl}
        title={l`Revoke App Access`}
        description={
          withCloseFriends
            ? l`Remove ${chosenName}'s access to your Mutuals and Close Friends`
            : l`Remove ${chosenName}'s access to your Mutuals posts`
        }
        confirmButtonCta={l`Revoke Access`}
        confirmButtonColor="negative"
        onConfirm={onRevoke}
      />
    </Layout.Screen>
  )
}

function SectionTitle() {
  const title = useAppAccessTitle()
  const t = useTheme()
  return (
    <Text
      style={[
        a.px_xl,
        a.pt_lg,
        a.pb_sm,
        a.text_md,
        a.font_semi_bold,
        t.atoms.text_contrast_medium,
      ]}>
      {title}
    </Text>
  )
}

function AppRow({
  app,
  isRevoking,
  disabled,
  onRevoke,
}: {
  app: AudienceApp
  isRevoking: boolean
  disabled: boolean
  onRevoke: (app: AudienceApp) => void
}) {
  const {t: l, i18n} = useLingui()
  const t = useTheme()
  const name = audienceAppName(app.clientId)
  const granted = new Date(app.grantedAt)
  return (
    <View
      testID={`appAccessRow-${app.clientId}`}
      style={[a.flex_row, a.align_center, a.gap_md, a.px_xl, a.py_md]}>
      <View style={[a.flex_1, a.gap_2xs]}>
        <Text style={[a.text_md, a.font_semi_bold, a.leading_snug]}>
          {name}
        </Text>
        {!Number.isNaN(granted.getTime()) && (
          <Text
            style={[a.text_sm, a.leading_snug, t.atoms.text_contrast_medium]}>
            <Trans>
              Access granted on {i18n.date(granted, {dateStyle: 'medium'})}
            </Trans>
          </Text>
        )}
      </View>
      <Button
        testID={`revokeAppButton-${app.clientId}`}
        label={l`Revoke ${name}'s access`}
        size="small"
        color="primary"
        disabled={disabled}
        onPress={() => onRevoke(app)}>
        {isRevoking ? (
          <ButtonIcon icon={Loader} />
        ) : (
          <ButtonText>
            <Trans>Revoke</Trans>
          </ButtonText>
        )}
      </Button>
    </View>
  )
}
