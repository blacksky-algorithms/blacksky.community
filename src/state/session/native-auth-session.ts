import {Platform} from 'react-native'
import * as Linking from 'expo-linking'
import {
  type AuthSessionOpenOptions,
  openAuthSessionAsync,
  type WebBrowserAuthSessionResult,
} from 'expo-web-browser'

export type NativeUrlListener = (callback: (url: string) => void) => {
  remove: () => void
}

export type NativeOpenAuthSession = (
  url: string,
  redirectUrl: string,
  options?: AuthSessionOpenOptions,
) => Promise<WebBrowserAuthSessionResult | {type: string; url?: string}>

const defaultAddUrlListener: NativeUrlListener = cb => {
  const sub = Linking.addEventListener('url', ({url}) => cb(url))
  return {remove: () => sub.remove()}
}

const defaultOpenAuthSession: NativeOpenAuthSession = (
  url,
  redirectUrl,
  options,
) => openAuthSessionAsync(url, redirectUrl, options)

// Avoid `new URL()` on custom schemes (fragile on Hermes for single-slash `scheme:/path`).
export function extractCustomSchemeQueryParams(
  url: string,
): URLSearchParams | null {
  const qIndex = url.indexOf('?')
  if (qIndex === -1) {
    return null
  }
  const afterQuery = url.slice(qIndex + 1)
  const hashIndex = afterQuery.indexOf('#')
  const query = hashIndex === -1 ? afterQuery : afterQuery.slice(0, hashIndex)
  return new URLSearchParams(query)
}

export function openNativeAuthSession<T>({
  url,
  redirectUri,
  parseCallbackUrl,
  signal,
  platform = Platform.OS,
  addUrlListener = defaultAddUrlListener,
  openAuthSession = defaultOpenAuthSession,
}: {
  url: string
  redirectUri: string
  parseCallbackUrl: (incomingUrl: string) => T | null
  signal?: AbortSignal
  platform?: string
  addUrlListener?: NativeUrlListener
  openAuthSession?: NativeOpenAuthSession
}): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false

    const cleanup = () => {
      sub.remove()
      signal?.removeEventListener('abort', onAbort)
    }

    const finishResolve = (parsed: T) => {
      if (settled) return
      settled = true
      cleanup()
      resolve(parsed)
    }

    const finishReject = (err: Error) => {
      if (settled) return
      settled = true
      cleanup()
      reject(err)
    }

    const onAbort = () => {
      finishReject(new Error('OAUTH_CANCELLED'))
    }

    const sub = addUrlListener(incoming => {
      if (settled) return
      const parsed = parseCallbackUrl(incoming)
      if (parsed === null) return
      finishResolve(parsed)
    })

    if (signal) {
      if (signal.aborted) {
        onAbort()
        return
      }
      signal.addEventListener('abort', onAbort)
    }

    // On Android, `showInRecents: true` keeps the Custom Tab alive across 2FA app switches,
    // and expo-web-browser's phantom `dismiss` result must be ignored in favor of `Linking`.
    const browserOpts: AuthSessionOpenOptions | undefined =
      platform === 'android' ? {showInRecents: true} : undefined

    openAuthSession(url, redirectUri, browserOpts).then(
      result => {
        if (settled) return
        if (
          result &&
          result.type === 'success' &&
          'url' in result &&
          typeof result.url === 'string'
        ) {
          const parsed = parseCallbackUrl(result.url)
          if (parsed !== null) {
            finishResolve(parsed)
            return
          }
        }
        if (platform === 'android') {
          if (result?.type === 'locked') {
            finishReject(new Error('Authentication session is already active'))
          }
          return
        }
        if (result?.type === 'cancel' || result?.type === 'dismiss') {
          finishReject(new Error('OAUTH_CANCELLED'))
          return
        }
        finishReject(
          new Error(
            `Authentication session ended unexpectedly (${result?.type ?? 'unknown'})`,
          ),
        )
      },
      err => {
        finishReject(err instanceof Error ? err : new Error(String(err)))
      },
    )
  })
}
