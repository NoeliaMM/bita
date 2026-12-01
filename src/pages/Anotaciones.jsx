import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Download, NotebookPen, Plus, Trash2 } from 'lucide-react'

async function request(url, options) {
  const response = await fetch(url, options)
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new Error(data?.error || `Error HTTP ${response.status}`)
  return data
}

const pad = (value) => String(value).padStart(2, '0')
const clockOf = (iso) => {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}
const dayOf = (iso) => {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}`
}

/**
 * Agrupa por incidencia para poder llevar varios QA a la vez. El grupo con la
 * anotacion mas reciente va arriba, y "sin incidencia" siempre al final.
 */
function groupNotes(notes) {
  const byKey = new Map()
  for (const note of notes) {
    const key = note.issueKey || ''
    if (!byKey.has(key)) byKey.set(key, [])
    byKey.get(key).push(note)
  }
  return [...byKey.entries()]
    .map(([key, items]) => ({
      key,
      items: [...items].reverse(),
      latest: Date.parse(items[items.length - 1].createdAt) || 0,
    }))
    .sort((a, b) => {
      if (Boolean(a.key) !== Boolean(b.key)) return a.key ? -1 : 1
      return b.latest - a.latest
    })
}

export default function Anotaciones() {
  const [notes, setNotes] = useState(null)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    request('/api/notes')
      .then((data) => {
        if (alive) setNotes(data.notes ?? [])
      })
      .catch((cause) => {
        if (!alive) return
        setNotes([])
        setError(cause.message)
      })
    return () => {
      alive = false
    }
  }, [])

  async function run(action) {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (cause) {
      setError(cause.message)
    } finally {
      setBusy(false)
    }
  }

  function add(event) {
    event.preventDefault()
    const value = text.trim()
    if (!value) return
    run(async () => {
      const data = await request('/api/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: value }),
      })
      setNotes((current) => [...(current ?? []), data.note])
      setText('')
    })
  }

  function remove(note) {
    run(async () => {
      await request(`/api/notes/${encodeURIComponent(note.id)}`, { method: 'DELETE' })
      setNotes((current) => (current ?? []).filter((item) => item.id !== note.id))
    })
  }

  const groups = useMemo(() => groupNotes(notes ?? []), [notes])
  const empty = notes !== null && notes.length === 0

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">Anotaciones</h1>
          <p className="mt-2 text-sm text-slate-500">
            Lo que ves mientras pruebas, agrupado por incidencia. Se apunta rápido y se descarga en Word.
          </p>
        </div>
        {empty ? (
          <span className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-400">
            <Download size={16} /> Descargar Word
          </span>
        ) : (
          <a
            href="/api/notes/export"
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            <Download size={16} /> Descargar Word
          </a>
        )}
      </div>

      {error && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-800">
          <AlertTriangle size={17} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={add} className="card flex flex-col gap-2 p-3 sm:flex-row">
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          maxLength={500}
          placeholder="FOR-1234: el botón no responde — o cualquier nota suelta"
          aria-label="Nueva anotación"
          className="min-w-0 flex-1 rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-blue-400"
        />
        <button
          disabled={busy || text.trim().length === 0}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700 disabled:opacity-50"
        >
          <Plus size={16} /> Añadir
        </button>
      </form>

      <p className="text-xs text-slate-400">
        Si empiezas por una clave (`FOR-1234:`) la nota va a ese grupo; el grupo con la anotación más reciente queda arriba.
      </p>

      {notes === null && (
        <section className="card overflow-hidden">
          <p className="px-5 py-10 text-center text-sm text-slate-400">Cargando…</p>
        </section>
      )}

      {empty && (
        <section className="card overflow-hidden">
          <p className="px-5 py-12 text-center text-sm text-slate-400">
            Nada anotado todavía. Apunta lo primero que veas.
          </p>
        </section>
      )}

      {groups.map((group) => (
        <section key={group.key || 'sin-incidencia'} className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/70 px-5 py-2.5">
            {group.key ? (
              <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-bold text-blue-700 ring-1 ring-blue-200">
                {group.key}
              </span>
            ) : (
              <span className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600">
                <NotebookPen size={15} className="text-slate-400" /> Sin incidencia
              </span>
            )}
            <span className="text-xs text-slate-400">
              {group.items.length} {group.items.length === 1 ? 'anotación' : 'anotaciones'}
            </span>
          </div>

          <ul className="divide-y divide-slate-100">
            {group.items.map((note) => (
              <li key={note.id} className="group flex items-start gap-3 px-5 py-3">
                <span className="mt-0.5 shrink-0 rounded-lg bg-slate-50 px-2 py-1 text-[11px] font-semibold tabular-nums text-slate-500">
                  {dayOf(note.createdAt)} {clockOf(note.createdAt)}
                </span>
                <span className="min-w-0 flex-1 text-sm leading-6 text-slate-700">{note.text}</span>
                <button
                  onClick={() => remove(note)}
                  disabled={busy}
                  aria-label={`Borrar anotación: ${note.text}`}
                  className="rounded-lg p-1.5 text-slate-300 opacity-0 transition hover:bg-red-50 hover:text-red-600 focus-visible:opacity-100 group-hover:opacity-100 disabled:opacity-40"
                >
                  <Trash2 size={15} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
