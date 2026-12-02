import { useCallback, useEffect, useRef, useState } from 'react'

const SEEN_KEY = 'bita.mentions.seen.v2'
const POLL_MS = 60 * 1000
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

async function getJson(url) {
  const response = await fetch(url)
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new Error(data?.error || `Error HTTP ${response.status}`)
  return data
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
 * Que es nuevo respecto a lo ya notificado. El primer sondeo de la sesion no
 * anuncia nada: solo siembra, para no escupir toasts con avisos antiguos al
 * abrir la app.
 */
export function pickFresh(previous, incoming, { first = false } = {}) {
  const list = Array.isArray(incoming) ? incoming : []
  const fresh = first ? [] : list.filter((item) => !previous.has(item.id))
  for (const item of list) previous.add(item.id)
  return fresh
}

/** Mismo truco que las menciones: identidad estable mientras no cambie nada. */
export function mergeAssignments(previous, incoming) {
  const byId = new Map(previous.map((item) => [item.id, item]))
  return incoming.map((item) => {
    const old = byId.get(item.id)
    if (old && old.at === item.at && old.status === item.status && old.summary === item.summary) {
      return old
    }
    return item
  })
}

/**
 * Polls mentions and assignments together: one timer, one refreshing flag.
 * Mentions carry a read state; assignments do not. "New" there means "assigned
 * in the last hours", so it switches itself off and needs no dead button.
 *
 * The first poll of a session never announces anything: it only seeds state,
 * so opening the app does not fire toasts for old items.
 */
export function useMentions({ intervalMs = POLL_MS, enabled = true } = {}) {
  const [state, setState] = useState({
    mentions: [],
    assignments: [],
    siteUrl: '',
    initial: true,
    refreshing: false,
    error: '',
    assignmentError: '',
    fresh: [],
    freshAssignments: [],
    unread: 0,
    unreadIds: [],
  })
  const seenRef = useRef(null)
  const notifiedRef = useRef(new Set())
  const notifiedAssignmentsRef = useRef(new Set())
  const firstPollRef = useRef(true)

  const load = useCallback(async ({ refresh = false } = {}) => {
    setState((current) => ({ ...current, refreshing: true }))
    const query = refresh ? '?refresh=1' : ''
    const first = firstPollRef.current

    const [mentionsResult, assignmentsResult] = await Promise.allSettled([
      getJson(`/api/mentions${query}`),
      getJson(`/api/assignments${query}`),
    ])
    firstPollRef.current = false

    let mentionsError = ''
    let assignmentError = ''

    let mentionsPatch = {}
    if (mentionsResult.status === 'fulfilled') {
      const incoming = mentionsResult.value.mentions ?? []
      const ids = incoming.map((item) => item.id)

      if (seenRef.current === null) {
        // El estado de lectura empieza vacío: lo no leído es un hecho, no una
        // suposición. El aviso emergente sí se siembra aparte, para no disparar
        // toasts con menciones antiguas al abrir la app.
        seenRef.current = readSeen() ?? new Set()
      }

      const fresh = pickFresh(notifiedRef.current, incoming, { first })
      const unreadIds = ids.filter((id) => !seenRef.current.has(id))

      mentionsPatch = (current) => ({
        mentions: mergeMentions(current.mentions, incoming),
        fresh,
        unread: unreadIds.length,
        unreadIds,
      })
    } else {
      mentionsError = mentionsResult.reason?.message || String(mentionsResult.reason)
    }

    let assignmentsPatch = {}
    if (assignmentsResult.status === 'fulfilled') {
      const incoming = assignmentsResult.value.assignments ?? []
      const fresh = pickFresh(notifiedAssignmentsRef.current, incoming, { first })
      assignmentsPatch = (current) => ({
        assignments: mergeAssignments(current.assignments, incoming),
        freshAssignments: fresh,
        siteUrl: assignmentsResult.value.siteUrl || current.siteUrl,
      })
    } else {
      assignmentError = assignmentsResult.reason?.message || String(assignmentsResult.reason)
    }

    setState((current) => ({
      ...current,
      ...mentionsPatch(current),
      ...assignmentsPatch(current),
      initial: false,
      refreshing: false,
      error: mentionsError,
      assignmentError,
    }))
  }, [])

  useEffect(() => {
    if (!enabled) return undefined
    load()
    const timer = setInterval(() => load(), intervalMs)
    // Al volver a la pestaña se comprueba ya, sin esperar al siguiente ciclo.
    const onVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') load()
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisible)
    }
    return () => {
      clearInterval(timer)
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisible)
      }
    }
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
