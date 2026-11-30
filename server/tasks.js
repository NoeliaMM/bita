import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** Un pendiente es una linea de texto. Si crece mas, compite con Jira y pierde. */
const MAX_TEXT = 200
const MAX_TASKS = 200

export function normalizeText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT)
}

function normalizeTask(raw) {
  const text = normalizeText(raw?.text)
  if (!text) return null
  const done = raw?.done === true
  return {
    id: String(raw?.id ?? '').trim() || randomUUID(),
    text,
    done,
    createdAt: typeof raw?.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
    doneAt: done && typeof raw?.doneAt === 'string' ? raw.doneAt : '',
  }
}

/**
 * Cabos sueltos que no son tickets: llamar a soporte, pedir un alta, avisar de
 * algo. Viven fuera de Jira a proposito y en data/ (ignorado por git).
 */
export function createTasks(file = process.env.BITA_TASKS || resolve(ROOT, 'data', 'tasks.json')) {
  function read() {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'))
      if (!Array.isArray(parsed)) return []
      return parsed.map(normalizeTask).filter(Boolean)
    } catch {
      return []
    }
  }

  function write(tasks) {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, `${JSON.stringify(tasks, null, 2)}\n`)
    return tasks
  }

  return {
    list() {
      return read()
    },
    add(value) {
      const tasks = read()
      const task = normalizeTask({ text: value })
      if (!task) throw new Error('El pendiente no puede estar vacio')
      if (tasks.length >= MAX_TASKS) throw new Error(`Maximo ${MAX_TASKS} pendientes: borra alguno`)
      tasks.unshift(task)
      write(tasks)
      return task
    },
    update(id, patch) {
      const tasks = read()
      let updated = null
      const next = tasks.map((task) => {
        if (task.id !== id) return task
        const result = { ...task }
        if ('text' in patch) {
          const text = normalizeText(patch.text)
          if (!text) throw new Error('El pendiente no puede estar vacio')
          result.text = text
        }
        if ('done' in patch) {
          const done = patch.done === true
          if (done && !task.done) result.doneAt = new Date().toISOString()
          if (!done) result.doneAt = ''
          result.done = done
        }
        updated = result
        return result
      })
      if (updated) write(next)
      return updated
    },
    remove(id) {
      const tasks = read()
      const next = tasks.filter((task) => task.id !== id)
      if (next.length === tasks.length) return false
      write(next)
      return true
    },
  }
}
