import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * Local record of the worklogs Bita itself created in Tempo. It exists for
 * one reason: undo. Anything not in this file must never be deleted by us.
 */
export function createLedger(file = process.env.BITA_LEDGER || resolve(ROOT, 'data', 'worklogs-log.json')) {
  function read() {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'))
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  }

  function write(entries) {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, `${JSON.stringify(entries, null, 2)}\n`)
  }

  return {
    list() {
      return read()
    },
    has(id) {
      return read().some((entry) => String(entry.id) === String(id))
    },
    add(entry) {
      const entries = read()
      entries.push(entry)
      write(entries)
      return entry
    },
    remove(id) {
      const entries = read()
      const next = entries.filter((entry) => String(entry.id) !== String(id))
      const removed = next.length !== entries.length
      if (removed) write(next)
      return removed
    },
    update(id, patch) {
      const entries = read()
      let changed = false
      const next = entries.map((entry) => {
        if (String(entry.id) !== String(id)) return entry
        changed = true
        return { ...entry, ...patch }
      })
      if (changed) write(next)
      return changed
    },
  }
}
