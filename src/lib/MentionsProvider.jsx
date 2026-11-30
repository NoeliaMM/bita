import { createContext, useContext } from 'react'
import { useMentions } from './useMentions'

const MentionsContext = createContext(null)

/**
 * One poller for the whole app: the layout and the mentions page read the same
 * state, so there are no duplicate requests and no competing updates.
 */
export function MentionsProvider({ children }) {
  const value = useMentions()
  return <MentionsContext.Provider value={value}>{children}</MentionsContext.Provider>
}

export function useMentionsContext() {
  const value = useContext(MentionsContext)
  if (!value) throw new Error('useMentionsContext debe usarse dentro de MentionsProvider')
  return value
}
