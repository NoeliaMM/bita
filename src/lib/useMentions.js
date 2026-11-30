import { useCallback, useEffect, useRef, useState } from 'react'

const SEEN_KEY = 'bita.mentions.seen.v2'
const POLL_MS = 15 * 60 * 1000
const MAX_SEEN = 500

function readSeen() {
  try {
    const raw = localStorage.getItem(SEEN_KEY)
    if (raw === null) return null
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? new Set(parsed) : null
  } catch {
    return null
  }
}

function writeSeen(ids) {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...ids].slice(-MAX_SEEN)))
  } catch {
    // localStorage bloqueado: el aviso sigue funcionando en memoria.
  }
}

/**
 * Reuses the previous object when nothing changed, so React keeps those rows
 * mounted instead of rebuilding the whole list on every poll.
 */
export function mergeMentions(previous, incoming) {
  const byId = new Map(previous.map((item) => [item.id, item]))
  return incoming.map((item) => {
    const old = byId.get(item.id)
    if (
      old
      && old.created === item.created
      && old.excerpt === item.excerpt
      && old.status === item.status
      && old.summary === item.summary
    ) {
      return old
    }
    return item
  })
}

/**
 * Polls the mentions endpoint and reports what is new since the last look.
 * The first poll of a session never announces anything: it only seeds state,
 * so opening the app does not fire a toast for old mentions.
 */
export function useMentions({ intervalMs = POLL_MS, enabled = true } = {}) {
  const [state, setState] = useState({
    mentions: [],
    initial: true,
    refreshing: false,
    error: '',
    fresh: [],
    unread: 0,
    unreadIds: [],
  })
  const seenRef = useRef(null)
  const notifiedRef = useRef(new Set())
  const firstPollRef = useRef(true)

  const load = useCallback(async ({ refresh = false } = {}) => {
    setState((current) => ({ ...current, refreshing: true }))
    try {
      const response = await fetch(`/api/mentions${refresh ? '?refresh=1' : ''}`)
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error || `Error HTTP ${response.status}`)

      const incoming = data.mentions ?? []
      const ids = incoming.map((item) => item.id)

      if (seenRef.current === null) {
        // El estado de lectura empieza vacío: lo no leído es un hecho, no una
        // suposición. El aviso emergente sí se siembra aparte, para no disparar
        // toasts con menciones antiguas al abrir la app.
        seenRef.current = readSeen() ?? new Set()
      }

      const fresh = firstPollRef.current
        ? []
        : incoming.filter((item) => !notifiedRef.current.has(item.id))
      firstPollRef.current = false
      for (const item of incoming) notifiedRef.current.add(item.id)

      const unreadIds = ids.filter((id) => !seenRef.current.has(id))
      setState((current) => ({
        mentions: mergeMentions(current.mentions, incoming),
        initial: false,
        refreshing: false,
        error: '',
        fresh,
        unread: unreadIds.length,
        unreadIds,
      }))
    } catch (cause) {
      setState((current) => ({ ...current, initial: false, refreshing: false, error: cause.message }))
    }
  }, [])

  useEffect(() => {
    if (!enabled) return undefined
    load()
    const timer = setInterval(() => load(), intervalMs)
    return () => clearInterval(timer)
  }, [enabled, intervalMs, load])

  const markAllRead = useCallback(() => {
    setState((current) => {
      if (current.unread === 0) return current
      const seen = new Set(current.mentions.map((item) => item.id))
      seenRef.current = seen
      writeSeen(seen)
      return { ...current, unread: 0, unreadIds: [] }
    })
  }, [])

  return { ...state, refresh: () => load({ refresh: true }), markAllRead }
}
