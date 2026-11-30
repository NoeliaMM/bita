const REQUEST_TIMEOUT_MS = 20000
const MAX_PAGES = 20

/**
 * Tempo Timesheets REST API v4 client.
 *
 * Facts learned against the real API:
 *  - a worklog nests its issue as `issue: { id }`, there is no top-level issueId
 *  - /worklogs ignores `authorAccountId`, so the author filter happens here
 *  - pagination follows `metadata.next`; `metadata.count` is the page size
 *  - POST /worklogs requires issueId, authorAccountId, startDate and
 *    timeSpentSeconds, and rejects dates that are too old
 *
 * Writing only happens through createWorklog/deleteWorklog, both server-side.
 */
export function createTempoClient({ token, baseUrl = 'https://api.tempo.io/4' }, { fetchImpl = globalThis.fetch } = {}) {
  const secret = String(token ?? '').trim()
  if (!secret) throw new Error('Falta TEMPO_API_TOKEN en .env')
  const root = String(baseUrl ?? 'https://api.tempo.io/4').replace(/\/+$/, '')

  async function request(path, { method = 'GET', body } = {}) {
    const response = await fetchImpl(`${root}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${secret}`,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    const text = await response.text()
    let data = null
    if (text) {
      try {
        data = JSON.parse(text)
      } catch {
        data = null
      }
    }
    return { response, data, text }
  }

  function failure(action, result) {
    const detail = (result.data?.errors ?? []).map((item) => item.message).join('; ')
      || result.data?.message
      || String(result.text ?? '').slice(0, 300)
      || 'sin detalle'
    return new Error(`Tempo ${action} fallo (HTTP ${result.response.status}): ${detail}`)
  }

  async function getWorklogs({ from, to, accountId, issueId, issueIds, limit = 1000 }) {
    const collected = []
    let offset = 0

    for (let page = 0; page < MAX_PAGES; page += 1) {
      const params = new URLSearchParams({
        from,
        to,
        limit: String(limit),
        offset: String(offset),
      })
      if (accountId) params.set('authorAccountId', String(accountId))
      if (issueId) params.set('issueId', String(issueId))
      if (Array.isArray(issueIds)) {
        for (const id of issueIds) params.append('issueId', String(id))
      }

      const result = await request(`/worklogs?${params.toString()}`)
      if (!result.response.ok) throw failure('GET /worklogs', result)

      const results = result.data?.results ?? []
      const mine = accountId
        ? results.filter((entry) => entry.author?.accountId === accountId)
        : results
      collected.push(...mine)

      offset += results.length
      if (!results.length || !result.data?.metadata?.next) break
    }

    return collected
  }

  async function createWorklog({ issueId, authorAccountId, startDate, timeSpentSeconds, description, startTime }) {
    const body = { issueId, authorAccountId, startDate, timeSpentSeconds }
    if (description) body.description = description
    if (startTime) body.startTime = startTime

    const result = await request('/worklogs', { method: 'POST', body })
    if (!result.response.ok) throw failure('POST /worklogs', result)
    return result.data
  }

  async function deleteWorklog(id) {
    const result = await request(`/worklogs/${encodeURIComponent(id)}`, { method: 'DELETE' })
    if (!result.response.ok) throw failure(`DELETE /worklogs/${id}`, result)
    return true
  }

  async function getWorklog(id) {
    const result = await request(`/worklogs/${encodeURIComponent(id)}`)
    if (!result.response.ok) throw failure(`GET /worklogs/${id}`, result)
    return result.data
  }

  async function updateWorklog(id, payload) {
    const result = await request(`/worklogs/${encodeURIComponent(id)}`, { method: 'PUT', body: payload })
    if (!result.response.ok) throw failure(`PUT /worklogs/${id}`, result)
    return result.data
  }

  return { getWorklogs, createWorklog, deleteWorklog, getWorklog, updateWorklog }
}
