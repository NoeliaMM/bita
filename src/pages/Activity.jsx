import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Activity as ActivityIcon, AlarmClock, AlarmClockPlus, AlertTriangle, ArrowUp, ChevronDown, ChevronLeft, ChevronRight, Clock3, ExternalLink, ListChecks, Pin, RefreshCw, Search, StickyNote } from 'lucide-react'
import ImputeDialog from '../components/ImputeDialog'
import TaskNoteDialog from '../components/TaskNoteDialog'
import StatCard from '../components/StatCard'
import { localDateString, shiftDate } from '../lib/dates'
import { useDailyReport } from '../lib/useDailyReport'
import { STATUS_TONE, describeAssignment, elapsedSinceWorkdayStart, formatDuration, groupBySprint, isInProgress, isOpenAssigned, originLabel, statusTone, workedToday } from '../lib/activityView'
import { useMentionsContext } from '../lib/MentionsProvider'

const TABS = [
  { id: 'worked', label: 'Trabajado' },
  { id: 'pending', label: 'Sin imputar' },
  { id: 'assigned', label: 'Asignadas' },
]

const SPRINT_DOT = {
  active: 'bg-blue-500',
  future: 'bg-amber-400',
  closed: 'bg-slate-300',
}

const PROMOTED_KEY = 'bita.activity.promoted'

function readPromoted(date) {
  try {
    const raw = JSON.parse(localStorage.getItem(PROMOTED_KEY) ?? '{}')
    const list = raw?.[date]
    return new Set(Array.isArray(list) ? list : [])
  } catch {
    return new Set()
  }
}

function writePromoted(date, keys) {
  try {
    const raw = JSON.parse(localStorage.getItem(PROMOTED_KEY) ?? '{}')
    const next = { ...(raw && typeof raw === 'object' ? raw : {}), [date]: [...keys] }
    // Solo los ultimos 10 dias: es un atajo del dia, no un historico.
    const keep = Object.keys(next).sort().slice(-10)
    const pruned = Object.fromEntries(keep.map((key) => [key, next[key]]))
    localStorage.setItem(PROMOTED_KEY, JSON.stringify(pruned))
  } catch {
    // Sin localStorage la promocion dura lo que dure la sesion.
  }
}

const SPRINT_ACCENT = {
  active: 'border-l-blue-500',
  future: 'border-l-amber-400',
  closed: 'border-l-slate-300',
}

const ORIGIN_DOT = {
  Registrada: { tone: 'bg-emerald-500', hint: 'Tiempo registrado hoy' },
  Tocada: { tone: 'bg-blue-500', hint: 'Trabajada hoy sin tiempo imputado' },
  Asignada: { tone: 'bg-slate-300', hint: 'Asignada, sin actividad hoy' },
}

