import { useCallback, useEffect, useState } from 'react'
import { CalendarClock, Database, Plug, RefreshCw, Save, ShieldCheck } from 'lucide-react'

const DAYS = [
  { key: 'mon', label: 'Lunes' },
  { key: 'tue', label: 'Martes' },
  { key: 'wed', label: 'Miércoles' },
  { key: 'thu', label: 'Jueves' },
  { key: 'fri', label: 'Viernes' },
  { key: 'sat', label: 'Sábado' },
  { key: 'sun', label: 'Domingo' },
]

export default function Settings() {
  const [hours, setHours] = useState(null)
  const [startTime, setStartTime] = useState('08:00')
  const [status, setStatus] = useState({ loading: true, saving: false, error: '', saved: false })

  const load = useCallback(async () => {
    setStatus({ loading: true, saving: false, error: '', saved: false })
    try {
      const response = await fetch('/api/settings')
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error || `Error HTTP ${response.status}`)
      setHours(data.hours)
      setStartTime(data.startTime ?? '08:00')
      setStatus({ loading: false, saving: false, error: '', saved: false })
    } catch (cause) {
      setStatus({ loading: false, saving: false, error: cause.message, saved: false })
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  async function save(event) {
    event.preventDefault()
    setStatus((current) => ({ ...current, saving: true, error: '', saved: false }))
    try {
      const response = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hours, startTime }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error || `Error HTTP ${response.status}`)
      setHours(data.hours)
      setStartTime(data.startTime ?? '08:00')
      setStatus({ loading: false, saving: false, error: '', saved: true })
    } catch (cause) {
      setStatus({ loading: false, saving: false, error: cause.message, saved: false })
    }
  }

  const totalWeek = hours ? DAYS.reduce((total, day) => total + Number(hours[day.key] || 0), 0) : 0

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">Configuración</h1>
          <p className="mt-2 text-sm text-slate-500">Jornada laboral y estado de las conexiones.</p>
        </div>
        <button
          onClick={load}
          disabled={status.loading}
          title="Recargar"
          aria-label="Recargar"
          className="inline-flex h-[42px] w-[42px] items-center justify-center rounded-xl border border-slate-200 text-slate-600 transition hover:bg-slate-50 active:scale-95 disabled:opacity-50"
        >
          <RefreshCw size={17} className={status.loading ? 'animate-spin' : ''} />
        </button>
      </div>

      <form onSubmit={save} className="card p-5 md:p-6">
        <div className="mb-5 flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600"><CalendarClock size={20} /></div>
          <div>
            <h2 className="font-semibold text-slate-900">Jornada laboral</h2>
            <p className="mt-1 text-sm text-slate-500">Horas objetivo para cada día de la semana. Se usan para medir si has imputado lo suficiente.</p>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-4 lg:grid-cols-7">
          {DAYS.map((day) => (
            <label key={day.key} className="text-sm font-medium text-slate-600">
              {day.label}
              <input
                type="number"
                min="0"
                max="24"
                step="0.5"
                disabled={!hours}
                value={hours?.[day.key] ?? ''}
                onChange={(event) => setHours({ ...hours, [day.key]: event.target.value })}
                className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-blue-400 disabled:bg-slate-50"
              />
            </label>
          ))}
        </div>

        <div className="mt-5 flex flex-wrap items-end gap-4 border-t border-slate-100 pt-4">
          <label className="text-sm font-medium text-slate-600">
            Inicio de la jornada
            <input
              type="time"
              value={startTime}
              onChange={(event) => setStartTime(event.target.value)}
              className="mt-1.5 block rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-blue-400"
            />
            <span className="mt-1 block text-xs font-normal text-slate-400">Primer instante que cuenta al sugerir tiempo.</span>
          </label>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
          <p className="text-xs text-slate-400">{totalWeek} h por semana</p>
          <div className="flex items-center gap-3">
            {status.saved && <span className="text-xs font-semibold text-emerald-600">Guardado</span>}
            {status.error && <span className="text-xs font-semibold text-red-600">{status.error}</span>}
            <button
              disabled={status.saving || !hours}
              className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {status.saving ? <RefreshCw size={15} className="animate-spin" /> : <Save size={15} />} Guardar
            </button>
          </div>
        </div>
      </form>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="card p-5">
          <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600"><Plug size={20} /></div>
          <h2 className="font-semibold text-slate-900">Conexión con Jira</h2>
          <p className="mt-2 text-sm leading-6 text-slate-500">Las credenciales viven en el archivo <code className="rounded bg-slate-50 px-1">.env</code> y solo las lee el proceso de Node. El navegador nunca las recibe.</p>
          <span className="mt-4 inline-flex rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">Activa</span>
        </div>
        <div className="card p-5">
          <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-violet-50 text-violet-600"><Database size={20} /></div>
          <h2 className="font-semibold text-slate-900">Tiempo en Tempo</h2>
          <p className="mt-2 text-sm leading-6 text-slate-500">Se consulta con <code className="rounded bg-slate-50 px-1">TEMPO_API_TOKEN</code>. Sin ese token la app muestra la actividad de Jira pero no las horas.</p>
          <span className="mt-4 inline-flex rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700">Según configuración</span>
        </div>
      </div>

      <div className="card flex items-start gap-3 p-5">
        <ShieldCheck className="mt-0.5 text-emerald-600" size={20} />
        <div>
          <h3 className="font-semibold text-slate-800">Privacidad</h3>
          <p className="mt-1 text-sm text-slate-500">La aplicación solo escribe en Tempo cuando tú imputas horas. El resto es lectura, y nada se envía a terceros.</p>
        </div>
      </div>
    </div>
  )
}
