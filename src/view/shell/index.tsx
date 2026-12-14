import {useCallback, useEffect} from 'react'
import {BackHandler, useWindowDimensions, View} from 'react-native'
import {Drawer} from 'react-native-drawer-layout'
import {useSafeAreaInsets} from 'react-native-safe-area-context'
import {NavigationBar} from 'expo-navigation-bar'
import {StatusBar} from 'expo-status-bar'
import {BottomSheetOutlet} from '@bsky.app/bottom-sheet'
import {updateActiveViewAsync} from '@bsky.app/expo-bluesky-swiss-army/src/VisibilityView'
import {useNavigation, useNavigationState} from '@react-navigation/native'

import {useDedupe} from '#/lib/hooks/useDedupe'
import {useIntentHandler} from '#/lib/hooks/useIntentHandler'
import {useNotificationsHandler} from '#/lib/hooks/useNotificationHandler'
import {useOTAUpdateRecovery} from '#/lib/hooks/useOTAUpdates'
import {useNotificationsRegistration} from '#/lib/notifications/notifications'
import {isStateAtTabRoot} from '#/lib/routes/helpers'
import {AppviewFallbackController} from '#/state/appview-fallback-controller'
import {useDialogFullyExpandedCountContext} from '#/state/dialogs'
import {useProfileEnrichment} from '#/state/queries/profile-enrichment'
import {useSession} from '#/state/session'
import {
  useIsDrawerOpen,
  useIsDrawerSwipeDisabled,
  useSetDrawerOpen,
} from '#/state/shell'
import {useCloseAnyActiveElement} from '#/state/util'
import {ErrorBoundary} from '#/view/com/util/ErrorBoundary'
import {SuspensionBanner} from '#/view/shell/SuspensionBanner'
import {Deactivated} from '#/screens/Deactivated'
import {Takendown, useTakendownScreen} from '#/screens/Takendown'
import {atoms as a, select, useBreakpoints, useTheme} from '#/alf'
import {setSystemUITheme} from '#/alf/util/systemUI'
import {EmailDialog} from '#/components/dialogs/EmailDialog'
import {InAppBrowserConsentDialog} from '#/components/dialogs/InAppBrowserConsent'
import {LinkWarningDialog} from '#/components/dialogs/LinkWarning'
import {MutedWordsDialog} from '#/components/dialogs/MutedWords'
import {SigninDialog} from '#/components/dialogs/Signin'
import {Lightbox} from '#/components/Lightbox'
import {GlobalReportDialog} from '#/components/moderation/ReportDialog'
import {Outlet as PortalOutlet} from '#/components/Portal'
import {PassiveAnalytics} from '#/analytics/PassiveAnalytics'
import {IS_ANDROID, IS_IOS, IS_LIQUID_GLASS} from '#/env'
import {RoutesContainer, TabsNavigator} from '#/Navigation'
import {Composer} from './Composer'
import {DrawerContent} from './Drawer'

function ShellInner() {
  const insets = useSafeAreaInsets()

  const closeAnyActiveElement = useCloseAnyActiveElement()

  useNotificationsRegistration()
  useNotificationsHandler()
  useProfileEnrichment()

  useEffect(() => {
    if (IS_ANDROID) {
      const listener = BackHandler.addEventListener('hardwareBackPress', () => {
        return closeAnyActiveElement()
      })

      return () => {
        listener.remove()
      }
    }
  }, [closeAnyActiveElement])

  // HACK
  // expo-video doesn't like it when you try and move a `player` to another `VideoView`. Instead, we need to actually
  // unregister that player to let the new screen register it. This is only a problem on Android, so we only need to
  // apply it there.
  // The `state` event should only fire whenever we push or pop to a screen, and should not fire consecutively quickly.
  // To be certain though, we will also dedupe these calls.
  const navigation = useNavigation()
  const dedupe = useDedupe(1000)
  useEffect(() => {
    if (!IS_ANDROID) return
    const onFocusOrBlur = () => {
      setTimeout(() => {
        dedupe(updateActiveViewAsync)
      }, 500)
    }
    navigation.addListener('state', onFocusOrBlur)
    return () => {
      navigation.removeListener('state', onFocusOrBlur)
    }
  }, [dedupe, navigation])

  const drawerLayout = useCallback(
    ({children}: {children: React.ReactNode}) => (
      <DrawerLayout>{children}</DrawerLayout>
    ),
    [],
  )

  return (
    <>
      <View style={[a.h_full]}>
        <ErrorBoundary
          style={{paddingTop: insets.top, paddingBottom: insets.bottom}}>
          <TabsNavigator layout={drawerLayout} />
        </ErrorBoundary>
      </View>
      <AppviewFallbackController />
      <Composer />
      <MutedWordsDialog />
      <SigninDialog />
      <EmailDialog />
      <InAppBrowserConsentDialog />
      <LinkWarningDialog />
      <Lightbox />
      <GlobalReportDialog />

      <PortalOutlet />
      <BottomSheetOutlet />
    </>
  )
}

