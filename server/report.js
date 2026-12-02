import { DEFAULT_HOURS, DEFAULT_START_TIME, targetSecondsFor, weekdayOf } from './settings.js'
import {
  SUGGESTION_MAX_GAP_MINUTES,
  SUGGESTION_MAX_OPEN_MINUTES,
  isActiveStatus,
  suggestFromActivity,
  suggestFromTimeline,
} from './suggestions.js'

/** Fecha local del proceso en formato YYYY-MM-DD, para saber si el informe es de hoy. */
function localDateOf(value = new Date()) {
  const pad = (number) => String(number).padStart(2, '0')
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`
}

export function sumSeconds(worklogs) {
  return worklogs.reduce((total, entry) => total + Number(entry.timeSpentSeconds || 0), 0)
}

export function formatDuration(seconds) {
  const minutes = Math.round(Number(seconds || 0) / 60)
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return `${hours}h ${String(rest).padStart(2, '0')}m`
}

/**
 * Task types that only group work: user stories, technical debt and epics.
 * They are hidden unless they actually carry logged time.
 */
export const DEFAULT_CONTAINER_TYPES = ['HU', 'DT', 'Epic']

/**
 * No se imputa en una tarea padre: solo agrupa trabajo. La excepcion es SOP,
 * que en este flujo si lleva horas.
 *
 * "Padre" no es un tipo cerrado: en la instancia real lo son HU, BUG,
 * HU Tecnica, DT, Estructura Sprint y Epic. La senal fiable es estructural
 * (tiene subtareas); la lista de contenedores queda como respaldo para un
 * padre que todavia no tiene hijas.
 */
export const IMPUTABLE_PARENT_TYPES = new Set(['sop'])

export function canImputeOn(issueType, { hasSubtasks = false, containers = null } = {}) {
  const name = String(issueType ?? '').trim().toLowerCase()
  if (IMPUTABLE_PARENT_TYPES.has(name)) return true
  if (hasSubtasks) return false
  // El Set puede venir con la grafia original (HU) o normalizado (hu).
  return ![...(containers ?? [])]
    .some((type) => String(type ?? '').trim().toLowerCase() === name)
}

export const STATUS_ORDER = ['DOING', 'TO DO', 'BLOCKED', 'DONE']

const ACTIVITY_CONCURRENCY = 4

/**
 * Rank used to group the day by workflow state. Unknown statuses (for example
 * PENDING or FAILED from QA) sit right before DONE, so closed work stays last.
 */
export function statusRank(status) {
  const normalized = String(status ?? '').trim().toUpperCase()
  const index = STATUS_ORDER.indexOf(normalized)
  if (index >= 0) return index
  return STATUS_ORDER.indexOf('DONE') - 0.5
}

export function containerTypesFromEnv(value = process.env.JIRA_CONTAINER_TYPES) {
  const raw = String(value ?? '').trim()
  const list = raw ? raw.split(',') : DEFAULT_CONTAINER_TYPES
  return new Set(list.map((item) => item.trim()).filter(Boolean))
}

const FIELD_LABELS = {
  summary: 'Título',
  description: 'Descripción',
  status: 'Estado',
  resolution: 'Resolución',
  assignee: 'Asignado',
  reporter: 'Informador',
  priority: 'Prioridad',
  labels: 'Etiquetas',
  duedate: 'Fecha límite',
  components: 'Componentes',
  fixVersions: 'Versiones',
  sprint: 'Sprint',
  parent: 'Padre',
  issuetype: 'Tipo',
  project: 'Proyecto',
  environment: 'Entorno',
  security: 'Nivel de seguridad',
  timetracking: 'Estimación',
  timespent: 'Tiempo dedicado',
  timeestimate: 'Estimación restante',
  attachment: 'Adjuntos',
  issuelinks: 'Enlaces',
  rank: 'Ranking',
  votes: 'Votos',
  watchers: 'Seguidores',
}

function fieldLabel(field) {
  return FIELD_LABELS[field] ?? field
}

/**
 * Splits the activity into parts, each with its own tooltip detail:
 * transitions carry the status path, field edits carry the field names.
 */
export function describeActivityParts(activity) {
  if (!activity) return []
  const parts = []

  if (activity.created) parts.push({ key: 'created', label: 'creada', detail: '' })

  if (activity.transitions) {
    parts.push({
      key: 'transitions',
      label: `${activity.transitions} ${activity.transitions === 1 ? 'transición' : 'transiciones'}`,
      detail: (activity.statusChanges ?? []).map((change) => `${change.from}→${change.to}`).join(', '),
    })
  }

  if (activity.comments) {
    parts.push({
      key: 'comments',
      label: `${activity.comments} ${activity.comments === 1 ? 'comentario' : 'comentarios'}`,
      detail: '',
    })
  }

  if (activity.worklogs) {
    parts.push({
      key: 'worklogs',
      label: `${activity.worklogs} ${activity.worklogs === 1 ? 'worklog' : 'worklogs'}`,
      detail: '',
    })
  }

  if (activity.fieldEdits) {
    parts.push({
      key: 'fields',
      label: activity.fieldEdits === 1 ? 'edición de campos' : `${activity.fieldEdits} ediciones`,
      detail: (activity.editedFields ?? []).map(fieldLabel).join(', '),
    })
  }

  return parts
}

/** Plain-text summary, used by the CLI. */
export function describeActivity(activity) {
  return describeActivityParts(activity).map((part) => part.label).join(' · ')
}

/** True when the day does not consist only of silent field edits. */
export function isMeaningful(activity) {
  return Boolean(
    activity && (activity.created || activity.transitions || activity.comments || activity.worklogs),
  )
}

async function mapLimit(items, limit, mapper) {
  const results = new Array(items.length)
  let cursor = 0
  const size = Math.max(1, Math.min(limit, items.length))
  const workers = Array.from({ length: size }, async () => {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      results[index] = await mapper(items[index], index)
    }
  })
  await Promise.all(workers)
  return results
}

/** Sugerencia vacia: cualquier fila tiene la forma esperada aunque no se calcule. */
const emptySuggestion = () => ({
  gaps: [],
  capped: false,
  openFrom: '',
  openMinutes: 0,
  openSeconds: 0,
})

function toRow(issue, containers) {
  const status = issue.fields?.status
  const issueType = issue.fields?.issuetype?.name ?? ''
  const hasSubtasks = Array.isArray(issue.fields?.subtasks) && issue.fields.subtasks.length > 0
  return {
    id: String(issue.id),
    key: issue.key,
    summary: issue.fields?.summary ?? '(sin titulo)',
    status: status?.name ?? '',
    statusCategory: status?.statusCategory?.key ?? '',
    issueType,
    isContainer: containers.has(issueType.toLowerCase()),
    canImpute: canImputeOn(issueType, { hasSubtasks, containers }),
    assigneeId: issue.fields?.assignee?.accountId ?? '',
    assignee: issue.fields?.assignee?.displayName ?? '',
    touched: false,
    logged: false,
    assigned: false,
    mySeconds: 0,
    entries: 0,
    statusChangedAt: String(issue.fields?.statuscategorychangedate ?? ''),
    estimateSeconds: Number(issue.fields?.timeoriginalestimate ?? 0) || 0,
    remainingSeconds: Number(issue.fields?.timeestimate ?? 0) || 0,
    suggestedSeconds: 0,
    suggestion: emptySuggestion(),
    pinned: false,
    sprint: null,
  }
}

/**
 * Una edicion de analisis en el padre no marca a sus hijos, asi que Jira nunca
 * los da por tocados. Se enlazan aqui: cada campo apunta al hijo cuyo titulo
 * empieza por su prefijo, y si ese hijo no existe, el trabajo cae al DES.
 *
 * Vale para contenedores y para BUGs: colgando de un BUG estan los mismos
 * hijos (AT, DES, QA, MR) con el tipo en el prefijo del titulo.
 */
const ANALYSIS_LINKS = [
  { field: 'Análisis Técnico', targets: [['(AT ', 'AT']] },
  { field: 'Análisis Funcional', targets: [['(AF ', 'AF']] },
  // El triaje no tiene hijo propio: es la antesala del analisis.
  { field: 'PreAnálisis', targets: [['(AF ', 'AF'], ['(AT ', 'AT']] },
]

/** Respaldo cuando el padre no tiene ningun hijo de analisis. */
const FALLBACK_TARGET = ['(DES ', 'DES']

/** Tipos que pueden tener hijos de analisis ademas de los contenedores. */
const ANALYSIS_PARENT_TYPES = new Set(['bug'])

const isAnalysisParent = (row) => row.isContainer
  || ANALYSIS_PARENT_TYPES.has(String(row.issueType ?? '').trim().toLowerCase())

const summaryOf = (child) => String(child.fields?.summary ?? '').trim().toUpperCase()

async function linkParentAnalyses({ jira, rows, upsert }) {
  const wanted = new Map()
  for (const link of ANALYSIS_LINKS) {
    const fieldId = await jira.getFieldIdByName(link.field)
    if (!fieldId) continue
    for (const row of rows.values()) {
      if (!isAnalysisParent(row) || !row.touched) continue
      if (!(row.activity?.editedFieldIds ?? []).includes(fieldId)) continue
      if (!wanted.has(row.key)) wanted.set(row.key, [])
      wanted.get(row.key).push(link)
    }
  }
  if (wanted.size === 0) return

  const children = await jira.findChildrenOfParents([...wanted.keys()])
  const byParent = new Map()
  for (const child of children) {
    const parentKey = child.fields?.parent?.key
    if (!parentKey) continue
    if (!byParent.has(parentKey)) byParent.set(parentKey, [])
    byParent.get(parentKey).push(child)
  }

  for (const [parentKey, links] of wanted) {
    const siblings = byParent.get(parentKey) ?? []
    if (siblings.length === 0) continue

    // Un hijo puede recibir el trabajo de dos campos; se marca una sola vez.
    const targets = new Map()
    for (const link of links) {
      let chosen = null
      let short = ''
      for (const [prefix, label] of link.targets) {
        const child = siblings.find((item) => summaryOf(item).startsWith(prefix))
        if (child) {
          chosen = child
          short = label
          break
        }
      }
      if (!chosen) {
        const fallback = siblings.find((item) => summaryOf(item).startsWith(FALLBACK_TARGET[0]))
        if (!fallback) continue
        chosen = fallback
        short = FALLBACK_TARGET[1]
      }
      const id = String(chosen.id)
      if (!targets.has(id)) targets.set(id, { child: chosen, short, field: link.field })
    }

    for (const { child, short, field } of targets.values()) {
      const row = upsert(child)
      row.touched = true
      row.touchedViaParent = { parent: parentKey, label: short, field }
      const part = { key: 'parent', label: `vía ${short} de ${parentKey}`, detail: field }
      row.activityParts = [part, ...(row.activityParts ?? [])]
      if (!row.activityLabel) row.activityLabel = part.label
      row.meaningful = true
    }
  }
}

/**
 * Read-only daily report. It merges three Jira/Tempo facts into one row per
 * issue:
 *  - touched: the user created, edited or commented on it that day
 *  - logged:  the user logged time on it that day (Tempo)
 *  - assigned: it is assigned to the user and still open
 *
 * Container types (HU, DT, Epic) are hidden unless they carry logged time:
 * a parent task that never takes hours is noise in a timesheet.
 *
 * Nothing here writes to Jira or Tempo.
 */
export async function buildDailyReport({
  jira,
  tempo = null,
  date,
  containerTypes = containerTypesFromEnv(),
  hours = DEFAULT_HOURS,
  startTime = DEFAULT_START_TIME,
}) {
  const me = await jira.getMyself()
  const isToday = localDateOf() === date
  const touched = await jira.findTouchedIssues(date, me.accountId)
  // Las asignadas son la cola abierta AHORA: no existe un "asignadas de aquel
  // dia" sin reconstruir el changelog. En un dia pasado no se piden, o
  // aparecerian tareas creadas hoy en la vista de ayer.
  const assigned = isToday
    ? await jira.findAssignedIssues()
    : { issues: [], jql: '', failed: false }

  const containers = containerTypes instanceof Set ? containerTypes : new Set(containerTypes)
  const containerKeys = new Set([...containers].map((item) => item.toLowerCase()))

  const rows = new Map()
  const sourceIssues = new Map()
  const upsert = (issue) => {
    const id = String(issue.id)
    let row = rows.get(id)
    if (!row) {
      row = toRow(issue, containerKeys)
      row.sprint = jira.sprintOf?.(issue) ?? null
      rows.set(id, row)
      sourceIssues.set(id, issue)
    }
    return row
  }

  for (const issue of touched.issues) upsert(issue).touched = true
  for (const issue of assigned.issues) upsert(issue).assigned = true

  let worklogs = []
  if (tempo) {
    worklogs = await tempo.getWorklogs({ from: date, to: date, accountId: me.accountId })
  }

  const loggedOnly = new Map()
  for (const entry of worklogs) {
    const id = String(entry.issueId ?? entry.issue?.id ?? '')
    if (!id) continue
    const row = rows.get(id)
    if (row) {
      row.logged = true
      row.mySeconds += Number(entry.timeSpentSeconds || 0)
      row.entries += 1
    } else {
      const group = loggedOnly.get(id) ?? []
      group.push(entry)
      loggedOnly.set(id, group)
    }
  }

  for (const [id, entries] of loggedOnly) {
    let issue = null
    try {
      issue = await jira.getIssue(id)
    } catch {
      issue = null
    }
    const row = issue
      ? upsert(issue)
      : {
          id,
          key: `#${id}`,
          summary: '(incidencia no accesible)',
          status: '',
          statusCategory: '',
          issueType: '',
          isContainer: false,
          canImpute: true,
          touched: false,
          assigned: false,
          logged: false,
          mySeconds: 0,
          entries: 0,
          statusChangedAt: '',
          estimateSeconds: 0,
          remainingSeconds: 0,
          suggestedSeconds: 0,
          suggestion: emptySuggestion(),
          pinned: false,
          sprint: null,
        }
    row.logged = true
    row.mySeconds += sumSeconds(entries)
    row.entries += entries.length
    if (!issue) rows.set(id, row)
  }

  // La Daily del sprint en curso se fija arriba aunque hoy no se impute en ella.
  try {
    const daily = await jira.findSprintDaily?.()
    if (daily) upsert(daily).pinned = true
  } catch {
    // Sin Daily el informe sigue igual.
  }

  // La actividad se lee de TODO lo tocado, contenedores incluidos: una edicion
  // del Analisis Tecnico/Funcional de la HU tiene que llegar a su hijo AT/AF.
  const touchedAny = [...rows.values()].filter((row) => row.touched)
  await mapLimit(touchedAny, ACTIVITY_CONCURRENCY, async (row) => {
    try {
      const activity = await jira.getIssueActivity(row.key, { accountId: me.accountId, date })
      const issue = sourceIssues.get(row.id)
      activity.created = issue?.fields?.creator?.accountId === me.accountId
        && String(issue?.fields?.created ?? '').slice(0, 10) === date
      row.activity = activity
      row.activityParts = describeActivityParts(activity)
      row.activityLabel = describeActivity(activity)
      row.meaningful = isMeaningful(activity)
    } catch {
      row.activity = null
      row.activityLabel = ''
      row.meaningful = false
    }
  })

  // Puente padre -> hijo: Jira no toca al hijo cuando cambias un campo del
  // padre, asi que se enlaza aqui y el hijo pasa a contar como tocado.
  await linkParentAnalyses({ jira, rows, upsert })

  const allRows = [...rows.values()]
  const visible = allRows.filter((row) => !row.isContainer || row.logged)

  for (const row of visible) {
    row.isMine = Boolean(row.assigneeId) && row.assigneeId === me.accountId
  }

  // Acumulado de la incidencia hasta la fecha del informe, en una sola consulta
  // con todos los ids (Tempo acepta issueId repetido como filtro).
  const historical = new Map()
  if (tempo && visible.length > 0) {
    try {
      const ids = visible.map((row) => Number(row.id)).filter((id) => Number.isFinite(id) && id > 0)
      const logs = await tempo.getWorklogs({
        from: '2000-01-01',
        to: date,
        accountId: me.accountId,
        issueIds: ids,
      })
      for (const entry of logs) {
        const id = String(entry.issue?.id ?? entry.issueId ?? '')
        if (!id) continue
        historical.set(id, (historical.get(id) ?? 0) + Number(entry.timeSpentSeconds || 0))
      }
    } catch {
      // Sin histórico no se rompe el informe: la columna queda a cero.
    }
  }
  for (const row of visible) {
    row.totalSeconds = historical.get(row.id) ?? 0
  }

  // Tiempo sugerido: huecos entre las acciones del usuario en esa incidencia,
  // cada uno recortado a SUGGESTION_MAX_GAP_MINUTES. Sale solo de lo que paso
  // en la propia tarea ese dia; no compara con otras tareas ni con historicos.
  // Si la tarea es suya, sigue activa y el informe es de hoy, el ultimo cambio
  // queda abierto y se cuenta hasta ahora.
  const now = isToday ? new Date().toISOString() : null
  const targetMinutes = Math.round(targetSecondsFor(date, hours) / 60)
  const maxOpenMinutes = targetMinutes > 0 ? targetMinutes : SUGGESTION_MAX_OPEN_MINUTES

  const jornadaStart = Date.parse(`${date}T${startTime}:00`)

  for (const row of visible) {
    // 1) Lectura preferente: cuanto estuvo la incidencia en un estado activo
    // hoy. Es la que entiende una tarea que se cierra ("DOING desde las 8
    // hasta que la pase a DONE").
    const span = row.activity?.timeline
      ? suggestFromTimeline({
        timeline: row.activity.timeline,
        date,
        now,
        jornadaStart,
        maxMinutes: targetMinutes > 0 ? targetMinutes : SUGGESTION_MAX_OPEN_MINUTES,
      })
      : null

    if (span) {
      row.suggestedSeconds = span.seconds >= 60 ? span.seconds : 0
      row.suggestion = {
        mode: 'span',
        gaps: [],
        capped: span.capped,
        state: span.state,
        from: span.from,
        to: span.to,
        minutes: span.minutes,
        openFrom: '',
        openMinutes: span.to ? 0 : span.minutes,
        openSeconds: span.to ? 0 : span.seconds,
      }
      continue
    }

    // 2) Sin transiciones hoy: huecos entre acciones y, si sigue activa y es
    // suya, ventana abierta desde la ultima accion o el cambio de categoria.
    const events = row.activity?.events ?? []
    const lastEvent = events.length > 0 ? events[events.length - 1].at : ''
    const statusAt = String(row.statusChangedAt ?? '')
    const openFrom = [lastEvent, statusAt]
      .filter((value) => value && String(value).slice(0, 10) === date)
      .sort((a, b) => Date.parse(a) - Date.parse(b))
      .at(-1) ?? ''
    const open = Boolean(now) && row.isMine && isActiveStatus(row.status) && Boolean(openFrom)
    const result = suggestFromActivity(row.activity, { now, open, openFrom, maxOpenMinutes })
    // Menos de un minuto no es una pista: es ruido de dos clics seguidos.
    row.suggestedSeconds = result.seconds >= 60 ? result.seconds : 0
    row.suggestion = {
      mode: 'gaps',
      gaps: result.gaps,
      capped: result.capped,
      openFrom: result.openFrom ?? '',
      openMinutes: result.openMinutes ?? 0,
      openSeconds: result.openSeconds ?? 0,
    }
  }
  const suggestion = {
    available: visible.some((row) => row.suggestedSeconds > 0),
    maxGapMinutes: SUGGESTION_MAX_GAP_MINUTES,
    openTracked: isToday,
    startTime,
  }

  visible.sort((a, b) => {
    // Lo fijado, siempre arriba.
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1
    // Lo del usuario primero. Lo asignado a otras personas o sin asignar queda
    // al final: sigue visible, pero deja de estorbar en lo que le importa.
    if (a.isMine !== b.isMine) return a.isMine ? -1 : 1
    const byStatus = statusRank(a.status) - statusRank(b.status)
    return byStatus || b.mySeconds - a.mySeconds || a.key.localeCompare(b.key)
  })

  const siteUrl = typeof jira.getSiteUrl === 'function' ? jira.getSiteUrl() : ''

  return {
    date,
    user: { accountId: me.accountId, displayName: me.displayName ?? me.emailAddress ?? '' },
    siteUrl,
    jql: touched.jql,
    assignedJql: assigned.jql,
    precise: touched.precise,
    assignedFailed: Boolean(assigned.failed),
    containerTypes: [...containers],
    excludedContainers: allRows.length - visible.length,
    isToday,
    timeSource: tempo ? 'tempo' : 'unavailable',
    suggestion,
    target: { seconds: targetSecondsFor(date, hours), weekday: weekdayOf(date) },
    rows: visible,
    totals: {
      issues: visible.length,
      touched: visible.filter((row) => row.touched).length,
      loggedIssues: visible.filter((row) => row.logged).length,
      assigned: visible.filter((row) => row.assigned && row.statusCategory !== 'done').length,
      mySeconds: visible.reduce((total, row) => total + row.mySeconds, 0),
    },
  }
}