function KeyCell({ row, siteUrl }) {
  const origin = ORIGIN_DOT[originLabel(row)] ?? ORIGIN_DOT.Asignada
  return (
    <div className="flex items-center gap-2">
      <span className={`h-2 w-2 shrink-0 rounded-full ${origin.tone}`} title={origin.hint} />
      {siteUrl ? (
        <a
          href={`${siteUrl}/browse/${row.key}`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
        >
          {row.key}
          <ExternalLink size={11} className="text-slate-300" />
        </a>
      ) : (
        <span className="font-semibold text-blue-700">{row.key}</span>
      )}
    </div>
  )
}

function suggestionTitle(row) {
  const suggestion = row.suggestion ?? {}
  if (suggestion.mode === 'promoted') {
    const cap = suggestion.capped
      ? ` · recortado a lo que queda de jornada (${formatDuration(suggestion.remaining)})`
      : ''
    return `Desde el inicio de la jornada (${suggestion.startTime}) hasta ahora${cap}`
  }
  if (suggestion.mode === 'span') {
    const from = String(suggestion.from ?? '').slice(11, 16)
    const to = suggestion.to ? String(suggestion.to).slice(11, 16) : 'ahora'
    const cap = suggestion.capped ? ' · recortado al tope del día' : ''
    return `Tiempo en ${suggestion.state}: ${from}→${to} (${suggestion.minutes} min)${cap}`
  }
  const parts = (suggestion.gaps ?? []).map((gap) => {
    const from = String(gap.from).slice(11, 16)
    const to = String(gap.to).slice(11, 16)
    const label = gap.counted < gap.minutes ? `${gap.minutes}m → ${gap.counted}m` : `${gap.minutes}m`
    return `${from}→${to} (${label})`
  })
  if (suggestion.openMinutes > 0) {
    const from = String(suggestion.openFrom).slice(11, 16)
    const counted = Math.round(suggestion.openSeconds / 60)
    const label = counted < suggestion.openMinutes ? `${suggestion.openMinutes}m → ${counted}m` : `${suggestion.openMinutes}m`
    parts.push(`${from}→ahora (${label})`)
  }
  const capped = suggestion.capped ? ' · recortado para no contar tiempo muerto' : ''
  return `Tiempo entre tus cambios de estado: ${parts.join(' · ')}${capped}`
}

function IssueTable({ rows, siteUrl, empty, onImpute, assignmentsByKey, onRowDoubleClick, promotedKeys, notesByKey, onNote }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[820px] table-fixed text-left text-sm">
        <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-400">
          <tr>
            <th className="w-[11%] px-4 py-3 font-semibold">Incidencia</th>
            <th className="w-[35%] px-4 py-3 font-semibold">Título</th>
            <th className="w-[8%] px-4 py-3 font-semibold">Estado</th>
            <th className="w-[11%] px-4 py-3 font-semibold">Hoy</th>
            <th className="w-[8%] px-4 py-3 font-semibold">Total</th>
            <th className="w-[7%] px-4 py-3 font-semibold">Estimado</th>
            <th className="hidden w-[20%] px-4 py-3 font-semibold xl:table-cell">Qué hiciste</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row) => (
            <tr
              key={row.id}
              onDoubleClick={() => onRowDoubleClick?.(row)}
              className={`group hover:bg-slate-50/70 ${onRowDoubleClick ? 'cursor-pointer' : ''}`}
            >
              <td className="px-4 py-3"><KeyCell row={row} siteUrl={siteUrl} /></td>
              <td className="px-4 py-3">
                <div className="flex items-center gap-2">
                  {promotedKeys?.has(row.key) && (
                    <span
                      title="Movida a mano desde En curso · doble clic para devolverla"
                      className="shrink-0 text-slate-400"
                    >
                      <ArrowUp size={13} />
                    </span>
                  )}
                  {row.pinned && (
                    <span title="Fijada: la Daily del sprint actual" className="shrink-0 text-amber-500">
                      <Pin size={13} className="rotate-45" />
                    </span>
                  )}
                  {assignmentsByKey?.has(row.key) && (
                    <span
                      title={describeAssignment(assignmentsByKey.get(row.key))}
                      className="shrink-0 rounded-full bg-blue-600 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white"
                    >
                      nueva
                    </span>
                  )}
                  <span className="min-w-0 truncate text-slate-800" title={row.summary}>{row.summary}</span>
                  {!row.isMine && !row.key.startsWith('#') && (
                    <span className="max-w-[120px] shrink-0 truncate text-xs text-slate-400" title={row.assignee || 'Sin asignar'}>
                      · {row.assignee || 'Sin asignar'}
                    </span>
                  )}
                  {onNote && (
                    <button
                      type="button"
                      onClick={() => onNote(row)}
                      title={notesByKey?.[row.key]?.text || 'Añadir una nota'}
                      aria-label={notesByKey?.[row.key]?.text ? `Nota: ${notesByKey[row.key].text}` : `Añadir una nota a ${row.key}`}
                      className={`shrink-0 rounded p-0.5 transition focus-visible:opacity-100 ${
                        notesByKey?.[row.key]?.text
                          ? 'text-amber-500 hover:bg-amber-50'
                          : 'text-slate-300 opacity-0 hover:text-amber-500 group-hover:opacity-100'
                      }`}
                    >
                      <StickyNote size={13} />
                    </button>
                  )}
                </div>
              </td>
              <td className="px-4 py-3">
                {row.status ? (
                  <span
                    title={row.status}
                    className={`inline-block max-w-full truncate rounded-full px-2 py-0.5 align-middle text-[11px] font-semibold ring-1 ${STATUS_TONE[statusTone(row.status)]}`}
                  >
                    {row.status}
                  </span>
                ) : (
                  <span className="text-slate-400">—</span>
                )}
              </td>
              <td className="px-4 py-3">
                {row.canImpute === false ? (
                  <div
                    className="px-1 py-1 font-semibold text-slate-400"
                    title={`${row.issueType || 'Las tareas padre'} solo agrupa trabajo: no se imputa en ella.`}
                  >
                    {row.mySeconds ? formatDuration(row.mySeconds) : '—'}
                  </div>
                ) : (
                <div className="flex flex-col items-start gap-0.5">
                  <button
                    onClick={() => onImpute?.(row)}
                    onDoubleClick={(event) => event.stopPropagation()}
                    title={row.mySeconds ? 'Editar el tiempo de hoy' : 'Imputar tiempo hoy'}
                    aria-label={`${row.mySeconds ? 'Editar' : 'Imputar'} el tiempo de ${row.key}`}
                    className="inline-flex items-center gap-1 rounded-lg px-1 py-1 font-semibold transition hover:bg-blue-50 active:scale-95"
                  >
                    {row.mySeconds ? (
                      <span className="text-slate-700 underline decoration-slate-300 decoration-dotted underline-offset-4">
                        {formatDuration(row.mySeconds)}
                      </span>
                    ) : (
                      <AlarmClockPlus size={17} className={workedToday(row) ? 'text-orange-500' : 'text-slate-300'} />
                    )}
                  </button>
                  {row.suggestedSeconds > 0 && (
                    <span
                      title={suggestionTitle(row)}
                      className="cursor-help pl-1 text-[11px] font-medium text-slate-400"
                    >
                      ~{formatDuration(row.suggestedSeconds)}
                    </span>
                  )}
                </div>
                )}
              </td>
              <td className="truncate px-4 py-3 text-slate-500" title="Tiempo acumulado en la incidencia hasta esta fecha">
                {row.totalSeconds ? formatDuration(row.totalSeconds) : '—'}
              </td>
              <td
                className="px-4 py-3"
                title={row.estimateSeconds
                  ? `Estimación${row.remainingSeconds !== row.estimateSeconds ? ` · quedan ${formatDuration(row.remainingSeconds)}` : ''}`
                  : 'Sin estimación en Jira'}
              >
                {row.estimateSeconds ? (
                  <span className="text-slate-600">{formatDuration(row.estimateSeconds)}</span>
                ) : (
                  <span className="text-slate-300">—</span>
                )}
              </td>
              <td className="hidden px-4 py-3 xl:table-cell">
                {(row.activityParts ?? []).length === 0 ? (
                  <span className="text-xs text-slate-400">—</span>
                ) : (
                  <div className="truncate text-xs text-slate-500">
                    {row.activityParts.map((part, index) => (
                      <span key={part.key}>
                        {index > 0 && <span className="mx-1 text-slate-300">·</span>}
                        <span
                          title={part.detail || undefined}
                          className={part.detail
                            ? 'cursor-help underline decoration-slate-300 decoration-dotted underline-offset-2'
                            : undefined}
                        >
                          {part.label}
                        </span>
                      </span>
                    ))}
                  </div>
                )}
              </td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan="7" className="px-5 py-12 text-center text-slate-400">{empty}</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}

export default function Activity() {
  const [date, setDate] = useState(localDateString())
  const [query, setQuery] = useState('')
  const [searchParams] = useSearchParams()
  const [promoted, setPromoted] = useState(() => new Set())
  const [taskNotes, setTaskNotes] = useState({})
  const [noting, setNoting] = useState(null)
  const [tab, setTab] = useState(searchParams.get('tab') === 'asignadas' ? 'assigned' : 'worked')
  const [imputing, setImputing] = useState(null)
  const { report, error, loading, refreshing, reload } = useDailyReport(date)

  useEffect(() => {
    setPromoted(readPromoted(date))
  }, [date])

  useEffect(() => {
    let alive = true
    fetch('/api/task-notes')
      .then((response) => response.json().catch(() => null))
      .then((data) => {
        if (alive && data?.notes) setTaskNotes(data.notes)
      })
      .catch(() => {
        // Sin notas el listado funciona igual.
      })
    return () => {
      alive = false
    }
  }, [])

  function promote(key, on) {
    setPromoted((current) => {
      const next = new Set(current)
      if (on) next.add(key)
      else next.delete(key)
      writePromoted(date, next)
      return next
    })
  }
  const { assignments } = useMentionsContext()
  const assignmentsByKey = useMemo(
    () => new Map((assignments ?? []).map((item) => [item.key, item])),
    [assignments],
  )

  // Las asignadas son la cola abierta de hoy: en un dia pasado no existen.
  const tabs = report?.isToday === false ? TABS.filter((item) => item.id !== 'assigned') : TABS
  const currentTab = tabs.some((item) => item.id === tab) ? tab : 'worked'

  const { worked, pending, assigned } = useMemo(() => {
    if (!report) return { worked: [], pending: [], assigned: [] }
    // La actividad del dia: tocadas, registradas y la fijada. Las de DOING sin
    // tocar van aparte, en un cajon plegado, para no mezclarse con el dia.
    const allWorked = report.rows.filter((row) => workedToday(row) || row.pinned || promoted.has(row.key))
    return {
      worked: allWorked,
      // "Sin imputar" sigue significando "tocada sin horas".
      pending: allWorked.filter((row) => row.mySeconds === 0 && row.touched),
      assigned: report.rows.filter((row) => isOpenAssigned(row) && !workedToday(row)),
    }
  }, [report, promoted])

  const visible = useMemo(() => {
    const source = currentTab === 'pending' ? pending : currentTab === 'assigned' ? assigned : worked
    const needle = query.trim().toLowerCase()
    if (!needle) return source
    return source.filter((row) => `${row.key} ${row.summary} ${row.status}`.toLowerCase().includes(needle))
  }, [currentTab, worked, pending, assigned, query])

  const sprintGroups = useMemo(
    () => (currentTab === 'assigned' ? groupBySprint(visible) : []),
    [currentTab, visible],
  )

  // Tareas suyas en curso que hoy no has tocado: aparte, plegadas y a mano.
  const progress = useMemo(() => {
    if (!report) return []
    const rows = report.rows.filter((row) => isInProgress(row) && !workedToday(row) && !promoted.has(row.key))
    const needle = query.trim().toLowerCase()
    if (!needle) return rows
    return rows.filter((row) => `${row.key} ${row.summary} ${row.status}`.toLowerCase().includes(needle))
  }, [report, query, promoted])
  const [showProgress, setShowProgress] = useState(false)

  // Una tarea subida a mano no tiene actividad hoy de la que tirar, asi que su
  // sugerencia arranca en el inicio de la jornada: es tu forma de decir "estoy".
  const visibleRows = useMemo(() => {
    if (visible.length === 0 || promoted.size === 0 || !report?.isToday) return visible
    const startTime = report.suggestion?.startTime ?? '08:00'
    const elapsed = elapsedSinceWorkdayStart({ startTime, date, now: new Date() })
    // No se puede sugerir mas de lo que falta por imputar: lo ya registrado hoy,
    // en esta tarea o en otras, ya ocupa su parte de la jornada.
    const remaining = Math.max(0, (report.target?.seconds ?? 0) - (report.totals?.mySeconds ?? 0))
    const seconds = Math.min(elapsed, remaining)
    if (seconds < 60) return visible
    return visible.map((row) => (
      row.suggestedSeconds > 0 || !promoted.has(row.key)
        ? row
        : {
            ...row,
            suggestedSeconds: Math.min(elapsed, remaining),
            suggestion: { mode: 'promoted', startTime, capped: elapsed > remaining, remaining },
          }
    ))
  }, [visible, report, promoted, date])

  const counts = { worked: worked.length, pending: pending.length, assigned: assigned.length }
  const targetSeconds = report?.target?.seconds ?? 0
  const imputed = report?.totals.mySeconds ?? 0
  const remaining = Math.max(0, targetSeconds - imputed)
  const percent = targetSeconds > 0 ? Math.min(100, Math.round((imputed / targetSeconds) * 100)) : 0

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">Mi actividad</h1>
          <p className="mt-2 text-sm text-slate-500">
            Lo que has tocado, lo que falta por imputar y lo que tienes asignado.
          </p>
        </div>
        <div className="flex items-end gap-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="activity-date" className="text-sm font-medium text-slate-600">Fecha</label>
            <div className="flex items-center gap-1">
              <button
                onClick={() => setDate(shiftDate(date, -1))}
                title="Día anterior"
                aria-label="Día anterior"
                className="inline-flex h-[42px] w-9 items-center justify-center rounded-xl border border-slate-200 text-slate-600 transition hover:bg-slate-50 active:scale-95"
              >
                <ChevronLeft size={17} />
              </button>
              <input
                id="activity-date"
                type="date"
                value={date}
                onChange={(event) => setDate(event.target.value)}
                className="block rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-blue-400"
              />
              <button
                onClick={() => setDate(shiftDate(date, 1))}
                disabled={date >= localDateString()}
                title={date >= localDateString() ? 'Ya estás en hoy' : 'Día siguiente'}
                aria-label="Día siguiente"
                className="inline-flex h-[42px] w-9 items-center justify-center rounded-xl border border-slate-200 text-slate-600 transition hover:bg-slate-50 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronRight size={17} />
              </button>
            </div>
          </div>
          <button
            onClick={reload}
            disabled={refreshing}
            title="Actualizar"
            aria-label="Actualizar"
            className="inline-flex h-[42px] w-[42px] items-center justify-center rounded-xl border border-slate-200 text-slate-600 transition hover:bg-slate-50 active:scale-95 disabled:opacity-50"
          >
            <RefreshCw size={17} className={refreshing ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-800">
          <AlertTriangle size={17} className="mt-0.5 shrink-0" />
          <div>
            <span className="font-semibold">No se pudo cargar la actividad.</span> {error}
          </div>
        </div>
      )}

      {report && targetSeconds > 0 && (
        <div className="card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="font-medium text-slate-700">Jornada</span>
            <span className="text-slate-500">
              {formatDuration(imputed)} de {formatDuration(targetSeconds)}
              {remaining > 0 ? (
                <>
                  {' · '}
                  <span className="font-semibold text-red-600">faltan {formatDuration(remaining)}</span>
                </>
              ) : (
                ' · completa'
              )}
            </span>
          </div>
          <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className={`h-2.5 rounded-full transition-all ${remaining > 0 ? 'bg-blue-600' : 'bg-emerald-500'}`}
              style={{ width: `${percent}%` }}
            />
          </div>
        </div>
      )}

      <div className={`grid gap-4 sm:grid-cols-2 ${report?.isToday === false ? 'xl:grid-cols-3' : 'xl:grid-cols-4'}`}>
        <StatCard label="Tiempo imputado" value={report ? formatDuration(imputed) : '—'} hint={targetSeconds > 0 ? `de ${formatDuration(targetSeconds)}` : 'Día no laborable'} icon={Clock3} tone="blue" />
        <StatCard label="Tocadas" value={report ? report.totals.touched : '—'} hint="Con actividad tuya" icon={ActivityIcon} tone="emerald" />
        <StatCard label="Sin imputar" value={report ? pending.length : '—'} hint="Tocadas sin horas" icon={AlarmClock} tone="amber" />
        {report?.isToday !== false && (
          <StatCard label="Asignadas abiertas" value={report ? report.totals.assigned : '—'} hint="Pendientes de cerrar" icon={ListChecks} tone="violet" />
        )}
      </div>

      {report && report.timeSource !== 'tempo' && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-800">
          <AlertTriangle size={17} className="mt-0.5 shrink-0" />
          <div>
            Sin <code className="rounded bg-white px-1">TEMPO_API_TOKEN</code> no hay datos de tiempo, así que no puedo saber qué falta por imputar.
          </div>
        </div>
      )}

      {report?.excludedContainers > 0 && (
        <p className="text-xs text-slate-400">
          Se ocultan {report.excludedContainers} tareas padre ({report.containerTypes.join(', ')}) sin tiempo registrado.
        </p>
      )}

      <section className="card overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-1">
            {tabs.map((item) => (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={`rounded-lg px-3 py-2 text-sm font-semibold transition ${
                  currentTab === item.id ? 'bg-blue-50 text-blue-700' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-800'
                }`}
              >
                {item.label} <span className="ml-1 text-xs font-normal text-slate-400">{counts[item.id]}</span>
              </button>
            ))}
          </div>
          <div className="relative w-full sm:max-w-xs">
            <Search size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Buscar por incidencia o descripción..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-3 text-sm outline-none focus:border-blue-400 focus:bg-white"
            />
          </div>
        </div>

        {currentTab === 'assigned' && sprintGroups.length > 0 ? (
          <div>
            {sprintGroups.map((group) => (
              <div key={group.name || 'sin-sprint'} className="border-t border-slate-200 first:border-t-0">
                <div className={`flex items-center justify-between border-l-4 ${SPRINT_ACCENT[group.state] ?? 'border-l-slate-300'} bg-slate-100/80 px-4 py-2.5`}>
                  <span className="inline-flex min-w-0 items-center gap-2">
                    <span className={`h-2 w-2 shrink-0 rounded-full ${SPRINT_DOT[group.state] ?? 'bg-slate-300'}`} />
                    <span className="truncate text-xs font-bold uppercase tracking-wide text-slate-700">
                      {group.name || 'Sin sprint'}
                    </span>
                    {group.state === 'future' && (
                      <span className="shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-700">
                        próximo
                      </span>
                    )}
                  </span>
                  <span className="ml-3 shrink-0 rounded-full bg-white px-2 py-0.5 text-[11px] font-bold text-slate-600 shadow-sm ring-1 ring-slate-200">
                    {group.rows.length}
                  </span>
                </div>
                <IssueTable
                  rows={group.rows}
                  siteUrl={report?.siteUrl}
                  assignmentsByKey={assignmentsByKey}
                  notesByKey={taskNotes}
                  onNote={setNoting}
                  onImpute={setImputing}
                />
              </div>
            ))}
          </div>
        ) : (
        <IssueTable
          rows={visibleRows}
          siteUrl={report?.siteUrl}
          assignmentsByKey={assignmentsByKey}
          promotedKeys={promoted}
          notesByKey={taskNotes}
          onNote={setNoting}
          onImpute={setImputing}
          onRowDoubleClick={(row) => {
            if (promoted.has(row.key)) promote(row.key, false)
          }}
          empty={
            loading
              ? 'Cargando…'
              : currentTab === 'pending'
                ? 'Todo lo que has tocado tiene horas imputadas.'
                : currentTab === 'assigned'
                  ? report?.assignedFailed
                    ? 'Esta instancia no permitió consultar las asignadas.'
                    : 'No tienes incidencias asignadas abiertas.'
                  : 'Sin actividad para esa fecha.'
          }
        />
        )}

        {currentTab === 'worked' && progress.length > 0 && (
          <>
            <button
              type="button"
              onClick={() => setShowProgress((value) => !value)}
              aria-expanded={showProgress}
              title="Doble clic en una fila para subirla a la actividad del día"
              className="flex w-full items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/60 px-4 py-3 text-left transition hover:bg-slate-100"
            >
              <span className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600">
                {showProgress ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                En curso sin tocar {report?.isToday === false ? 'este día' : 'hoy'}
              </span>
              <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-bold text-slate-600 ring-1 ring-slate-200">
                {progress.length}
              </span>
            </button>
            {showProgress && (
              <IssueTable
                rows={progress}
                siteUrl={report?.siteUrl}
                assignmentsByKey={assignmentsByKey}
                notesByKey={taskNotes}
                onNote={setNoting}
                onImpute={setImputing}
                onRowDoubleClick={(row) => promote(row.key, true)}
              />
            )}
          </>
        )}
      </section>

      {noting && (
        <TaskNoteDialog
          row={noting}
          note={taskNotes[noting.key] ?? null}
          onClose={() => setNoting(null)}
          onSaved={(key, note) => {
            setTaskNotes((current) => {
              const next = { ...current }
              if (note) next[key] = { text: note.text, updatedAt: note.updatedAt }
              else delete next[key]
              return next
            })
          }}
        />
      )}

      {imputing && (
        <ImputeDialog
          row={imputing}
          date={date}
          onClose={() => setImputing(null)}
          onSaved={reload}
        />
      )}
    </div>
  )
}