function DrawerLayout({children}: {children: React.ReactNode}) {
  const t = useTheme()
  const isDrawerOpen = useIsDrawerOpen()
  const setIsDrawerOpen = useSetDrawerOpen()
  const isDrawerSwipeDisabled = useIsDrawerSwipeDisabled()
  const winDim = useWindowDimensions()
  const {gtMobile} = useBreakpoints()
  const hasTabletSidebar = gtMobile

  const canGoBack = useNavigationState(state => !isStateAtTabRoot(state))
  const {hasSession} = useSession()

  const swipeEnabled =
    !hasTabletSidebar && !canGoBack && hasSession && !isDrawerSwipeDisabled

  useEffect(() => {
    if (hasTabletSidebar && isDrawerOpen) {
      setIsDrawerOpen(false)
    }
  }, [hasTabletSidebar, isDrawerOpen, setIsDrawerOpen])

  const renderDrawerContent = useCallback(() => <DrawerContent />, [])
  const onOpenDrawer = useCallback(
    () => setIsDrawerOpen(true),
    [setIsDrawerOpen],
  )
  const onCloseDrawer = useCallback(
    () => setIsDrawerOpen(false),
    [setIsDrawerOpen],
  )

  return (
    <Drawer
      renderDrawerContent={renderDrawerContent}
      drawerStyle={{width: Math.min(400, winDim.width * 0.8)}}
      configureGestureHandler={handler => {
        if (swipeEnabled) {
          if (isDrawerOpen) {
            return {...handler, activeOffsetX: [-1, 1]}
          } else {
            return {
              ...handler,
              /*
               * Any movement to the left is a pager swipe, so fail the drawer
               * gesture immediately.
               */
              failOffsetX: -1,
              /*
               * Don't rush declaring that a movement to the right is a drawer
               * swipe. It could be a vertical scroll, or a slow horizontal
               * carousel swipe. On Android a child's `block` relation only
               * holds the drawer off once the native scroll has activated,
               * which on a slow swipe doesn't happen until movement crosses
               * the native touch slop (~8-16px). Activating the drawer below
               * that lets a slow carousel swipe pop the drawer open (APP-2119),
               * so require more travel before claiming on Android.
               */
              activeOffsetX: IS_ANDROID ? 20 : 5,
            }
          }
        } else {
          /*
           * Fail the gesture immediately and skip the edge peek on touch-down.
           * This seems more reliable than the `swipeEnabled` prop alone, which
           * may freeze after toggling off/on.
           */
          return {
            ...handler,
            onBegin: undefined,
            failOffsetX: [0, 0],
            failOffsetY: [0, 0],
          }
        }
      }}
      open={isDrawerOpen && !hasTabletSidebar}
      onOpen={onOpenDrawer}
      onClose={onCloseDrawer}
      swipeEdgeWidth={winDim.width}
      swipeMinVelocity={100}
      swipeMinDistance={10}
      drawerType={IS_IOS ? 'slide' : 'front'}
      overlayStyle={{
        backgroundColor: select(t.name, {
          light: 'rgba(0, 57, 117, 0.1)',
          dark: IS_ANDROID
            ? 'rgba(16, 133, 254, 0.1)'
            : 'rgba(1, 82, 168, 0.1)',
          dim: 'rgba(10, 13, 16, 0.8)',
        }),
      }}>
      {children}
    </Drawer>
  )
}

export function Shell() {
  const t = useTheme()
  const {currentAccount} = useSession()
  const takendown = useTakendownScreen()
  const fullyExpandedCount = useDialogFullyExpandedCountContext()
  const {gtMobile} = useBreakpoints()

  useIntentHandler()
  useOTAUpdateRecovery()

  useEffect(() => {
    setSystemUITheme('theme', t)
  }, [t])

  return (
    <View testID="mobileShellView" style={[a.h_full, t.atoms.bg]}>
      <StatusBar
        animated
        hidden={false}
        verticalBarBehaviorIOS={gtMobile ? 'automatic' : 'disabled'}
        style={
          t.name !== 'light' ||
          (IS_IOS && !IS_LIQUID_GLASS && fullyExpandedCount > 0)
            ? 'light'
            : 'dark'
        }
      />
      <NavigationBar
        hidden={false}
        style={t.name !== 'light' ? 'light' : 'dark'}
      />
      {takendown ? (
        <Takendown {...takendown} />
      ) : currentAccount?.status === 'deactivated' ? (
        <Deactivated />
      ) : (
        <>
          <RoutesContainer>
            <ShellInner />
          </RoutesContainer>
          <SuspensionBanner />
        </>
      )}

      <PassiveAnalytics />
    </View>
  )
}
