/*
 * Nothing is imported here: this is evaluated before `Sentry.init()`.
 *
 * A request for something in a private space names the space in its address,
 * and a link to its media works for whoever holds it.
 */
const PRIVATE =
  /at:space\/|at:\/\/did:[^/]+\/space\/|\/audience\/img\/|[?&]space=/

function decoded(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value.replace(/%3A/gi, ':').replace(/%2F/gi, '/')
  }
}

const isPrivate = (value: unknown): boolean =>
  typeof value === 'string' && PRIVATE.test(decoded(value))

type Held = {[key: string]: unknown}

/** A breadcrumb that names something private is left out. */
export function dropPrivateBreadcrumbs<
  B extends {message?: string; data?: Held},
>(breadcrumb: B): B | null {
  const names =
    isPrivate(breadcrumb.message) ||
    Object.values(breadcrumb.data ?? {}).some(isPrivate)
  return names ? null : breadcrumb
}

/** A span that names something private keeps its timing and nothing else. */
export function withoutPrivateLinks<
  S extends {description?: string; data: Held},
>(span: S): S {
  const values = Object.values(span.data)
  if (!isPrivate(span.description) && !values.some(isPrivate)) return span
  return {...span, description: undefined, data: {}}
}

type Outgoing = {
  breadcrumbs?: {message?: string; data?: Held}[]
  request?: {
    url?: string
    query_string?: unknown
    headers?: {[key: string]: string}
  }
}

/**
 * The last look at an event before it leaves. Breadcrumbs gathered outside
 * JavaScript and the address of the page are added after the hooks above.
 */
export function withoutPrivateContext<E extends Outgoing>(event: E): E {
  const next = {...event}
  if (event.breadcrumbs) {
    next.breadcrumbs = event.breadcrumbs.filter(
      breadcrumb => dropPrivateBreadcrumbs(breadcrumb) !== null,
    )
  }
  if (event.request) {
    const {url, query_string: query, headers, ...rest} = event.request
    const isPrivateRequest =
      isPrivate(url) ||
      isPrivate(typeof query === 'string' ? `?${query}` : undefined)
    next.request = {
      ...rest,
      ...(isPrivateRequest ? {} : {url, query_string: query}),
      ...(headers
        ? {
            headers: Object.fromEntries(
              Object.entries(headers).filter(([, value]) => !isPrivate(value)),
            ),
          }
        : {}),
    }
  }
  return next
}
