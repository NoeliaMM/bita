import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** getDay() order: 0 = domingo. */
export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

export const DEFAULT_HOURS = { sun: 0, mon: 8, tue: 8, wed: 8, thu: 8, fri: 7, sat: 0 }

export function normalizeSettings(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const hours = {}
  for (const day of WEEKDAYS) {
    const value = Number(source.hours?.[day] ?? DEFAULT_HOURS[day])
    hours[day] = Number.isFinite(value) && value >= 0 && value <= 24
      ? Math.round(value * 100) / 100
      : DEFAULT_HOURS[day]
  }
  return { hours }
}

/**
 * Daily work target, kept out of .env because the user edits it from the UI.
 * Stored next to the worklog ledger in data/ (gitignored).
 */
export function createSettings(file = process.env.BITA_SETTINGS || resolve(ROOT, 'data', 'settings.json')) {
  function read() {
    try {
      return normalizeSettings(JSON.parse(readFileSync(file, 'utf8')))
    } catch {
      return normalizeSettings(null)
    }
  }

  function write(hours) {
    const next = normalizeSettings({ hours })
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`)
    return next
  }

  return { read, write }
}

export function weekdayOf(date) {
  return WEEKDAYS[new Date(`${date}T12:00:00`).getDay()]
}

export function targetSecondsFor(date, hours = DEFAULT_HOURS) {
  const weekday = weekdayOf(date)
  const value = Number(hours?.[weekday] ?? 0)
  return Number.isFinite(value) && value > 0 ? Math.round(value * 3600) : 0
}
