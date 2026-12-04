const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])
const REQUEST_TIMEOUT_MS = 20000
const MAX_RETRIES_429 = 2
const MAX_ERROR_BODY_CHARS = 300

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Campos que el informe necesita de una incidencia. */
const ISSUE_FIELDS = ['summary', 'status', 'issuetype', 'updated', 'assignee', 'parent', 'subtasks', 'statuscategorychangedate', 'timeoriginalestimate', 'timeestimate']

export function normalizeBaseUrl(value) {
  const raw = String(value ?? '').trim()
  if (!raw) throw new Error('Falta JIRA_BASE_URL en .env')
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
  let url
  try {
    url = new URL(withScheme)
  } catch {
    throw new Error(`JIRA_BASE_URL no es una URL valida: ${raw}`)
  }
  if (url.protocol === 'http:' && !LOCAL_HOSTS.has(url.hostname)) {
    throw new Error('JIRA_BASE_URL debe usar https (http solo se permite en localhost)')
  }
  const path = url.pathname.replace(/\/+$/, '')
  return `${url.protocol}//${url.host}${path}`
}

export function buildAuthHeader({ email, token } = {}) {
  const secret = String(token ?? '').trim()
  if (!secret) throw new Error('Falta JIRA_API_TOKEN en .env')
  const user = String(email ?? '').trim()
  if (user) {
    return `Basic ${Buffer.from(`${user}:${secret}`).toString('base64')}`
  }
  return `Bearer ${secret}`
}

function describeFailure(action, result) {
  const detail = (result?.data?.errorMessages ?? []).join('; ')
    || result?.data?.message
    || String(result?.text ?? '').slice(0, MAX_ERROR_BODY_CHARS)
    || 'sin detalle'
  return `${action} fallo (HTTP ${result?.status}): ${detail}`
}

/**
 * Minimal Jira REST client. Server-side only: it never returns the token.
 * Detects the API version at runtime (v3 on Cloud, v2 on Server/Data Center).
 */
