export const formatDuration = (seconds) => {
  const minutes = Math.round(Number(seconds || 0) / 60)
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`
}

export const workedToday = (row) => Boolean(row.touched || row.logged)

export const isOpenAssigned = (row) => Boolean(row.assigned) && row.statusCategory !== 'done'

/** Estados en los que la tarea esta en curso. Mismo criterio que el servidor. */
const ACTIVE_STATUS = /DOING|IN[ _-]?PROGRESS|EN CURSO/i

/**
 * Tarea suya y en curso. Aparece aunque hoy no la haya tocado: si esta en
 * DOING, se puede imputar en ella sin haber movido nada en Jira.
 */
export const isInProgress = (row) => Boolean(row?.assigned) && ACTIVE_STATUS.test(String(row?.status ?? ''))

export function originLabel(row) {
  if (row.logged) return 'Registrada'
  if (row.touched) return 'Tocada'
  if (row.assigned) return 'Asignada'
  return '—'
}

/** Clases de la etiqueta de estado. Suaves a proposito: el estado no es lo importante. */
export const STATUS_TONE = {
  doing: 'bg-blue-50 text-blue-700 ring-blue-200',
  blocked: 'bg-red-100 text-red-700 ring-red-200',
  failed: 'bg-red-50 text-red-500 ring-red-100',
  done: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  pending: 'bg-slate-100 text-slate-600 ring-slate-200',
  neutral: 'bg-slate-50 text-slate-500 ring-slate-200',
}

const STATUS_TONES = [
  [/^(DOING|IN PROGRESS|EN CURSO)$/, 'doing'],
  [/^(BLOCKED|BLOQUEAD[OA])$/, 'blocked'],
  [/^(FAILED|FALLID[OA])$/, 'failed'],
  [/^(DONE|HECHO|HECHA|CERRAD[OA])$/, 'done'],
  [/^(PENDING|PENDIENTE)$/, 'pending'],
]

/** Token de color para la etiqueta de estado. Nunca decide nada, solo pinta. */
export function statusTone(status) {
  const value = String(status ?? '').trim().toUpperCase()
  if (!value) return 'neutral'
  for (const [pattern, tone] of STATUS_TONES) {
    if (pattern.test(value)) return tone
  }
  return 'neutral'
}

const SPRINT_STATE_RANK = { active: 0, future: 1, closed: 2 }

/**
 * Groups rows by sprint: the active one first, then by how much work carries,
 * and the backlog (no sprint) last. Sorting by size keeps the bucket the user
 * is actually working in at the top without guessing names.
 */
export function groupBySprint(rows) {
  const groups = new Map()
  for (const row of rows) {
    const name = row.sprint?.name ?? ''
    if (!groups.has(name)) {
      groups.set(name, { name, state: row.sprint?.state ?? '', rows: [] })
    }
    groups.get(name).rows.push(row)
  }
  return [...groups.values()].sort((a, b) => {
    const byState = (SPRINT_STATE_RANK[a.state] ?? 3) - (SPRINT_STATE_RANK[b.state] ?? 3)
    if (byState !== 0) return byState
    if (a.rows.length !== b.rows.length) return b.rows.length - a.rows.length
    return a.name.localeCompare(b.name)
  })
}

/** Texto corto para el tooltip de una asignación reciente. */
export function describeAssignment(assignment) {
  if (!assignment) return ''
  const who = assignment.by?.displayName || 'un compañero'
  const at = typeof assignment.at === 'string' ? assignment.at : ''
  const when = at ? ` · ${at.slice(8, 10)}/${at.slice(5, 7)} ${at.slice(11, 16)}` : ''
  return `Asignada por ${who}${when}`
}

/**
 * Segundos desde el inicio de la jornada hasta ahora. Solo tiene sentido para
 * una tarea que has subido a mano: es tu forma de decir "estoy en esta".
 */
export function elapsedSinceWorkdayStart({ startTime = '08:00', date, now = new Date() }) {
  if (!date) return 0
  const startMs = Date.parse(`${date}T${startTime}:00`)
  if (!Number.isFinite(startMs)) return 0
  return Math.max(0, Math.round(((now.getTime() - startMs) / 60000) * 60))
}
