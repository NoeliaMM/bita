import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** getDay() order: 0 = domingo. */
export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

export const DEFAULT_HOURS = { sun: 0, mon: 8, tue: 8, wed: 8, thu: 8, fri: 7, sat: 0 }

/** Hora a la que empieza la jornada. Ancla el tiempo sugerido de las tareas cerradas. */
export const DEFAULT_START_TIME = '08:00'
const START_TIME_PATTERN = /^([01]?\d|2[0-3]):[0-5]\d$/

export function normalizeSettings(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const hours = {}
  for (const day of WEEKDAYS) {
    const value = Number(source.hours?.[day] ?? DEFAULT_HOURS[day])
    hours[day] = Number.isFinite(value) && value >= 0 && value <= 24
      ? Math.round(value * 100) / 100
      : DEFAULT_HOURS[day]
  }
  const startTime = START_TIME_PATTERN.test(String(source.startTime ?? '').trim())
    ? String(source.startTime).trim().padStart(5, '0')
    : DEFAULT_START_TIME
  return { hours, startTime }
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

  function write(input) {
    const next = normalizeSettings(input)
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