export function createJiraClient({ baseUrl, email, token }, { fetchImpl = globalThis.fetch } = {}) {
  const root = normalizeBaseUrl(baseUrl)
  const authHeader = buildAuthHeader({ email, token })
  let apiVersion = null

  async function requestOnce(url, method, body) {
    const response = await fetchImpl(url, {
      method,
      headers: {
        Authorization: authHeader,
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
    return { status: response.status, headers: response.headers, data, text }
  }

  async function request(path, { method = 'GET', body, version } = {}) {
    const target = `${root}/rest/api/${version ?? apiVersion ?? 3}${path}`
    for (let attempt = 0; ; attempt += 1) {
      const result = await requestOnce(target, method, body)
      if (result.status === 429 && attempt < MAX_RETRIES_429) {
        const retryAfter = Math.min(30, Number(result.headers.get('retry-after')) || 0)
        if (retryAfter > 0) await sleep(retryAfter * 1000)
        continue
      }
      return result
    }
  }

  async function getMyself() {
    let lastStatus = null
    for (const version of [3, 2]) {
      const result = await request('/myself', { version })
      if (result.status === 200 && result.data?.accountId) {
        apiVersion = version
        return result.data
      }
      lastStatus = result.status
      if (![404, 410].includes(result.status)) {
        throw new Error(describeFailure('GET /myself', result))
      }
    }
    throw new Error(`No se pudo conectar con Jira (HTTP ${lastStatus}). Revisa JIRA_BASE_URL y las credenciales.`)
  }

  async function search(jql, { fields = ['summary', 'status', 'issuetype', 'updated'], maxResults = 50 } = {}) {
    if ((apiVersion ?? 3) === 3) {
      const post = await request('/search/jql', {
        method: 'POST',
        body: { jql, maxResults, fields },
      })
      if (post.status === 200) return { ok: true, issues: post.data?.issues ?? [] }
      if (![400, 404, 405, 410].includes(post.status)) {
        throw new Error(describeFailure('Busqueda JQL', post))
      }
      if (![404, 405, 410].includes(post.status)) {
        return { ok: false, status: post.status, message: describeFailure('Busqueda JQL', post) }
      }
    }
    const params = new URLSearchParams({
      jql,
      maxResults: String(maxResults),
      fields: fields.join(','),
    })
    const get = await request(`/search?${params.toString()}`, { method: 'GET' })
    if (get.status === 200) return { ok: true, issues: get.data?.issues ?? [] }
    return { ok: false, status: get.status, message: describeFailure('Busqueda JQL', get) }
  }

  /**
   * Issues the given user created, edited or commented on within `date`.
   * `updatedBy()` only accepts a literal user (accountId or email), never
   * `currentUser()`, so the caller must pass the resolved accountId.
   */
  async function findTouchedIssues(date, accountId) {
    const jqlDate = date.replaceAll('-', '/')
    const user = String(accountId ?? '').trim()
    const fields = await withSprint(['summary', 'status', 'issuetype', 'updated', 'creator', 'created', 'assignee', 'subtasks', 'statuscategorychangedate', 'timeoriginalestimate', 'timeestimate'])
    const attempts = [
      {
        jql: `issue in updatedBy("${user}", "${jqlDate}") ORDER BY updated DESC`,
        precise: true,
      },
      {
        jql: `assignee = currentUser() AND updated >= "${jqlDate}" ORDER BY updated DESC`,
        precise: false,
      },
    ]
    const errors = []
    for (const attempt of attempts) {
      const result = await search(attempt.jql, { maxResults: 100, fields })
      if (result.ok) {
        return { issues: result.issues, jql: attempt.jql, precise: attempt.precise, errors }
      }
      errors.push(result.message)
    }
    throw new Error(`Ninguna consulta JQL funciono:\n- ${errors.join('\n- ')}`)
  }

  async function getIssue(idOrKey, fields = ['summary', 'status', 'issuetype', 'updated', 'subtasks', 'statuscategorychangedate', 'timeoriginalestimate', 'timeestimate']) {
    const params = new URLSearchParams({ fields: (await withSprint(fields)).join(',') })
    const result = await request(`/issue/${encodeURIComponent(idOrKey)}?${params.toString()}`)
    if (result.status !== 200) {
      throw new Error(describeFailure(`GET /issue/${idOrKey}`, result))
    }
    return result.data
  }

  /**
   * Custom field ids change per instance (customfield_10020 for the sprint
   * here), so they are looked up by name. One /field request per process.
   */
  let fieldsPromise = null
  async function listFields() {
    if (!fieldsPromise) {
      fieldsPromise = request('/field').then((result) => (
        result.status === 200 && Array.isArray(result.data) ? result.data : []
      ))
    }
    return fieldsPromise
  }

  const fieldIdCache = new Map()
  async function getFieldIdByName(name) {
    if (fieldIdCache.has(name)) return fieldIdCache.get(name)
    const fields = await listFields()
    const wanted = String(name ?? '').trim().toLowerCase()
    const found = fields.find((field) => String(field.name ?? '').trim().toLowerCase() === wanted)
    const id = found?.id ?? null
    fieldIdCache.set(name, id)
    return id
  }

  let sprintFieldId
  async function getSprintFieldId() {
    if (sprintFieldId !== undefined) return sprintFieldId
    const fields = await listFields()
    const found = fields.find((field) => field.name === 'Sprint' && field.schema?.type === 'array')
      ?? fields.find((field) => field.name === 'Sprint')
    sprintFieldId = found?.id ?? null
    return sprintFieldId
  }

  /** Appends the sprint custom field to a `fields` list, when the instance has one. */
  async function withSprint(fields) {
    const sprint = await getSprintFieldId()
    return sprint ? [...fields, sprint] : fields
  }

  /** Active sprint if there is one, otherwise the most recent one. */
  function sprintOf(issue) {
    if (!sprintFieldId) return null
    const raw = issue?.fields?.[sprintFieldId]
    const list = (Array.isArray(raw) ? raw : raw ? [raw] : []).filter(Boolean)
    if (list.length === 0) return null
    const chosen = list.find((entry) => entry.state === 'active') ?? list[list.length - 1]
    const name = String(chosen?.name ?? '').trim()
    if (!name) return null
    return { name, state: String(chosen?.state ?? '') }
  }

  /**
   * Children of several parents in one JQL call: `parent in (A, B, ...)`.
   * Used to find the AT/AF issues under a parent whose analysis tab changed.
   */
  async function findChildrenOfParents(parentKeys, { chunkSize = 40 } = {}) {
    const keys = [...new Set((parentKeys ?? []).map((key) => String(key).trim()).filter(Boolean))]
    if (keys.length === 0) return []
    const fields = await withSprint([...ISSUE_FIELDS])
    const size = Math.max(1, chunkSize)
    const children = []
    for (let index = 0; index < keys.length; index += size) {
      const slice = keys.slice(index, index + size)
      const result = await search(`parent in (${slice.join(', ')})`, { fields, maxResults: 100 })
      if (result.ok) children.push(...(result.issues ?? []))
    }
    return children
  }

  /**
   * La Daily del sprint en curso: la subtarea `Daily` que cuelga de la
   * Estructura Sprint que esta en progreso. Las subtareas no llevan sprint
   * propio, asi que hay que llegar por el padre.
   */
  async function findSprintDaily() {
    const fields = await withSprint([...ISSUE_FIELDS])
    const structures = await search(
      'issuetype = "Estructura Sprint" AND sprint in openSprints() ORDER BY updated DESC',
      { fields, maxResults: 10 },
    )
    if (!structures.ok) return null

    // La del sprint actual esta en curso; las futuras y las cerradas no.
    const rank = (issue) => {
      const category = issue.fields?.status?.statusCategory?.key
      if (category === 'indeterminate') return 0
      return category === 'done' ? 2 : 1
    }
    const candidates = (structures.issues ?? [])
      .filter((issue) => rank(issue) < 2)
      .sort((a, b) => rank(a) - rank(b))

    for (const structure of candidates) {
      const dailies = await search(`parent = ${structure.key} AND issuetype = "Daily"`, { fields, maxResults: 5 })
      if (dailies.ok && dailies.issues?.length) return dailies.issues[0]
    }
    return null
  }

  /**
   * Latest change of assignee on this issue that put it on `accountId` and was
   * made by someone else. Jira has no "assigned by" filter, so this is the only
   * honest way to know a colleague handed work over.
   */
  async function getAssignmentChange(issueKey, accountId) {
    const history = await fetchRecentTrail(issueKey, 'changelog')
    for (let index = history.length - 1; index >= 0; index -= 1) {
      const entry = history[index]
      if (entry.author?.accountId === accountId) continue
      for (const item of entry.items ?? []) {
        if (item.field !== 'assignee') continue
        if (item.to !== accountId) continue
        return {
          at: entry.created,
          from: item.fromString ?? '',
          by: {
            accountId: entry.author?.accountId ?? '',
            displayName: entry.author?.displayName ?? '',
          },
        }
      }
    }
    return null
  }

  /**
   * Issues assigned to the user that moved recently. Any assignment updates the
   * issue, so `updated >= -Nd` is a sound prefilter for "assigned lately".
   */
  async function findRecentAssignments({ days = 2 } = {}) {
    const sprint = await getSprintFieldId()
    const jql = `assignee = currentUser() AND updated >= -${days}d ORDER BY updated DESC`
    const fields = ['summary', 'status', 'issuetype', 'assignee', 'updated', ...(sprint ? [sprint] : [])]
    const result = await search(jql, { maxResults: 50, fields })
    if (!result.ok) return { issues: [], jql, failed: true, message: result.message }
    return { issues: result.issues ?? [], jql, failed: false }
  }

  /**
   * Work assigned to the current user that is still open. This is the
   * "pendiente" set: what the user still owns, whether or not it moved today.
   */
  async function findAssignedIssues({ before = '' } = {}) {
    // Para un dia pasado se excluyen las creadas despues: si no, la vista de
    // ayer se llena con el trabajo de hoy.
    const until = String(before ?? '').trim()
    const created = until ? ` AND created <= "${until.replaceAll('-', '/')}"` : ''
    const jql = `assignee = currentUser() AND statusCategory != Done${created} ORDER BY updated DESC`
    const fields = await withSprint(['summary', 'status', 'issuetype', 'updated', 'assignee', 'subtasks', 'statuscategorychangedate', 'timeoriginalestimate', 'timeestimate'])
    const result = await search(jql, { maxResults: 100, fields })
    if (!result.ok) {
      return { issues: [], jql, failed: true, message: result.message }
    }
    return { issues: result.issues, jql, failed: false }
  }

  /**
   * Fetches the most recent entries of a paginated trail (changelog or
   * comments). Jira returns them oldest-first, so for long-lived issues the
   * interesting entries are at the end: we read the head to learn the total and
   * then the tail.
   */
  async function fetchRecentTrail(issueKey, kind) {
    const path = `/issue/${encodeURIComponent(issueKey)}/${kind}`
    const collect = (data) => (kind === 'changelog' ? data?.values : data?.comments) ?? []

    const head = await request(`${path}?startAt=0&maxResults=100`)
    if (head.status !== 200) throw new Error(describeFailure(`GET ${kind} ${issueKey}`, head))
    const headItems = collect(head.data)
    const total = Number(head.data?.total ?? headItems.length)
    if (total <= headItems.length) return headItems

    const tail = await request(`${path}?startAt=${Math.max(0, total - 100)}&maxResults=100`)
    if (tail.status !== 200) throw new Error(describeFailure(`GET ${kind} ${issueKey}`, tail))

    const merged = new Map()
    for (const item of [...headItems, ...collect(tail.data)]) merged.set(item.id, item)
    return [...merged.values()]
  }

  /**
   * What the user actually did on that issue that day: status transitions,
   * comments, worklogs and other field edits.
   */
  async function getIssueActivity(issueKey, { accountId, date }) {
    const [history, comments] = await Promise.all([
      fetchRecentTrail(issueKey, 'changelog'),
      fetchRecentTrail(issueKey, 'comment'),
    ])

    const sameDay = (value) => typeof value === 'string' && value.slice(0, 10) === date
    const activity = {
      created: false,
      transitions: 0,
      statusChanges: [],
      comments: 0,
      worklogs: 0,
      fieldEdits: 0,
      editedFields: [],
      // Jira devuelve el nombre en `field` y el id en `fieldId`: para casar
      // campos personalizados hace falta el id (customfield_XXXXX).
      editedFieldIds: [],
      // Linea temporal de lo que hizo el usuario ese dia, con hora. Se usa para
      // el tiempo sugerido: los contadores de arriba no dicen cuando paso nada.
      events: [],
      // Transiciones de estado de cualquier autor, no solo del usuario: saber
      // cuando entro en DOING es lo que permite medir cuanto estuvo en curso.
      timeline: [],
    }

    for (const entry of history) {
      if (entry.author?.accountId !== accountId || !sameDay(entry.created)) continue
      for (const item of entry.items ?? []) {
        if (item.field === 'status') {
          activity.transitions += 1
          if (item.fromString && item.toString) {
            activity.statusChanges.push({ from: item.fromString, to: item.toString })
          }
          activity.events.push({
            at: entry.created,
            type: 'status',
            from: item.fromString ?? '',
            to: item.toString ?? '',
          })
        } else if (item.field === 'worklog' || item.field === 'WorklogId') {
          activity.worklogs += 1
          activity.events.push({ at: entry.created, type: 'worklog' })
        } else {
          activity.fieldEdits += 1
          if (item.field && !activity.editedFields.includes(item.field)) {
            activity.editedFields.push(item.field)
          }
          const fieldId = item.fieldId ?? item.field
          if (fieldId && !activity.editedFieldIds.includes(fieldId)) {
            activity.editedFieldIds.push(fieldId)
          }
          activity.events.push({ at: entry.created, type: 'field', field: item.field ?? '' })
        }
      }
    }

    for (const comment of comments) {
      if (comment.author?.accountId === accountId && sameDay(comment.created)) {
        activity.comments += 1
        activity.events.push({ at: comment.created, type: 'comment' })
      }
    }

    activity.events.sort((a, b) => String(a.at).localeCompare(String(b.at)))

    for (const entry of history) {
      for (const item of entry.items ?? []) {
        if (item.field !== 'status') continue
        activity.timeline.push({
          at: entry.created,
          from: item.fromString ?? '',
          to: item.toString ?? '',
          by: entry.author?.displayName ?? '',
          mine: entry.author?.accountId === accountId,
        })
      }
    }
    activity.timeline.sort((a, b) => String(a.at).localeCompare(String(b.at)))

    return activity
  }

  const getSiteUrl = () => root

  /** Recent comments of one issue (tail-first, same as the activity trail). */
  async function getIssueComments(issueKey) {
    return fetchRecentTrail(issueKey, 'comment')
  }

  /**
   * Candidate issues where the user might be mentioned. Jira has no reliable
   * mention feed, so this is a prefilter: the real check happens on the ADF of
   * each comment.
   */
  async function searchMentions({ accountId, days = 14, maxResults = 50 }) {
    const fields = ['summary', 'status', 'updated', 'assignee', 'project']
    const attempts = [
      `comment ~ currentUser() AND updated >= -${days}d ORDER BY updated DESC`,
      `comment ~ "${accountId}" AND updated >= -${days}d ORDER BY updated DESC`,
    ]
    const errors = []
    for (const jql of attempts) {
      const result = await search(jql, { maxResults, fields })
      if (result.ok) return { issues: result.issues, jql, failed: false }
      errors.push(result.message)
    }
    return { issues: [], jql: attempts[0], failed: true, errors }
  }

  return {
    getMyself,
    search,
    findTouchedIssues,
    findAssignedIssues,
    findRecentAssignments,
    findChildrenOfParents,
    findSprintDaily,
    getAssignmentChange,
    getFieldIdByName,
    sprintOf,
    getIssue,
    getIssueActivity,
    getIssueComments,
    searchMentions,
    getSiteUrl,
  }
}
