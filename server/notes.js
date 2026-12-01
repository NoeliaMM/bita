import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

export const MAX_NOTE_TEXT = 500
const KEY_PATTERN = /^[A-Z][A-Z0-9]*-\d+$/
const MAX_NOTES = 2000

export function normalizeNoteText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_NOTE_TEXT)
}

/**
 * "FOR-1234: el boton no responde" -> clave + texto, para poder apuntar rapido
 * sin rellenar dos campos. Si no empieza por una clave, la clave queda vacia.
 */
export function parseNote(value) {
  const text = normalizeNoteText(value)
  if (!text) return null
  const match = text.match(/^([A-Za-z][A-Za-z0-9]*-\d+)\s*[:\-–]?\s+(\S.*)$/)
  if (match) {
    const rest = normalizeNoteText(match[2])
    if (rest) return { issueKey: match[1].toUpperCase(), text: rest }
  }
  return { issueKey: '', text }
}

/** normaliza una clave suelta: FOR-1234 -> FOR-1234, basura -> ''. */
export function normalizeKey(value) {
  const key = String(value ?? '').trim().toUpperCase()
  return KEY_PATTERN.test(key) ? key : ''
}

function normalizeNote(raw) {
  const parsed = parseNote(raw?.text)
  if (!parsed) return null
  return {
    id: String(raw?.id ?? '').trim() || randomUUID(),
    text: parsed.text,
    issueKey: String(raw?.issueKey ?? '').trim().toUpperCase() || parsed.issueKey,
    createdAt: typeof raw?.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
  }
}

/**
 * Anotaciones sueltas: lo que ves mientras pruebas algo. No se marcan ni se
 * cierran, se acumulan y se exportan. Viven en data/, ignorado por git.
 */
export function createNotes(file = process.env.BITA_NOTES || resolve(ROOT, 'data', 'notes.json')) {
  function read() {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'))
      if (!Array.isArray(parsed)) return []
      return parsed.map(normalizeNote).filter(Boolean)
    } catch {
      return []
    }
  }

  function write(notes) {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, `${JSON.stringify(notes, null, 2)}\n`)
    return notes
  }

  return {
    /** En orden de escritura: el mas antiguo primero. La UI lo invierte. */
    list() {
      return read()
    },
    add(value, defaultKey = '') {
      const notes = read()
      const parsed = parseNote(value)
      if (!parsed) throw new Error('La anotacion no puede estar vacia')
      if (notes.length >= MAX_NOTES) throw new Error(`Maximo ${MAX_NOTES} anotaciones: borra alguna`)
      const note = {
        id: randomUUID(),
        text: parsed.text,
        issueKey: parsed.issueKey || normalizeKey(defaultKey),
        createdAt: new Date().toISOString(),
      }
      notes.push(note)
      write(notes)
      return note
    },
    update(id, patch) {
      const notes = read()
      let updated = null
      const next = notes.map((note) => {
        if (note.id !== id) return note
        if (Object.hasOwn(patch ?? {}, 'text')) {
          const parsed = parseNote(patch.text)
          if (!parsed) throw new Error('La anotacion no puede estar vacia')
          updated = { ...note, text: parsed.text, issueKey: parsed.issueKey }
          return updated
        }
        updated = note
        return note
      })
      if (updated) write(next)
      return updated
    },
    remove(id) {
      const notes = read()
      const next = notes.filter((note) => note.id !== id)
      if (next.length === notes.length) return false
      write(next)
      return true
    },
  }
}
