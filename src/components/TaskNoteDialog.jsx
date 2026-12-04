import { useState } from 'react'
import { AlertTriangle, RefreshCw, StickyNote, Trash2, X } from 'lucide-react'

const MAX = 400

export default function TaskNoteDialog({ row, note, onClose, onSaved }) {
  const [text, setText] = useState(note?.text ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function save(event) {
    event?.preventDefault()
    setSaving(true)
    setError('')
    try {
      const response = await fetch(`/api/task-notes/${encodeURIComponent(row.key)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error || `Error HTTP ${response.status}`)
      onSaved?.(row.key, data?.note ?? null)
      onClose()
    } catch (cause) {
      setError(cause.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
        <div className="mb-4 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="inline-flex items-center gap-2 text-lg font-bold text-slate-900">
              <StickyNote size={17} className="text-amber-500" /> Nota
            </h2>
            <p className="mt-1 truncate text-xs text-slate-400" title={row.summary}>
              {row.key} · {row.summary}
            </p>
          </div>
          <button onClick={onClose} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100" aria-label="Cerrar">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={save} className="space-y-4">
          <label className="block text-sm font-medium text-slate-600">
            ¿Qué quieres recordar de esta tarea?
            <textarea
              value={text}
              onChange={(event) => setText(event.target.value)}
              maxLength={MAX}
              rows={4}
              autoFocus
              className="mt-1.5 w-full resize-none rounded-xl border border-slate-200 px-3 py-2.5 text-sm leading-6 outline-none focus:border-blue-400"
            />
          </label>
          <p className="text-right text-[11px] text-slate-400">{text.length}/{MAX}</p>

          {error && (
            <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm leading-6 text-red-700">
              <AlertTriangle size={17} className="mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-1">
            {note ? (
              <button
                type="button"
                onClick={() => { setText(''); save() }}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold text-red-600 transition hover:bg-red-50 disabled:opacity-50"
              >
                <Trash2 size={14} /> Borrar
              </button>
            ) : <span />}
            <div className="flex gap-2">
              <button type="button" onClick={onClose} className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-500 hover:bg-slate-100">
                Cancelar
              </button>
              <button
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {saving && <RefreshCw size={15} className="animate-spin" />}
                Guardar
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}
