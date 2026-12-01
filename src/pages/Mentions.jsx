import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, AtSign, CheckCheck, ListChecks, RefreshCw } from 'lucide-react'
import { STATUS_TONE, statusTone } from '../lib/activityView'
import { useMentionsContext } from '../lib/MentionsProvider'

function relativeTime(value) {
  const then = Date.parse(value ?? '')
  if (!Number.isFinite(then)) return ''
  const minutes = Math.round((Date.now() - then) / 60000)
  if (minutes < 1) return 'ahora'
  if (minutes < 60) return `hace ${minutes} min`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `hace ${hours} h`
  return `hace ${Math.round(hours / 24)} d`
}

const MentionRow = memo(function MentionRow({ mention, unread, flash }) {
  const tone = flash
    ? 'bg-emerald-50'
    : unread
      ? 'bg-blue-50/60'
      : 'bg-transparent'

  return (
    <article className={`flex items-start gap-4 p-5 transition-colors duration-700 ${tone}`}>
      <span
        className={`mt-2 h-2 w-2 shrink-0 rounded-full transition-colors duration-500 ${unread ? 'bg-blue-500' : 'bg-transparent'}`}
        aria-hidden="true"
      />
      <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
        <AtSign size={17} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-slate-800">{mention.issueKey}</span>
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${STATUS_TONE[statusTone(mention.status)]}`}
          >
            {mention.status || '—'}
          </span>
          <span className="text-xs text-slate-400">
            {mention.author} · {relativeTime(mention.created)}
          </span>
          {unread && <span className="text-[10px] font-bold uppercase tracking-wide text-blue-600">nueva</span>}
        </div>
        <p className="mt-1 truncate text-sm text-slate-600">{mention.summary}</p>
        <p className="mt-2 text-sm leading-6 text-slate-500">{mention.excerpt || '—'}</p>
      </div>
    </article>
  )
})

export default function Mentions() {
  const { mentions, initial, refreshing, error, unread, unreadIds, refresh, markAllRead, assignments } = useMentionsContext()
  const [flashIds, setFlashIds] = useState(() => new Set())
  const [celebrating, setCelebrating] = useState(false)
  const timers = useRef([])

  useEffect(() => () => timers.current.forEach(clearTimeout), [])

  const handleMarkAllRead = useCallback(() => {
    if (unreadIds.length === 0) return
    setFlashIds(new Set(unreadIds))
    setCelebrating(true)
    markAllRead()
    timers.current.push(setTimeout(() => setFlashIds(new Set()), 800))
    timers.current.push(setTimeout(() => setCelebrating(false), 1600))
  }, [unreadIds, markAllRead])

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">Radar</h1>
          <p className="mt-2 text-sm text-slate-500">
            Comentarios de Jira donde te nombran. Se revisan automáticamente cada 15 minutos.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={refresh}
            disabled={refreshing}
            title="Actualizar"
            aria-label="Actualizar"
            className="inline-flex h-[42px] w-[42px] items-center justify-center rounded-xl border border-slate-200 text-slate-600 transition hover:bg-slate-50 active:scale-95 disabled:opacity-50"
          >
            <RefreshCw size={17} className={refreshing ? 'animate-spin' : ''} />
          </button>
          <button
            onClick={handleMarkAllRead}
            disabled={unread === 0 && !celebrating}
            title={unread > 0 ? `Marcar ${unread} como leídas` : 'Marcar como leídas'}
            aria-label={unread > 0 ? `Marcar ${unread} menciones como leídas` : 'Marcar menciones como leídas'}
            className={`inline-flex h-[42px] w-[42px] items-center justify-center rounded-xl border transition active:scale-95 disabled:opacity-50 ${
              celebrating
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : unread > 0
                  ? 'border-blue-200 bg-blue-50 text-blue-600 hover:bg-blue-100'
                  : 'border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <CheckCheck
              size={17}
              className={celebrating ? 'scale-125 transition-transform duration-300' : 'transition-transform duration-300'}
            />
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-800">
          <AlertTriangle size={17} className="mt-0.5 shrink-0" />
          <div>
            <span className="font-semibold">No se pudieron cargar las menciones.</span> {error}
          </div>
        </div>
      )}

      <p className="text-sm text-slate-500">
        {initial
          ? 'Buscando menciones…'
          : `${mentions.length} ${mentions.length === 1 ? 'mención' : 'menciones'} en los últimos 14 días`}
        {unread > 0 && <span className="ml-2 font-semibold text-blue-600">{unread} sin leer</span>}
      </p>

      {(assignments?.length ?? 0) > 0 && (
        <Link
          to="/?tab=asignadas"
          className="flex items-center gap-3 rounded-xl border border-blue-200 bg-blue-50/60 px-4 py-3 text-sm text-blue-800 transition hover:bg-blue-50"
        >
          <ListChecks size={16} className="shrink-0" />
          <span className="min-w-0 flex-1">
            <strong>{assignments.length}</strong>{' '}
            {assignments.length === 1 ? 'tarea asignada' : 'tareas asignadas'} por un compañero en las últimas 48 horas.
            <span className="mt-0.5 block truncate text-xs text-blue-600/80">
              {assignments.map((item) => `${item.key} · ${item.by?.displayName || 'sin nombre'}`).join('  ·  ')}
            </span>
          </span>
          <span className="shrink-0 font-semibold">Ver</span>
        </Link>
      )}

      <section className="card divide-y divide-slate-100 overflow-hidden">
        {mentions.map((mention) => (
          <MentionRow
            key={mention.id}
            mention={mention}
            unread={unreadIds.includes(mention.id)}
            flash={flashIds.has(mention.id)}
          />
        ))}
        {!initial && mentions.length === 0 && !error && (
          <p className="px-5 py-16 text-center text-sm text-slate-400">
            Nadie te ha mencionado en los últimos 14 días.
          </p>
        )}
      </section>

      <p className="text-xs text-slate-400">
        Solo se cuentan menciones reales en comentarios ajenos; un comentario tuyo no genera aviso.{' '}
        <Link to="/" className="font-semibold text-blue-600 hover:text-blue-700">Volver a mi actividad</Link>
      </p>
    </div>
  )
}
