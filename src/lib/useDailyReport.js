import { useCallback, useEffect, useState } from 'react'

/** Last report per date, so returning to the screen paints instantly. */
const cache = new Map()

/**
 * Fetch the read-only daily report from the local API. The browser never
 * touches Jira or Tempo: it only receives the finished payload.
 */
export function useDailyReport(date) {
  const [state, setState] = useState(() => {
    const cached = cache.get(date) ?? null
    return { report: cached, error: '', loading: !cached, refreshing: false }
  })

  const load = useCallback(async (target, { refresh = false } = {}) => {
    setState((current) => ({ ...current, loading: !current.report, refreshing: true, error: '' }))
    try {
      const query = `date=${encodeURIComponent(target)}${refresh ? '&refresh=1' : ''}`
      const response = await fetch(`/api/report?${query}`)
      const payload = await response.json().catch(() => null)
      if (!response.ok) throw new Error(payload?.error || `Error HTTP ${response.status}`)
      cache.set(target, payload)
      setState({ report: payload, error: '', loading: false, refreshing: false })
    } catch (cause) {
      setState((current) => ({ ...current, loading: false, refreshing: false, error: cause.message }))
    }
  }, [])

  useEffect(() => {
    setState((current) => {
      if (current.report && current.report.date === date) return current
      const cached = cache.get(date) ?? null
      return { report: cached, error: '', loading: !cached, refreshing: Boolean(cached) }
    })
    load(date)
  }, [date, load])

  return { ...state, reload: () => load(date, { refresh: true }) }
}
