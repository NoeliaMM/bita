import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

export const MAX_TASK_NOTE_TEXT = 400

export function normalizeTaskNoteText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TASK_NOTE_TEXT)
}

/**
 * Una nota libre por incidencia: "aqui creo que van 1h15m". Vive en data/,
 * ignorada por git, y no toca Jira ni Tempo.
 */
export function createTaskNotes(file = process.env.BITA_TASK_NOTES || resolve(ROOT, 'data', 'task-notes.json')) {
  function read() {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'))
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
      const notes = {}
      for (const [key, entry] of Object.entries(parsed)) {
        const text = normalizeTaskNoteText(entry?.text)
        if (!text) continue
        notes[key] = {
          text,
          updatedAt: typeof entry?.updatedAt === 'string' ? entry.updatedAt : '',
        }
      }
      return notes
    } catch {
      return {}
    }
  }

  function write(notes) {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, `${JSON.stringify(notes, null, 2)}\n`)
    return notes
  }

  return {
    list() {
      return read()
    },
    /** Texto vacio borra la nota. */
    set(key, value) {
      const id = String(key ?? '').trim().toUpperCase()
      if (!id) throw new Error('Falta la clave de la incidencia')
      const notes = read()
      const text = normalizeTaskNoteText(value)
      if (!text) {
        delete notes[id]
        write(notes)
        return null
      }
      const note = { text, updatedAt: new Date().toISOString() }
      notes[id] = note
      write(notes)
      return { key: id, ...note }
    },
  }
}
