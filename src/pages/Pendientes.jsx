import { useEffect, useState } from 'react'
import { AlertTriangle, Check, ListChecks, Plus, RotateCcw, Trash2 } from 'lucide-react'

async function request(url, options) {
  const response = await fetch(url, options)
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new Error(data?.error || `Error HTTP ${response.status}`)
  return data
}

const jsonHeaders = { 'Content-Type': 'application/json' }

export default function Pendientes() {
  const [tasks, setTasks] = useState(null)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    request('/api/tasks')
      .then((data) => {
        if (alive) setTasks(data.tasks ?? [])
      })
      .catch((cause) => {
        if (!alive) return
        setTasks([])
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
      const data = await request('/api/tasks', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ text: value }),
      })
      setTasks((current) => [data.task, ...(current ?? [])])
      setText('')
    })
  }

  function toggle(task) {
    run(async () => {
      const data = await request(`/api/tasks/${encodeURIComponent(task.id)}`, {
        method: 'PATCH',
        headers: jsonHeaders,
        body: JSON.stringify({ done: !task.done }),
      })
      setTasks((current) => (current ?? []).map((item) => (item.id === task.id ? data.task : item)))
    })
  }

  function remove(task) {
    run(async () => {
      await request(`/api/tasks/${encodeURIComponent(task.id)}`, { method: 'DELETE' })
      setTasks((current) => (current ?? []).filter((item) => item.id !== task.id))
    })
  }

  const pending = (tasks ?? []).filter((task) => !task.done)
  const done = (tasks ?? []).filter((task) => task.done)

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">Pendientes</h1>
        <p className="mt-2 text-sm text-slate-500">
          Los cabos sueltos que no son tickets: llamar, pedir, avisar. Si no está aquí, se pierde.
        </p>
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
          maxLength={200}
          placeholder="Añadir un pendiente…"
          aria-label="Nuevo pendiente"
          className="min-w-0 flex-1 rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-blue-400"
        />
        <button
          disabled={busy || text.trim().length === 0}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700 disabled:opacity-50"
        >
          <Plus size={16} /> Añadir
        </button>
      </form>

      <section className="card overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
          <span className="inline-flex items-center gap-2 text-sm font-semibold text-slate-700">
            <ListChecks size={16} className="text-blue-600" /> Por hacer
          </span>
          <span className="text-xs text-slate-400">{pending.length}</span>
        </div>

        {tasks === null && <p className="px-5 py-10 text-center text-sm text-slate-400">Cargando…</p>}
        {tasks !== null && pending.length === 0 && (
          <p className="px-5 py-10 text-center text-sm text-slate-400">Nada pendiente. Disfruta.</p>
        )}

        <ul className="divide-y divide-slate-100">
          {pending.map((task) => (
            <li key={task.id} className="group flex items-start gap-3 px-5 py-3">
              <button
                onClick={() => toggle(task)}
                disabled={busy}
                aria-label={`Marcar como hecho: ${task.text}`}
                className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-slate-300 text-transparent transition hover:border-emerald-500 hover:bg-emerald-50 hover:text-emerald-600 disabled:opacity-50"
              >
                <Check size={12} />
              </button>
              <span className="min-w-0 flex-1 text-sm leading-6 text-slate-700">{task.text}</span>
              <button
                onClick={() => remove(task)}
                disabled={busy}
                aria-label={`Borrar: ${task.text}`}
                className="rounded-lg p-1.5 text-slate-300 opacity-0 transition hover:bg-red-50 hover:text-red-600 focus-visible:opacity-100 group-hover:opacity-100 disabled:opacity-40"
              >
                <Trash2 size={15} />
              </button>
            </li>
          ))}
        </ul>
      </section>

      {done.length > 0 && (
        <section className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
            <span className="text-sm font-semibold text-slate-500">Hechos</span>
            <span className="text-xs text-slate-400">{done.length}</span>
          </div>
          <ul className="divide-y divide-slate-100">
            {done.map((task) => (
              <li key={task.id} className="group flex items-start gap-3 px-5 py-3">
                <span aria-hidden="true" className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-emerald-500 bg-emerald-500 text-white">
                  <Check size={12} />
                </span>
                <span className="min-w-0 flex-1 text-sm leading-6 text-slate-400 line-through">{task.text}</span>
                <button
                  onClick={() => toggle(task)}
                  disabled={busy}
                  aria-label={`Volver a dejar pendiente: ${task.text}`}
                  title="Volver a dejar pendiente"
                  className="rounded-lg p-1.5 text-slate-300 opacity-0 transition hover:bg-slate-100 hover:text-slate-600 focus-visible:opacity-100 group-hover:opacity-100 disabled:opacity-40"
                >
                  <RotateCcw size={15} />
                </button>
                <button
                  onClick={() => remove(task)}
                  disabled={busy}
                  aria-label={`Borrar: ${task.text}`}
                  className="rounded-lg p-1.5 text-slate-300 opacity-0 transition hover:bg-red-50 hover:text-red-600 focus-visible:opacity-100 group-hover:opacity-100 disabled:opacity-40"
                >
                  <Trash2 size={15} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
