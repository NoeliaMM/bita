import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createJiraClient } from './jira.js'
import { createTempoClient } from './tempo.js'
import { createLedger } from './ledger.js'
import { createSettings, WEEKDAYS } from './settings.js'
import { createTasks } from './tasks.js'
import { createNotes } from './notes.js'
import { createTaskNotes } from './taskNotes.js'
import { buildDocx } from './docx.js'
import { buildDailyReport, canImputeOn, containerTypesFromEnv } from './report.js'
import { buildMentions } from './mentions.js'
import { buildAssignments } from './assignments.js'
import { localDateString } from '../src/lib/dates.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const TIME_PATTERN = /^([01]?\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/
const MAX_BODY_BYTES = 64 * 1024
const MAX_WORKLOG_SECONDS = 24 * 60 * 60

export function loadEnv(root = ROOT) {
  const file = resolve(root, '.env')
  if (!existsSync(file)) return
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const separator = trimmed.indexOf('=')
    if (separator < 1) continue
    const key = trimmed.slice(0, separator).trim()
    let value = trimmed.slice(separator + 1).trim()
    if (value.length > 1 && /^(['"]).*\1$/.test(value)) value = value.slice(1, -1)
    if (!(key in process.env)) process.env[key] = value
  }
}

function readClients() {
  const jira = createJiraClient({
    baseUrl: process.env.JIRA_BASE_URL,
    email: process.env.JIRA_EMAIL,
    token: process.env.JIRA_API_TOKEN,
  })
  const tempo = process.env.TEMPO_API_TOKEN
    ? createTempoClient({
        token: process.env.TEMPO_API_TOKEN,
        baseUrl: process.env.TEMPO_BASE_URL || undefined,
      })
    : null
  return { jira, tempo }
}

async function loadReport(date) {
  const { jira, tempo } = readClients()
  const settings = createSettings().read()
  return buildDailyReport({ jira, tempo, date, hours: settings.hours, startTime: settings.startTime })
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(payload))
}

async function readJson(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new Error('El cuerpo de la peticion es demasiado grande')
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return {}
  try {
    return JSON.parse(raw)
  } catch {
    throw new Error('El cuerpo no es JSON valido')
  }
}

const sumSeconds = (worklogs) => worklogs.reduce((total, entry) => total + Number(entry.timeSpentSeconds || 0), 0)

/**
 * Local API for the report page and for logging time into Tempo.
 * Credentials live only in this process; the browser gets finished payloads.
 */
export function createApiHandler({ loadReportImpl = loadReport, services = null } = {}) {
  loadEnv()

  // The report now costs two extra requests per touched issue (changelog and
  // comments), so a short cache keeps navigation fast. `refresh=1` bypasses it
  // and every write invalidates it.
  const reportCache = new Map()
  const REPORT_CACHE_MS = 60_000
  const MENTIONS_CACHE_MS = 60_000

  const resolveServices = () => {
    if (services) return services
    const { jira, tempo } = readClients()
    return { jira, tempo, ledger: createLedger(), settings: createSettings(), tasks: createTasks(), notes: createNotes(), taskNotes: createTaskNotes() }
  }

  return async function handler(req, res) {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const { pathname } = url
    const method = req.method ?? 'GET'

    try {
      if (pathname === '/api/health') {
        sendJson(res, 200, { ok: true })
        return
      }

      if (pathname === '/api/report') {
        if (method !== 'GET') {
          sendJson(res, 405, { error: 'Metodo no permitido' })
          return
        }
        const date = url.searchParams.get('date') || localDateString()
        if (!DATE_PATTERN.test(date)) {
          sendJson(res, 400, { error: 'date debe tener formato YYYY-MM-DD' })
          return
        }
        const refresh = url.searchParams.get('refresh') === '1'
        const cached = reportCache.get(date)
        if (!refresh && cached && Date.now() - cached.at < REPORT_CACHE_MS) {
          sendJson(res, 200, cached.value)
          return
        }
        const value = await loadReportImpl(date)
        reportCache.set(date, { at: Date.now(), value })
        sendJson(res, 200, value)
        return
      }

      if (pathname === '/api/mentions' && method === 'GET') {
        const days = Number(url.searchParams.get('days') ?? 14)
        if (!Number.isInteger(days) || days < 1 || days > 90) {
          sendJson(res, 400, { error: 'days debe ser un entero entre 1 y 90' })
          return
        }
        const refresh = url.searchParams.get('refresh') === '1'
        const cacheKey = `mentions:${days}`
        const cachedMentions = reportCache.get(cacheKey)
        if (!refresh && cachedMentions && Date.now() - cachedMentions.at < MENTIONS_CACHE_MS) {
          sendJson(res, 200, cachedMentions.value)
          return
        }
        const { jira } = resolveServices()
        const me = await jira.getMyself()
        const found = await buildMentions({ jira, accountId: me.accountId, days })
        const payload = {
          ...found,
          user: me.displayName ?? '',
          siteUrl: jira.getSiteUrl?.() ?? '',
          generatedAt: new Date().toISOString(),
        }
        reportCache.set(cacheKey, { at: Date.now(), value: payload })
        sendJson(res, 200, payload)
        return
      }

      if (pathname === '/api/assignments' && method === 'GET') {
        const days = Number(url.searchParams.get('days') ?? 2)
        if (!Number.isInteger(days) || days < 1 || days > 30) {
          sendJson(res, 400, { error: 'days debe ser un entero entre 1 y 30' })
          return
        }
        const cacheKey = `assignments:${days}`
        const cachedAssignments = reportCache.get(cacheKey)
        if (cachedAssignments && Date.now() - cachedAssignments.at < MENTIONS_CACHE_MS) {
          sendJson(res, 200, cachedAssignments.value)
          return
        }
        const { jira } = resolveServices()
        const me = await jira.getMyself()
        const found = await buildAssignments({ jira, accountId: me.accountId, days })
        const payload = {
          ...found,
          user: me.displayName ?? '',
          siteUrl: jira.getSiteUrl?.() ?? '',
          generatedAt: new Date().toISOString(),
        }
        reportCache.set(cacheKey, { at: Date.now(), value: payload })
        sendJson(res, 200, payload)
        return
      }

      if (pathname === '/api/settings' && method === 'GET') {
        const { settings } = resolveServices()
        sendJson(res, 200, settings.read())
        return
      }

      if (pathname === '/api/settings' && method === 'PUT') {
        const payload = await readJson(req)
        const hours = payload?.hours
        if (!hours || typeof hours !== 'object' || Array.isArray(hours)) {
          sendJson(res, 400, { error: 'El cuerpo debe ser { hours: { mon: 8, ... } }' })
          return
        }
        for (const [day, value] of Object.entries(hours)) {
          if (!WEEKDAYS.includes(day)) {
            sendJson(res, 400, { error: `Dia no valido: ${day}` })
            return
          }
          const numeric = Number(value)
          if (!Number.isFinite(numeric) || numeric < 0 || numeric > 24) {
            sendJson(res, 400, { error: `Horas fuera de rango para ${day}: 0-24` })
            return
          }
        }
        const startTime = payload?.startTime
        if (startTime !== undefined && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(String(startTime))) {
          sendJson(res, 400, { error: 'startTime debe ser HH:MM' })
          return
        }
        const { settings } = resolveServices()
        const current = settings.read()
        sendJson(res, 200, settings.write({
          hours: { ...current.hours, ...hours },
          startTime: startTime ?? current.startTime,
        }))
        return
      }

      if (pathname === '/api/task-notes' && method === 'GET') {
        const { taskNotes } = resolveServices()
        sendJson(res, 200, { notes: taskNotes.list() })
        return
      }

      if (pathname.startsWith('/api/task-notes/') && (method === 'PUT' || method === 'PATCH')) {
        const key = decodeURIComponent(pathname.slice('/api/task-notes/'.length))
        if (!key) {
          sendJson(res, 400, { error: 'Falta la clave de la incidencia' })
          return
        }
        const payload = await readJson(req)
        const { taskNotes } = resolveServices()
        try {
          sendJson(res, 200, { note: taskNotes.set(key, payload?.text) })
        } catch (error) {
          sendJson(res, 400, { error: error.message })
        }
        return
      }

      if (pathname === '/api/notes' && method === 'GET') {
        const { notes } = resolveServices()
        sendJson(res, 200, { notes: notes.list() })
        return
      }

      if (pathname === '/api/notes' && method === 'POST') {
        const payload = await readJson(req)
        const { notes } = resolveServices()
        try {
          sendJson(res, 201, { note: notes.add(payload?.text, payload?.issueKey) })
        } catch (error) {
          sendJson(res, 400, { error: error.message })
        }
        return
      }

      if (pathname === '/api/notes/export' && method === 'GET') {
        const { notes } = resolveServices()
        const list = notes.list()
        const lineOf = (note) => ({ text: note.text })

        const groups = new Map()
        for (const note of list) {
          const key = note.issueKey || ''
          if (!groups.has(key)) groups.set(key, [])
          groups.get(key).push(note)
        }
        const sections = [...groups.entries()]
          .map(([key, items]) => ({ key, items, latest: Date.parse(items[items.length - 1].createdAt) || 0 }))
          .sort((left, right) => {
            if (Boolean(left.key) !== Boolean(right.key)) return left.key ? -1 : 1
            return right.latest - left.latest
          })
          .map(({ key, items }) => ({
            heading: key || 'Sin incidencia',
            lines: items.map(lineOf),
          }))

        const buffer = buildDocx({
          title: 'Anotaciones',
          subtitle: `${list.length} ${list.length === 1 ? 'anotación' : 'anotaciones'}`,
          sections,
        })
        res.writeHead(200, {
          'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'content-disposition': `attachment; filename="anotaciones-${localDateString()}.docx"`,
          'content-length': String(buffer.length),
          'cache-control': 'no-store',
        })
        res.end(buffer)
        return
      }

      if (pathname.startsWith('/api/notes/')) {
        const id = decodeURIComponent(pathname.slice('/api/notes/'.length))
        if (!id) {
          sendJson(res, 400, { error: 'Falta el identificador de la anotacion' })
          return
        }
        const { notes } = resolveServices()

        if (method === 'PATCH' || method === 'PUT') {
          const payload = await readJson(req)
          try {
            const note = notes.update(id, { text: payload?.text })
            if (!note) {
              sendJson(res, 404, { error: 'Esa anotacion no existe' })
              return
            }
            sendJson(res, 200, { note })
          } catch (error) {
            sendJson(res, 400, { error: error.message })
          }
          return
        }

        if (method === 'DELETE') {
          if (!notes.remove(id)) {
            sendJson(res, 404, { error: 'Esa anotacion no existe' })
            return
          }
          sendJson(res, 200, { ok: true, id })
          return
        }

        sendJson(res, 405, { error: 'Metodo no permitido' })
        return
      }

      if (pathname === '/api/tasks' && method === 'GET') {
        const { tasks } = resolveServices()
        sendJson(res, 200, { tasks: tasks.list() })
        return
      }

      if (pathname === '/api/tasks' && method === 'POST') {
        const payload = await readJson(req)
        const { tasks } = resolveServices()
        try {
          sendJson(res, 201, { task: tasks.add(payload?.text) })
        } catch (error) {
          sendJson(res, 400, { error: error.message })
        }
        return
      }

      if (pathname.startsWith('/api/tasks/')) {
        const id = decodeURIComponent(pathname.slice('/api/tasks/'.length))
        if (!id) {
          sendJson(res, 400, { error: 'Falta el identificador del pendiente' })
          return
        }
        const { tasks } = resolveServices()

        if (method === 'PATCH' || method === 'PUT') {
          const payload = await readJson(req)
          const patch = {}
          if (payload && Object.hasOwn(payload, 'done')) patch.done = payload.done === true
          if (payload && Object.hasOwn(payload, 'text')) patch.text = payload.text
          try {
            const task = tasks.update(id, patch)
            if (!task) {
              sendJson(res, 404, { error: 'Ese pendiente no existe' })
              return
            }
            sendJson(res, 200, { task })
          } catch (error) {
            sendJson(res, 400, { error: error.message })
          }
          return
        }

        if (method === 'DELETE') {
          if (!tasks.remove(id)) {
            sendJson(res, 404, { error: 'Ese pendiente no existe' })
            return
          }
          sendJson(res, 200, { ok: true, id })
          return
        }

        sendJson(res, 405, { error: 'Metodo no permitido' })
        return
      }

      if (pathname === '/api/worklogs' && method === 'GET') {
        const issueId = Number(url.searchParams.get('issueId'))
        const date = url.searchParams.get('date') || localDateString()
        if (!Number.isInteger(issueId) || issueId <= 0) {
          sendJson(res, 400, { error: 'issueId debe ser un entero positivo' })
          return
        }
        if (!DATE_PATTERN.test(date)) {
          sendJson(res, 400, { error: 'date debe tener formato YYYY-MM-DD' })
          return
        }
        const { jira, tempo, ledger } = resolveServices()
        if (!tempo) {
          sendJson(res, 503, { error: 'Falta TEMPO_API_TOKEN en .env' })
          return
        }
        const me = await jira.getMyself()
        const worklogs = await tempo.getWorklogs({ from: date, to: date, accountId: me.accountId, issueId })
        sendJson(res, 200, {
          date,
          issueId,
          totalSeconds: sumSeconds(worklogs),
          worklogs: worklogs.map((entry) => ({
            id: entry.tempoWorklogId,
            seconds: entry.timeSpentSeconds,
            description: entry.description ?? '',
            startTime: entry.startTime ?? '',
            ours: ledger.has(entry.tempoWorklogId),
          })),
        })
        return
      }

      if (pathname === '/api/worklogs' && method === 'POST') {
        const payload = await readJson(req)
        const issueId = Number(payload.issueId)
        const seconds = Number(payload.seconds)
        const date = String(payload.date ?? '')
        const description = typeof payload.description === 'string' ? payload.description.slice(0, 500) : ''
        const startTime = payload.startTime ? String(payload.startTime) : undefined

        if (!Number.isInteger(issueId) || issueId <= 0) {
          sendJson(res, 400, { error: 'issueId debe ser un entero positivo' })
          return
        }
        if (!Number.isInteger(seconds) || seconds <= 0 || seconds > MAX_WORKLOG_SECONDS) {
          sendJson(res, 400, { error: 'seconds debe ser un entero entre 1 y 86400' })
          return
        }
        if (!DATE_PATTERN.test(date)) {
          sendJson(res, 400, { error: 'date debe tener formato YYYY-MM-DD' })
          return
        }
        if (startTime && !TIME_PATTERN.test(startTime)) {
          sendJson(res, 400, { error: 'startTime debe ser HH:mm o HH:mm:ss' })
          return
        }

        const { jira, tempo, ledger } = resolveServices()
        if (!tempo) {
          sendJson(res, 503, { error: 'Falta TEMPO_API_TOKEN en .env' })
          return
        }

        // Un padre solo agrupa trabajo. Si la lectura del tipo falla, se deja
        // pasar: es mejor no bloquear una imputacion legitima por un 404.
        const issue = await jira.getIssue(issueId, ['issuetype', 'subtasks']).catch(() => null)
        const issueType = issue?.fields?.issuetype?.name ?? ''
        const hasSubtasks = Array.isArray(issue?.fields?.subtasks) && issue.fields.subtasks.length > 0
        if (issue && !canImputeOn(issueType, { hasSubtasks, containers: containerTypesFromEnv() })) {
          sendJson(res, 409, {
            error: `"${issueType}" es una tarea padre: solo agrupa trabajo. Imputa en sus hijas.`,
          })
          return
        }

        const me = await jira.getMyself()
        const existing = await tempo.getWorklogs({ from: date, to: date, accountId: me.accountId, issueId })
        if (existing.length > 0 && payload.confirm !== true) {
          sendJson(res, 409, {
            error: 'Esa incidencia ya tiene tiempo registrado ese dia',
            existingSeconds: sumSeconds(existing),
            requiresConfirm: true,
          })
          return
        }

        const created = await tempo.createWorklog({
          issueId,
          authorAccountId: me.accountId,
          startDate: date,
          timeSpentSeconds: seconds,
          description,
          startTime,
        })
        const id = created?.tempoWorklogId ?? created?.id ?? null
        if (id === null) {
          sendJson(res, 502, { error: 'Tempo no devolvio el identificador del worklog creado' })
          return
        }
        ledger.add({ id, issueId, date, seconds, description, createdAt: new Date().toISOString() })
        reportCache.clear()
        sendJson(res, 201, { worklog: { id, issueId, date, seconds, description } })
        return
      }

      if (pathname.startsWith('/api/worklogs/') && method === 'PUT') {
        const id = decodeURIComponent(pathname.slice('/api/worklogs/'.length))
        if (!id) {
          sendJson(res, 400, { error: 'Falta el identificador del worklog' })
          return
        }
        const payload = await readJson(req)
        const seconds = Number(payload.seconds)
        if (!Number.isInteger(seconds) || seconds <= 0 || seconds > MAX_WORKLOG_SECONDS) {
          sendJson(res, 400, { error: 'seconds debe ser un entero entre 1 y 86400' })
          return
        }

        const { jira, tempo, ledger } = resolveServices()
        if (!tempo) {
          sendJson(res, 503, { error: 'Falta TEMPO_API_TOKEN en .env' })
          return
        }

        const me = await jira.getMyself()
        // Se lee el worklog actual para no perder hora de inicio, atributos ni
        // facturación al reescribirlo.
        const current = await tempo.getWorklog(id)
        const description = typeof payload.description === 'string'
          ? payload.description.slice(0, 500)
          : (current?.description ?? '')

        const body = {
          authorAccountId: me.accountId,
          startDate: current?.startDate,
          timeSpentSeconds: seconds,
          description,
        }
        if (current?.startTime) body.startTime = current.startTime
        if (current?.billableSeconds !== undefined && current?.billableSeconds !== null) {
          body.billableSeconds = current.billableSeconds
        }
        // Tempo devuelve `attributes` como { self, values } y en el PUT espera
        // el array. Se aceptan las dos formas para no perder los valores.
        const attributeValues = Array.isArray(current?.attributes)
          ? current.attributes
          : Array.isArray(current?.attributes?.values) ? current.attributes.values : []
        if (attributeValues.length > 0) {
          body.attributes = attributeValues
        }

        try {
          await tempo.updateWorklog(id, body)
        } catch (error) {
          // El token puede leer las horas facturables pero no fijarlas, y
          // Tempo rechaza el PUT entero por ese campo. Se reintenta sin el:
          // editar horas o descripcion no debe depender de ese permiso.
          const canRetry = body.billableSeconds !== undefined
            && /facturabl|billable/i.test(String(error?.message ?? ''))
          if (!canRetry) throw error
          delete body.billableSeconds
          await tempo.updateWorklog(id, body)
        }
        ledger.update(id, { seconds, description })
        reportCache.clear()
        sendJson(res, 200, { worklog: { id, seconds, description } })
        return
      }

      if (pathname.startsWith('/api/worklogs/') && method === 'DELETE') {
        const id = decodeURIComponent(pathname.slice('/api/worklogs/'.length))
        if (!id) {
          sendJson(res, 400, { error: 'Falta el identificador del worklog' })
          return
        }
        const { tempo, ledger } = resolveServices()
        if (!tempo) {
          sendJson(res, 503, { error: 'Falta TEMPO_API_TOKEN en .env' })
          return
        }
        if (!ledger.has(id)) {
          sendJson(res, 403, { error: 'Solo se pueden borrar worklogs creados desde Bita' })
          return
        }
        await tempo.deleteWorklog(id)
        ledger.remove(id)
        reportCache.clear()
        sendJson(res, 200, { ok: true, id })
        return
      }

      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: 'Ruta no encontrada' })
        return
      }

      sendJson(res, 404, { error: 'Ruta no encontrada' })
    } catch (error) {
      sendJson(res, 502, { error: error?.message || String(error) })
    }
  }
}
