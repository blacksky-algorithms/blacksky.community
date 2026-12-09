import {splitApexDomain} from '#/lib/strings/url-helpers'
import {Features, features} from '#/analytics/features'
import {OAUTH_BASE_URL} from './oauth-config'

export function normalizeOrigin(origin: string): string {
  return origin.replace(/\/+$/, '')
}

function isLocalDevHost(hostname: string): boolean {
  const host = hostname.toLowerCase()
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.localhost') ||
    host.endsWith('.ngrok-free.dev') ||
    host.endsWith('.ngrok-free.app') ||
    host.endsWith('.ngrok.io') ||
    host.endsWith('.trycloudflare.com')
  )
}

export function deriveBffOriginForHost(
  hostname: string,
  origin: string,
): string {
  const host = hostname.trim().toLowerCase()
  if (
    !host ||
    isLocalDevHost(host) ||
    host.startsWith('backend.') ||
    host.startsWith('staging-backend.')
  ) {
    return normalizeOrigin(origin)
  }
  if (host === 'staging.blacksky.community') {
    return 'https://staging-backend.blacksky.community'
  }
  const [, apex] = splitApexDomain(host)
  const baseHost = apex || (host.startsWith('www.') ? host.slice(4) : host)
  return `https://backend.${baseHost}`
}

export function resolveBffOrigin({
  configuredOrigin,
  brandBffOrigin,
  webLocation,
  oauthBaseUrl = OAUTH_BASE_URL,
}: {
  configuredOrigin?: unknown
  brandBffOrigin?: unknown
  webLocation?: {origin?: string; hostname?: string} | null
  oauthBaseUrl?: string
}): string {
  const configured =
    typeof configuredOrigin === 'string' ? configuredOrigin.trim() : ''
  if (configured) {
    return normalizeOrigin(configured)
  }
  const brandOrigin =
    typeof brandBffOrigin === 'string' ? brandBffOrigin.trim() : ''
  if (brandOrigin) {
    return normalizeOrigin(brandOrigin)
  }
  if (webLocation?.origin && webLocation?.hostname) {
    return deriveBffOriginForHost(webLocation.hostname, webLocation.origin)
  }
  try {
    const parsed = new URL(oauthBaseUrl)
    return deriveBffOriginForHost(parsed.hostname, parsed.origin)
  } catch {
    return 'https://backend.blacksky.community'
  }
}

export function getBffOrigin(): string {
  const brandConfig =
    typeof window !== 'undefined' ? window.__BRAND_CONFIG__ : undefined
  return resolveBffOrigin({
    configuredOrigin: process.env.EXPO_PUBLIC_BFF_ORIGIN,
    brandBffOrigin: brandConfig?.bffOrigin,
    webLocation: typeof window !== 'undefined' ? window.location : null,
    oauthBaseUrl: OAUTH_BASE_URL,
  })
}

export function isBffOAuthEnabled(): boolean {
  if (process.env.EXPO_PUBLIC_BFF_OAUTH_ENABLED === '1') {
    return true
  }
  return features.isOn(Features.ConfidentialOauthBffEnable)
}
