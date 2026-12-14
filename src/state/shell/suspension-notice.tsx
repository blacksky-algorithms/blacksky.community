import {createContext, useContext, useState} from 'react'

import {useAppviewClient} from '#/state/session'

type Context = [object | undefined, (client: object) => void]

const context = createContext<Context>([undefined, () => {}])
context.displayName = 'SuspensionNoticeContext'

export function Provider({children}: React.PropsWithChildren<{}>) {
  const value = useState<object>()
  return <context.Provider value={value}>{children}</context.Provider>
}

/**
 * Each sign-in gets a new appview client and a token refresh keeps it, so the
 * notice stays dismissed until the next sign-in or app start.
 */
export function useSuspensionNoticeDismissal() {
  const client = useAppviewClient()
  const [dismissedFor, setDismissedFor] = useContext(context)
  return {
    isDismissed: dismissedFor === client,
    dismiss: () => setDismissedFor(client),
  }
}
