import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, Clock3, Pencil, RefreshCw, Trash2, X } from 'lucide-react'
import { formatDuration } from '../lib/activityView'

const emptyForm = { hours: '', minutes: '', description: '' }

export default function ImputeDialog({ row, date, onClose, onSaved }) {
  const [list, setList] = useState({ loading: true, worklogs: [], totalSeconds: 0 })
  const [form, setForm] = useState(emptyForm)
  const [editingId, setEditingId] = useState(null)
  const [confirm, setConfirm] = useState(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setList((current) => ({ ...current, loading: true }))
    try {
      const response = await fetch(`/api/worklogs?issueId=${encodeURIComponent(row.id)}&date=${date}`)
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error || `Error HTTP ${response.status}`)
      setList({ loading: false, worklogs: data.worklogs ?? [], totalSeconds: data.totalSeconds ?? 0 })
    } catch (cause) {
      setList({ loading: false, worklogs: [], totalSeconds: 0 })
      setError(cause.message)
    }
  }, [row.id, date])

  useEffect(() => {
    load()
  }, [load])

  // Si solo hay un registro, abrir directamente en modo edición: al pulsar el
  // tiempo de la fila se espera editar, no añadir otro.
  const autoEdited = useRef(false)
  useEffect(() => {
    if (autoEdited.current || list.loading) return
    autoEdited.current = true
    if (list.worklogs.length === 1) startEdit(list.worklogs[0])
  }, [list])

  const seconds = Number(form.hours || 0) * 3600 + Number(form.minutes || 0) * 60

  function startEdit(entry) {
    setEditingId(entry.id)
    setConfirm(null)
    setError('')
    setForm({
      hours: String(Math.floor(entry.seconds / 3600)),
      minutes: String(Math.floor((entry.seconds % 3600) / 60)),
      description: entry.description ?? '',
    })
  }

  function cancelEdit() {
    setEditingId(null)
    setForm(emptyForm)
    setError('')
  }

  async function submit(event, options = {}) {
    event?.preventDefault()
    if (seconds <= 0) {
      setError('Indica una duración mayor que cero.')
      return
    }
    setSaving(true)
    setError('')
    try {
      const isEdit = editingId !== null
      const response = await fetch(isEdit ? `/api/worklogs/${encodeURIComponent(editingId)}` : '/api/worklogs', {
        method: isEdit ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          issueId: Number(row.id),
          date,
          seconds,
          description: form.description,
          confirm: options.confirm === true,
        }),
      })
      const data = await response.json().catch(() => null)
      if (response.status === 409) {
        setConfirm({ existingSeconds: data?.existingSeconds ?? 0 })
        return
      }
      if (!response.ok) throw new Error(data?.error || `Error HTTP ${response.status}`)
      setConfirm(null)
      setEditingId(null)
      setForm(emptyForm)
      await load()
      onSaved?.()
    } catch (cause) {
      setError(cause.message)
    } finally {
      setSaving(false)
    }
  }

  async function remove(id) {
    setSaving(true)
    setError('')
    try {
      const response = await fetch(`/api/worklogs/${encodeURIComponent(id)}`, { method: 'DELETE' })
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error || `Error HTTP ${response.status}`)
      if (editingId === id) cancelEdit()
      await load()
      onSaved?.()
    } catch (cause) {
      setError(cause.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl">
        <div className="mb-5 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-slate-900">{editingId ? 'Editar tiempo' : 'Imputar en Tempo'}</h2>
            <p className="mt-1 truncate text-xs text-slate-400">{row.key} · {row.summary}</p>
            <p className="mt-1 text-xs text-slate-400">Fecha {date}</p>
          </div>
          <button onClick={onClose} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100" aria-label="Cerrar"><X size={18} /></button>
        </div>

        <div className="mb-5 rounded-xl border border-slate-200">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
            <span>Ya registrado ese día</span>
            <span>{formatDuration(list.totalSeconds)}</span>
          </div>
          {list.loading && <p className="px-4 py-4 text-sm text-slate-400">Cargando…</p>}
          {!list.loading && list.worklogs.length === 0 && <p className="px-4 py-4 text-sm text-slate-400">Sin registros.</p>}
          {!list.loading && list.worklogs.map((entry) => (
            <div
              key={entry.id}
              className={`flex items-center gap-2 border-b border-slate-50 px-4 py-2.5 text-sm last:border-0 ${editingId === entry.id ? 'bg-blue-50/60' : ''}`}
            >
              <Clock3 size={15} className="shrink-0 text-slate-300" />
              <button
                onClick={() => startEdit(entry)}
                title="Editar este registro"
                className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1 py-1 text-left hover:bg-slate-50"
              >
                <span className="shrink-0 font-semibold text-slate-700">{formatDuration(entry.seconds)}</span>
                <span className="min-w-0 truncate text-xs text-slate-400">{entry.description || entry.startTime || '—'}</span>
                <Pencil size={13} className="shrink-0 text-slate-300" />
              </button>
              {entry.ours && (
                <button
                  onClick={() => remove(entry.id)}
                  disabled={saving}
                  title="Eliminar este worklog (creado desde Bita)"
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
                >
                  <Trash2 size={15} />
                </button>
              )}
            </div>
          ))}
        </div>

        <form onSubmit={(event) => submit(event)} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm font-medium text-slate-600">
              Horas
              <input
                type="number" min="0" max="23" value={form.hours}
                onChange={(event) => setForm({ ...form, hours: event.target.value })}
                className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5"
              />
            </label>
            <label className="text-sm font-medium text-slate-600">
              Minutos
              <input
                type="number" min="0" max="59" value={form.minutes}
                onChange={(event) => setForm({ ...form, minutes: event.target.value })}
                className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5"
              />
            </label>
          </div>
          <label className="block text-sm font-medium text-slate-600">
            Descripción (opcional)
            <input
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
              placeholder="¿Qué has hecho?"
              className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5"
            />
          </label>

          {confirm && (
            <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-800">
              <AlertTriangle size={17} className="mt-0.5 shrink-0" />
              <div>
                Esta incidencia ya tiene {formatDuration(confirm.existingSeconds)} ese día. ¿Añadir {formatDuration(seconds)} igualmente?
                <button
                  type="button"
                  onClick={(event) => submit(event, { confirm: true })}
                  disabled={saving}
                  className="mt-2 block rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                >
                  Añadir de todas formas
                </button>
              </div>
            </div>
          )}

          {error && (
            <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm leading-6 text-red-700">
              <AlertTriangle size={17} className="mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            {editingId ? (
              <button type="button" onClick={cancelEdit} className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-500 hover:bg-slate-100">
                Cancelar edición
              </button>
            ) : (
              <button type="button" onClick={onClose} className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-500 hover:bg-slate-100">
                Cerrar
              </button>
            )}
            <button
              disabled={saving || seconds <= 0}
              className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {saving && <RefreshCw size={15} className="animate-spin" />}
              {editingId ? 'Guardar cambios' : `Imputar ${seconds > 0 ? formatDuration(seconds) : ''}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
