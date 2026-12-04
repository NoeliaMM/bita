import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createJiraClient } from '../server/jira.js'
import { createTempoClient } from '../server/tempo.js'
import { createLedger } from '../server/ledger.js'
import { createApiHandler } from '../server/api.js'
import { createSettings, DEFAULT_HOURS, targetSecondsFor } from '../server/settings.js'
import { createTasks } from '../server/tasks.js'
import { createNotes, normalizeKey, parseNote } from '../server/notes.js'
import { createTaskNotes } from '../server/taskNotes.js'
import { buildAssignments } from '../server/assignments.js'
import { elapsedSinceWorkdayStart, groupBySprint, isInProgress, statusTone } from '../src/lib/activityView.js'
import { pickFresh } from '../src/lib/useMentions.js'
import { shiftDate as shiftLocalDate } from '../src/lib/dates.js'
import { buildDailyReport, canImputeOn, formatDuration, sumSeconds } from '../server/report.js'
import { suggestFromActivity, suggestFromTimeline, isActiveStatus, SUGGESTION_MAX_GAP_MINUTES } from '../server/suggestions.js'

const results = []

async function check(name, run) {
  try {
    await run()
    results.push({ ok: true, name })
  } catch (error) {
    results.push({ ok: false, name, message: error.message })
  }
}

function startStub(routes) {
  const requests = []
  const server = http.createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const raw = Buffer.concat(chunks).toString('utf8')
    let body = null
    if (raw) {
      try {
        body = JSON.parse(raw)
      } catch {
        body = null
      }
    }
    const url = new URL(req.url, 'http://127.0.0.1')
    requests.push({ method: req.method, path: url.pathname, query: url.searchParams, headers: req.headers, body })
    const route = routes[`${req.method} ${url.pathname}`]
    if (!route) {
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ errorMessages: ['not found'] }))
      return
    }
    const out = typeof route === 'function' ? await route({ body, url, requests }) : route
    res.writeHead(out.status, { 'content-type': 'application/json', ...(out.headers ?? {}) })
    res.end(out.body === undefined ? '' : JSON.stringify(out.body))
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        baseUrl: `http://127.0.0.1:${server.address().port}`,
        requests,
        close: () => new Promise((done) => server.close(done)),
      })
    })
  })
}

const ME = { accountId: 'acc-me', displayName: 'Noelia' }
const DATE = '2026-11-27'
const localToday = () => {
  const now = new Date()
  const pad = (value) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}
const TODAY = localToday()
const ISSUE = {
  id: '1001',
  key: 'FOR-1',
  fields: {
    summary: 'Uno',
    status: { name: 'In Progress' },
    assignee: { accountId: 'acc-me', displayName: 'Noelia' },
  },
}

await check('Basic auth cuando hay email', async () => {
  const stub = await startStub({ 'GET /rest/api/3/myself': { status: 200, body: ME } })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: 'yo@example.com', token: 'secreto' })
    await jira.getMyself()
    const expected = `Basic ${Buffer.from('yo@example.com:secreto').toString('base64')}`
    assert.equal(stub.requests[0].headers.authorization, expected)
  } finally {
    await stub.close()
  }
})

await check('Bearer auth cuando no hay email (PAT)', async () => {
  const stub = await startStub({ 'GET /rest/api/3/myself': { status: 200, body: ME } })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 'pat-123' })
    await jira.getMyself()
    assert.equal(stub.requests[0].headers.authorization, 'Bearer pat-123')
  } finally {
    await stub.close()
  }
})

await check('detecta v2 cuando v3 responde 404', async () => {
  const stub = await startStub({
    'GET /rest/api/3/myself': { status: 404, body: { errorMessages: ['nf'] } },
    'GET /rest/api/2/myself': { status: 200, body: ME },
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
    const myself = await jira.getMyself()
    assert.equal(myself.accountId, 'acc-me')
    assert.deepEqual(stub.requests.map((r) => r.path), ['/rest/api/3/myself', '/rest/api/2/myself'])
  } finally {
    await stub.close()
  }
})

await check('reintenta tras 429 respetando Retry-After', async () => {
  let calls = 0
  const stub = await startStub({
    'GET /rest/api/3/myself': () => {
      calls += 1
      return calls === 1
        ? { status: 429, headers: { 'retry-after': '0' }, body: {} }
        : { status: 200, body: ME }
    },
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
    assert.equal((await jira.getMyself()).accountId, 'acc-me')
    assert.equal(calls, 2)
  } finally {
    await stub.close()
  }
})

await check('updatedBy recibe el accountId literal, no currentUser()', async () => {
  const stub = await startStub({
    'GET /rest/api/3/myself': { status: 200, body: ME },
    'POST /rest/api/3/search/jql': { status: 200, body: { issues: [ISSUE] } },
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
    const me = await jira.getMyself()
    const found = await jira.findTouchedIssues(DATE, me.accountId)
    assert.equal(found.precise, true)
    assert.match(found.jql, /updatedBy\("acc-me", "2026\/11\/27"\)/)
    assert.doesNotMatch(found.jql, /currentUser/)
  } finally {
    await stub.close()
  }
})

await check('cae a assignee + updated cuando updatedBy da 400', async () => {
  const stub = await startStub({
    'GET /rest/api/3/myself': { status: 200, body: ME },
    'POST /rest/api/3/search/jql': (ctx) => {
      if (ctx.body.jql.includes('updatedBy')) {
        return { status: 400, body: { errorMessages: ['Field does not exist'] } }
      }
      return { status: 200, body: { issues: [ISSUE] } }
    },
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
    const me = await jira.getMyself()
    const found = await jira.findTouchedIssues(DATE, me.accountId)
    assert.equal(found.precise, false)
    assert.match(found.jql, /assignee = currentUser\(\)/)
    assert.equal(found.issues[0].key, 'FOR-1')
  } finally {
    await stub.close()
  }
})

await check('agrega el tiempo de Tempo por incidencia, incluidas las no tocadas', async () => {
  const ASSIGNED = {
    id: '2002',
    key: 'FOR-2',
    fields: { summary: 'Asignada', status: { name: 'In Progress', statusCategory: { key: 'in-progress' } } },
  }
  const stub = await startStub({
    'GET /rest/api/3/myself': { status: 200, body: ME },
    'POST /rest/api/3/search/jql': (ctx) => {
      const jql = ctx.body.jql
      if (jql.includes('updatedBy')) return { status: 200, body: { issues: [ISSUE] } }
      if (jql.includes('statusCategory')) return { status: 200, body: { issues: [ASSIGNED] } }
      return { status: 200, body: { issues: [] } }
    },
    'GET /worklogs': {
      status: 200,
      body: {
        metadata: { count: 3 },
        results: [
          { issue: { id: 1001 }, author: { accountId: 'acc-me' }, timeSpentSeconds: 3600, startDate: DATE },
          { issue: { id: 9999 }, author: { accountId: 'acc-me' }, timeSpentSeconds: 1800, startDate: DATE },
          { issue: { id: 1001 }, author: { accountId: 'acc-other' }, timeSpentSeconds: 7200, startDate: DATE },
        ],
      },
    },
    'GET /rest/api/3/issue/9999': {
      status: 200,
      body: { id: '9999', key: 'FOR-9', fields: { summary: 'Solo registrada', status: { name: 'Done', statusCategory: { key: 'done' } } } },
    },
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
    const tempo = createTempoClient({ token: 'tempo-token', baseUrl: stub.baseUrl })
    const report = await buildDailyReport({ jira, tempo, date: TODAY })

    assert.equal(report.timeSource, 'tempo')
    assert.equal(report.siteUrl, stub.baseUrl)
    assert.equal(report.rows.length, 3)

    const touched = report.rows.find((row) => row.key === 'FOR-1')
    assert.equal(touched.mySeconds, 3600)
    assert.equal(touched.touched, true)
    assert.equal(touched.logged, true)
    assert.equal(touched.totalSeconds, 3600, 'acumulado hasta la fecha')

    const logged = report.rows.find((row) => row.key === 'FOR-9')
    assert.equal(logged.mySeconds, 1800)
    assert.equal(logged.touched, false)
    assert.equal(logged.logged, true)

    const assigned = report.rows.find((row) => row.key === 'FOR-2')
    assert.equal(assigned.assigned, true)
    assert.equal(assigned.mySeconds, 0)
    assert.equal(assigned.statusCategory, 'in-progress')

    assert.equal(report.totals.mySeconds, 5400)
    assert.equal(report.totals.touched, 1)
    assert.equal(report.totals.loggedIssues, 2)
    assert.equal(report.totals.assigned, 1)

    const tempoRequest = stub.requests.find((request) => request.path === '/worklogs')
    assert.equal(tempoRequest.headers.authorization, 'Bearer tempo-token')
    assert.equal(tempoRequest.query.get('authorAccountId'), 'acc-me')

    const assignedQuery = stub.requests.find((request) => request.body?.jql?.includes('statusCategory'))
    assert.match(assignedQuery.body.jql, /statusCategory != Done/)
  } finally {
    await stub.close()
  }
})

await check('sin Tempo avisa y deja el tiempo sin calcular', async () => {
  const stub = await startStub({
    'GET /rest/api/3/myself': { status: 200, body: ME },
    'POST /rest/api/3/search/jql': { status: 200, body: { issues: [ISSUE] } },
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
    const report = await buildDailyReport({ jira, date: TODAY })
    assert.equal(report.timeSource, 'unavailable')
    assert.equal(report.totals.mySeconds, 0)
    assert.equal(report.rows.length, 1)
    assert.equal(report.rows[0].touched, true)
    assert.equal(report.rows[0].assigned, true)
  } finally {
    await stub.close()
  }
})

await check('formatDuration y sumSeconds', async () => {
  assert.equal(formatDuration(5400), '1h 30m')
  assert.equal(formatDuration(0), '0h 00m')
  assert.equal(formatDuration(3540), '0h 59m')
  assert.equal(sumSeconds([{ timeSpentSeconds: 60 }, { timeSpentSeconds: 90 }]), 150)
})

await check('oculta tareas padre sin tiempo y conserva las que llevan horas', async () => {
  const HU = {
    id: '3003',
    key: 'FOR-3',
    fields: { summary: 'HU padre', issuetype: { name: 'HU' }, status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } },
  }
  const DES = {
    id: '4004',
    key: 'FOR-4',
    fields: { summary: 'DES hija', issuetype: { name: 'Desarrollo' }, status: { name: 'Done', statusCategory: { key: 'done' } } },
  }
  const HU_LOGGED = {
    id: '5005',
    key: 'FOR-5',
    fields: { summary: 'HU con horas', issuetype: { name: 'HU' }, status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } },
  }
  const stub = await startStub({
    'GET /rest/api/3/myself': { status: 200, body: ME },
    'POST /rest/api/3/search/jql': (ctx) => {
      const jql = ctx.body.jql
      if (jql.includes('updatedBy')) return { status: 200, body: { issues: [HU, DES] } }
      if (jql.includes('statusCategory')) return { status: 200, body: { issues: [HU_LOGGED] } }
      return { status: 200, body: { issues: [] } }
    },
    'GET /worklogs': {
      status: 200,
      body: {
        metadata: { count: 1 },
        results: [{ issue: { id: 5005 }, author: { accountId: 'acc-me' }, timeSpentSeconds: 1800, startDate: DATE }],
      },
    },
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
    const tempo = createTempoClient({ token: 'tt', baseUrl: stub.baseUrl })
    const report = await buildDailyReport({ jira, tempo, date: TODAY })

    assert.equal(report.rows.some((row) => row.key === 'FOR-3'), false, 'la HU sin tiempo debe ocultarse')
    assert.equal(report.rows.some((row) => row.key === 'FOR-5'), true, 'la HU con horas debe quedarse')
    assert.equal(report.rows.some((row) => row.key === 'FOR-4'), true, 'la hija debe quedarse')
    assert.equal(report.excludedContainers, 1)
    assert.deepEqual(report.containerTypes, ['HU', 'DT', 'Epic'])
  } finally {
    await stub.close()
  }
})

await check('ordena por DOING, TO DO, BLOCKED y DONE', async () => {
  const statuses = ['DONE', 'BLOCKED', 'TO DO', 'DOING', 'PENDING']
  const issues = statuses.map((status, index) => ({
    id: String(6000 + index),
    key: `FOR-${index}`,
    fields: {
      summary: `Tarea ${status}`,
      issuetype: { name: 'Desarrollo' },
      status: { name: status, statusCategory: { key: status === 'DONE' ? 'done' : 'indeterminate' } },
    },
  }))
  const stub = await startStub({
    'GET /rest/api/3/myself': { status: 200, body: ME },
    'POST /rest/api/3/search/jql': (ctx) =>
      ctx.body.jql.includes('updatedBy')
        ? { status: 200, body: { issues } }
        : { status: 200, body: { issues: [] } },
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
    const report = await buildDailyReport({ jira, date: DATE })
    assert.deepEqual(
      report.rows.map((row) => row.status),
      ['DOING', 'TO DO', 'BLOCKED', 'PENDING', 'DONE'],
      'los estados desconocidos van justo antes de DONE',
    )
  } finally {
    await stub.close()
  }
})

function mockResponse() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    writeHead(code, headers) {
      this.statusCode = code
      this.headers = headers
    },
    end(chunk) {
      this.body = chunk ?? ''
    },
  }
}

await check('/api/health responde ok', async () => {
  const handler = createApiHandler({ loadReportImpl: async () => ({}) })
  const res = mockResponse()
  await handler({ method: 'GET', url: '/api/health' }, res)
  assert.equal(res.statusCode, 200)
  assert.deepEqual(JSON.parse(res.body), { ok: true })
})

await check('/api/report devuelve el informe inyectado', async () => {
  let received = null
  const handler = createApiHandler({
    loadReportImpl: async (date) => {
      received = date
      return { date, rows: [], totals: {} }
    },
  })
  const res = mockResponse()
  await handler({ method: 'GET', url: '/api/report?date=2026-11-27' }, res)
  assert.equal(res.statusCode, 200)
  assert.equal(received, '2026-11-27')
  assert.equal(JSON.parse(res.body).date, '2026-11-27')
})

await check('/api/report rechaza una fecha invalida', async () => {
  const handler = createApiHandler({ loadReportImpl: async () => ({}) })
  const res = mockResponse()
  await handler({ method: 'GET', url: '/api/report?date=27-11-2026' }, res)
  assert.equal(res.statusCode, 400)
})

await check('/api/report propaga el fallo de Jira como 502', async () => {
  const handler = createApiHandler({
    loadReportImpl: async () => {
      throw new Error('JIRA_BASE_URL debe usar https')
    },
  })
  const res = mockResponse()
  await handler({ method: 'GET', url: '/api/report?date=2026-11-27' }, res)
  assert.equal(res.statusCode, 502)
  assert.match(JSON.parse(res.body).error, /https/)
})

function mockRequest(method, url, body) {
  const payload = body === undefined ? null : Buffer.from(JSON.stringify(body))
  return {
    method,
    url,
    async *[Symbol.asyncIterator]() {
      if (payload) yield payload
    },
  }
}

await check('crea y borra worklogs en Tempo con el payload correcto', async () => {
  const stub = await startStub({
    'POST /worklogs': (ctx) => ({ status: 200, body: { ...ctx.body, tempoWorklogId: 9001 } }),
    'DELETE /worklogs/9001': { status: 200, body: {} },
  })
  try {
    const tempo = createTempoClient({ token: 'tok', baseUrl: stub.baseUrl })
    const created = await tempo.createWorklog({
      issueId: 1001,
      authorAccountId: 'acc-me',
      startDate: DATE,
      timeSpentSeconds: 3600,
      description: 'hola',
    })
    assert.equal(created.tempoWorklogId, 9001)
    const posted = stub.requests.find((request) => request.method === 'POST')
    assert.deepEqual(posted.body, {
      issueId: 1001,
      authorAccountId: 'acc-me',
      startDate: DATE,
      timeSpentSeconds: 3600,
      description: 'hola',
    })
    assert.equal(posted.headers.authorization, 'Bearer tok')
    await tempo.deleteWorklog(9001)
    assert.equal(stub.requests.some((request) => request.method === 'DELETE' && request.path === '/worklogs/9001'), true)
  } finally {
    await stub.close()
  }
})

await check('POST /api/worklogs valida los campos obligatorios', async () => {
  const handler = createApiHandler({ services: {} })
  const invalid = [
    { date: DATE, seconds: 3600 },
    { issueId: 0, date: DATE, seconds: 3600 },
    { issueId: 1001, date: '27-11-2026', seconds: 3600 },
    { issueId: 1001, date: DATE, seconds: 0 },
    { issueId: 1001, date: DATE, seconds: 90000 },
  ]
  for (const payload of invalid) {
    const res = mockResponse()
    await handler(mockRequest('POST', '/api/worklogs', payload), res)
    assert.equal(res.statusCode, 400, JSON.stringify(payload))
  }
})

await check('pide confirmacion antes de duplicar tiempo en la misma incidencia', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bita-'))
  const stub = await startStub({
    'GET /rest/api/3/myself': { status: 200, body: ME },
    'GET /worklogs': {
      status: 200,
      body: {
        metadata: { count: 1 },
        results: [{ tempoWorklogId: 7000, issue: { id: 1001 }, author: { accountId: 'acc-me' }, timeSpentSeconds: 1800, startDate: DATE }],
      },
    },
    'POST /worklogs': (ctx) => ({ status: 200, body: { ...ctx.body, tempoWorklogId: 9002 } }),
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
    const tempo = createTempoClient({ token: 't', baseUrl: stub.baseUrl })
    const ledger = createLedger(join(dir, 'log.json'))
    const handler = createApiHandler({ services: { jira, tempo, ledger } })

    const first = mockResponse()
    await handler(mockRequest('POST', '/api/worklogs', { issueId: 1001, date: DATE, seconds: 3600 }), first)
    assert.equal(first.statusCode, 409)
    assert.equal(JSON.parse(first.body).existingSeconds, 1800)

    const second = mockResponse()
    await handler(mockRequest('POST', '/api/worklogs', { issueId: 1001, date: DATE, seconds: 3600, confirm: true }), second)
    assert.equal(second.statusCode, 201)
    assert.equal(JSON.parse(second.body).worklog.id, 9002)
    assert.equal(ledger.has('9002'), true)
  } finally {
    await stub.close()
  }
})

await check('solo permite borrar worklogs creados desde Bita', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bita-'))
  const stub = await startStub({ 'DELETE /worklogs/9002': { status: 200, body: {} } })
  try {
    const tempo = createTempoClient({ token: 't', baseUrl: stub.baseUrl })
    const ledger = createLedger(join(dir, 'log.json'))
    ledger.add({ id: 9002, issueId: 1001, date: DATE, seconds: 3600 })
    const handler = createApiHandler({ services: { jira: null, tempo, ledger } })

    const foreign = mockResponse()
    await handler({ method: 'DELETE', url: '/api/worklogs/7000' }, foreign)
    assert.equal(foreign.statusCode, 403)

    const own = mockResponse()
    await handler({ method: 'DELETE', url: '/api/worklogs/9002' }, own)
    assert.equal(own.statusCode, 200)
    assert.equal(ledger.has('9002'), false)
    assert.equal(stub.requests.some((request) => request.method === 'DELETE'), true)
  } finally {
    await stub.close()
  }
})

await check('GET /api/worklogs marca los worklogs creados por Bita', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bita-'))
  const stub = await startStub({
    'GET /rest/api/3/myself': { status: 200, body: ME },
    'GET /worklogs': {
      status: 200,
      body: {
        metadata: { count: 2 },
        results: [
          { tempoWorklogId: 7000, issue: { id: 1001 }, author: { accountId: 'acc-me' }, timeSpentSeconds: 1800 },
          { tempoWorklogId: 9002, issue: { id: 1001 }, author: { accountId: 'acc-me' }, timeSpentSeconds: 3600, description: 'X' },
        ],
      },
    },
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
    const tempo = createTempoClient({ token: 't', baseUrl: stub.baseUrl })
    const ledger = createLedger(join(dir, 'log.json'))
    ledger.add({ id: 9002 })
    const handler = createApiHandler({ services: { jira, tempo, ledger } })

    const res = mockResponse()
    await handler({ method: 'GET', url: `/api/worklogs?issueId=1001&date=${DATE}` }, res)
    assert.equal(res.statusCode, 200)
    const body = JSON.parse(res.body)
    assert.equal(body.totalSeconds, 5400)
    assert.deepEqual(body.worklogs.map((entry) => entry.ours), [false, true])
  } finally {
    await stub.close()
  }
})

await check('la jornada por defecto es 8h y el viernes 7h', async () => {
  assert.equal(targetSecondsFor('2026-11-26', DEFAULT_HOURS), 8 * 3600, 'jueves')
  assert.equal(targetSecondsFor('2026-11-27', DEFAULT_HOURS), 7 * 3600, 'viernes')
  assert.equal(targetSecondsFor('2026-11-28', DEFAULT_HOURS), 0, 'sábado')
  const report = await buildDailyReport({ jira: null, date: '2026-11-27' }).catch(() => null)
  assert.equal(report, null, 'sin jira no debe construir informe')
})

await check('GET /api/settings devuelve la jornada por defecto', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bita-'))
  const settings = createSettings(join(dir, 'settings.json'))
  const handler = createApiHandler({ services: { settings } })
  const res = mockResponse()
  await handler({ method: 'GET', url: '/api/settings' }, res)
  assert.equal(res.statusCode, 200)
  const body = JSON.parse(res.body)
  assert.equal(body.hours.mon, 8)
  assert.equal(body.hours.fri, 7)
  assert.equal(body.hours.sat, 0)
})

await check('PUT /api/settings valida y persiste sin tocar el resto', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bita-'))
  const file = join(dir, 'settings.json')
  const handler = createApiHandler({ services: { settings: createSettings(file) } })

  const outOfRange = mockResponse()
  await handler(mockRequest('PUT', '/api/settings', { hours: { mon: 40 } }), outOfRange)
  assert.equal(outOfRange.statusCode, 400)

  const unknownDay = mockResponse()
  await handler(mockRequest('PUT', '/api/settings', { hours: { funday: 8 } }), unknownDay)
  assert.equal(unknownDay.statusCode, 400)

  const ok = mockResponse()
  await handler(mockRequest('PUT', '/api/settings', { hours: { mon: 6.5 } }), ok)
  assert.equal(ok.statusCode, 200)
  const stored = createSettings(file).read()
  assert.equal(stored.hours.mon, 6.5)
  assert.equal(stored.hours.tue, 8, 'el resto se conserva')
})

await check('clasifica que hizo el usuario en la incidencia', async () => {
  const stub = await startStub({
    'GET /rest/api/3/myself': { status: 200, body: ME },
    'POST /rest/api/3/search/jql': (ctx) =>
      ctx.body.jql.includes('updatedBy')
        ? { status: 200, body: { issues: [ISSUE] } }
        : { status: 200, body: { issues: [] } },
    'GET /rest/api/3/issue/FOR-1/changelog': {
      status: 200,
      body: {
        startAt: 0,
        maxResults: 100,
        total: 4,
        values: [
          { id: '1', author: { accountId: 'acc-me' }, created: `${DATE}T10:00:00.000+0100`, items: [{ field: 'status', fromString: 'TO DO', toString: 'DOING' }] },
          { id: '2', author: { accountId: 'acc-me' }, created: `${DATE}T11:00:00.000+0100`, items: [{ field: 'summary' }] },
          { id: '3', author: { accountId: 'acc-other' }, created: `${DATE}T12:00:00.000+0100`, items: [{ field: 'status' }] },
          { id: '4', author: { accountId: 'acc-me' }, created: '2026-11-20T10:00:00.000+0100', items: [{ field: 'status' }] },
        ],
      },
    },
    'GET /rest/api/3/issue/FOR-1/comment': {
      status: 200,
      body: {
        startAt: 0,
        maxResults: 100,
        total: 2,
        comments: [
          { id: 'c1', author: { accountId: 'acc-me' }, created: `${DATE}T09:00:00.000+0100` },
          { id: 'c2', author: { accountId: 'acc-other' }, created: `${DATE}T09:00:00.000+0100` },
        ],
      },
    },
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
    const report = await buildDailyReport({ jira, date: DATE })
    const row = report.rows.find((item) => item.key === 'FOR-1')
    assert.equal(row.activity.transitions, 1, 'solo la transición propia del día')
    assert.equal(row.activity.comments, 1, 'solo el comentario propio del día')
    assert.equal(row.activity.fieldEdits, 1, 'la edición de summary')
    assert.equal(row.activity.worklogs, 0)
    assert.deepEqual(row.activity.statusChanges, [{ from: 'TO DO', to: 'DOING' }])
    assert.deepEqual(row.activity.editedFields, ['summary'])
    assert.equal(row.meaningful, true)
    // La incidencia entra en DOING a las 10:00 y a las 12:00 otro autor la
    // cambia: el tramo en curso son 2 horas, y esa lectura manda sobre los
    // huecos entre acciones.
    assert.equal(row.suggestedSeconds, 120 * 60, 'tiempo en DOING de 10:00 a 12:00')
    assert.equal(row.suggestion.mode, 'span')
    assert.equal(row.suggestion.state, 'DOING')
    assert.equal(row.suggestion.minutes, 120)
    assert.equal(report.suggestion.available, true)
    assert.equal(report.suggestion.maxGapMinutes, SUGGESTION_MAX_GAP_MINUTES)
    assert.equal(row.suggestion.openMinutes, 0, 'dia pasado: sin ventana abierta')
    assert.equal(row.activityLabel, '1 transición · 1 comentario · edición de campos')
    assert.deepEqual(
      row.activityParts.map((part) => part.label),
      ['1 transición', '1 comentario', 'edición de campos'],
    )
    assert.deepEqual(
      row.activityParts.map((part) => part.detail),
      ['TO DO→DOING', '', 'Título'],
      'cada tooltip lleva su propio detalle',
    )
  } finally {
    await stub.close()
  }
})

await check('marca la asignacion para distinguir trabajo propio del de otros', async () => {
  const OTHER = {
    id: '7007',
    key: 'FOR-7',
    fields: {
      summary: 'De otra persona',
      status: { name: 'DOING', statusCategory: { key: 'indeterminate' } },
      issuetype: { name: 'Desarrollo' },
      assignee: { accountId: 'acc-other', displayName: 'Ana Pérez' },
    },
  }
  const stub = await startStub({
    'GET /rest/api/3/myself': { status: 200, body: ME },
    'POST /rest/api/3/search/jql': (ctx) =>
      ctx.body.jql.includes('updatedBy')
        ? { status: 200, body: { issues: [ISSUE, OTHER] } }
        : { status: 200, body: { issues: [] } },
    'GET /rest/api/3/issue/FOR-1/changelog': { status: 200, body: { startAt: 0, maxResults: 100, total: 0, values: [] } },
    'GET /rest/api/3/issue/FOR-1/comment': { status: 200, body: { startAt: 0, maxResults: 100, total: 0, comments: [] } },
    'GET /rest/api/3/issue/FOR-7/changelog': { status: 200, body: { startAt: 0, maxResults: 100, total: 0, values: [] } },
    'GET /rest/api/3/issue/FOR-7/comment': { status: 200, body: { startAt: 0, maxResults: 100, total: 0, comments: [] } },
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
    const report = await buildDailyReport({ jira, date: DATE })
    assert.equal(report.rows.find((row) => row.key === 'FOR-1').isMine, true)
    assert.equal(report.rows.find((row) => row.key === 'FOR-7').isMine, false)
    assert.equal(report.rows.find((row) => row.key === 'FOR-7').assignee, 'Ana Pérez')
  } finally {
    await stub.close()
  }
})

await check('detecta menciones reales en ADF y en texto plano', async () => {
  const { mentionsMe, adfToText, buildMentions } = await import('../server/mentions.js')
  const adf = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'hola ' },
          { type: 'mention', attrs: { id: 'acc-me', text: '@Noelia Muñoz' } },
        ],
      },
    ],
  }
  assert.equal(mentionsMe(adf, 'acc-me'), true)
  assert.equal(mentionsMe(adf, 'acc-other'), false)
  assert.equal(mentionsMe('texto [~accountId:acc-me]', 'acc-me'), true)
  assert.equal(mentionsMe('hola a todos', 'acc-me'), false)
  assert.equal(adfToText(adf).trim(), 'hola @Noelia Muñoz')

  const now = new Date().toISOString()
  const fakeJira = {
    searchMentions: async () => ({
      jql: 'comment ~ currentUser()',
      failed: false,
      issues: [{ key: 'FOR-1', fields: { summary: 'Uno', status: { name: 'DOING' } } }],
    }),
    getIssueComments: async () => [
      { id: 'c1', author: { accountId: 'acc-other', displayName: 'Ana' }, created: now, body: adf },
      { id: 'c2', author: { accountId: 'acc-me', displayName: 'Noelia' }, created: now, body: adf },
      { id: 'c3', author: { accountId: 'acc-other', displayName: 'Ana' }, created: '2020-01-01T00:00:00Z', body: adf },
      { id: 'c4', author: { accountId: 'acc-other', displayName: 'Ana' }, created: now, body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'sin mencion' }] }] } },
    ],
  }
  const found = await buildMentions({ jira: fakeJira, accountId: 'acc-me', days: 14 })
  assert.equal(found.total, 1, 'solo la mención ajena y reciente')
  assert.equal(found.mentions[0].id, 'FOR-1:c1')
  assert.equal(found.mentions[0].excerpt, 'hola @Noelia Muñoz')
})

await check('la fusion de menciones conserva la identidad de las que no cambian', async () => {
  const { mergeMentions } = await import('../src/lib/useMentions.js')
  const first = { id: 'FOR-1:10', created: 'c1', excerpt: 'e1', status: 'DOING', summary: 'm1' }
  const second = { id: 'FOR-2:20', created: 'c2', excerpt: 'e2', status: 'DONE', summary: 'm2' }
  const merged = mergeMentions([first, second], [{ ...second }, { ...first }])
  assert.equal(merged[0], second, 'sin cambios, se reutiliza el objeto anterior')
  assert.equal(merged[1], first)

  const changed = mergeMentions([first], [{ ...first, status: 'DONE' }])
  assert.notEqual(changed[0], first, 'si cambia, se reemplaza')
  assert.equal(changed[0].status, 'DONE')
})

await check('edita un worklog preservando hora, atributos y facturacion', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bita-'))
  const stub = await startStub({
    'GET /rest/api/3/myself': { status: 200, body: ME },
    'GET /worklogs/9002': {
      status: 200,
      body: {
        tempoWorklogId: 9002,
        startDate: DATE,
        startTime: '09:15:00',
        billableSeconds: 3600,
        attributes: [{ key: 'X', value: 'Y' }],
        timeSpentSeconds: 1800,
        description: 'antes',
      },
    },
    'PUT /worklogs/9002': (ctx) => ({ status: 200, body: { ...ctx.body, tempoWorklogId: 9002 } }),
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
    const tempo = createTempoClient({ token: 't', baseUrl: stub.baseUrl })
    const ledger = createLedger(join(dir, 'log.json'))
    ledger.add({ id: 9002, issueId: 1001, date: DATE, seconds: 1800 })
    const handler = createApiHandler({ services: { jira, tempo, ledger } })

    const invalid = mockResponse()
    await handler(mockRequest('PUT', '/api/worklogs/9002', { seconds: 0 }), invalid)
    assert.equal(invalid.statusCode, 400)

    const res = mockResponse()
    await handler(mockRequest('PUT', '/api/worklogs/9002', { seconds: 2700, description: 'después' }), res)
    assert.equal(res.statusCode, 200)

    const put = stub.requests.find((request) => request.method === 'PUT')
    assert.equal(put.body.timeSpentSeconds, 2700)
    assert.equal(put.body.description, 'después')
    assert.equal(put.body.startDate, DATE)
    assert.equal(put.body.startTime, '09:15:00', 'no se pierde la hora de inicio')
    assert.deepEqual(put.body.attributes, [{ key: 'X', value: 'Y' }], 'no se pierden los atributos')
    assert.equal(put.body.billableSeconds, 3600)
    assert.equal(ledger.list().find((entry) => String(entry.id) === '9002').seconds, 2700)
  } finally {
    await stub.close()
  }
})

await check('sugerencia: huecos entre cambios, recortados y ordenados', async () => {
  const at = (hhmm) => `${DATE}T${hhmm}:00.000+0100`
  const events = [
    { at: at('11:00'), type: 'comment' },
    { at: at('10:00'), type: 'status', from: 'TO DO', to: 'DOING' },
    { at: at('13:00'), type: 'status', from: 'DOING', to: 'DONE' },
  ]

  // 10:00 -> 11:00 (60m, recortado) y 11:00 -> 13:00 (120m, recortado).
  // Se ordena solo: la entrada llega desordenada a proposito.
  const out = suggestFromActivity({ events })
  assert.equal(out.gaps.length, 2)
  assert.deepEqual(out.gaps.map((gap) => gap.minutes), [60, 120])
  assert.deepEqual(out.gaps.map((gap) => gap.counted), [45, 45])
  assert.equal(out.seconds, SUGGESTION_MAX_GAP_MINUTES * 2 * 60)
  assert.equal(out.capped, true)

  assert.equal(suggestFromActivity({ events: [] }).seconds, 0, 'sin acciones no sugiere')
  assert.equal(suggestFromActivity({ events: [{ at: at('10:00'), type: 'status' }] }).single, true, 'un solo cambio no es un intervalo')
  assert.equal(suggestFromActivity({ events: [{ at: at('10:00') }, { at: at('10:00') }] }).seconds, 0, 'dos cambios en el mismo minuto no suman')
  assert.equal(suggestFromActivity({ events: [] }).seconds, 0)
  assert.equal(suggestFromActivity(null).seconds, 0)
})

await check('sugerencia: un hueco corto se cuenta entero', async () => {
  const out = suggestFromActivity({
    events: [
      { at: `${DATE}T12:00:00.000+0100`, type: 'status', from: 'TO DO', to: 'DOING' },
      { at: `${DATE}T12:20:00.000+0100`, type: 'status', from: 'DOING', to: 'DONE' },
    ],
  })
  assert.equal(out.seconds, 1200, '20 minutos sin recortar')
  assert.equal(out.capped, false)
})

await check('sugerencia: la tarea propia en DOING cuenta hasta ahora', async () => {
  const now = new Date()
  const past = new Date(now.getTime() - 30 * 60000).toISOString()

  const closed = suggestFromActivity(
    { events: [{ at: past, type: 'status', from: 'TO DO', to: 'DOING' }] },
    { now: now.toISOString(), open: true, maxOpenMinutes: 480 },
  )
  assert.ok(closed.openMinutes >= 29 && closed.openMinutes <= 31, `ventana abierta de ~30 min, fue ${closed.openMinutes}`)
  assert.ok(closed.seconds >= 29 * 60 && closed.seconds <= 31 * 60)
  assert.equal(closed.openFrom, past)

  // Sin `open` (no es suya o no esta activa) no hay ventana abierta.
  const notOpen = suggestFromActivity(
    { events: [{ at: past, type: 'status', from: 'TO DO', to: 'DOING' }] },
    { now: now.toISOString(), open: false },
  )
  assert.equal(notOpen.openSeconds, 0)
  assert.equal(notOpen.seconds, 0)

  // La ventana abierta se recorta al tope que se le pase.
  const capped = suggestFromActivity(
    { events: [{ at: '2026-11-27T06:00:00.000+0100', type: 'status' }] },
    { now: '2026-11-27T20:00:00.000+0100', open: true, maxOpenMinutes: 120 },
  )
  assert.equal(capped.openMinutes, 840)
  assert.equal(capped.openSeconds, 120 * 60, 'se recorta al maximo abierto')
  assert.equal(capped.capped, true)

  assert.equal(isActiveStatus('DOING'), true)
  assert.equal(isActiveStatus('In Progress'), true)
  assert.equal(isActiveStatus('BLOCKED'), false)
  assert.equal(isActiveStatus('DONE'), false)
})

await check('sugerencia: en un dia pasado la ventana abierta no aplica', async () => {
  const stub = await startStub({
    'GET /rest/api/3/myself': { status: 200, body: ME },
    'POST /rest/api/3/search/jql': { status: 200, body: { issues: [ISSUE] } },
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
    const report = await buildDailyReport({ jira, date: DATE })
    assert.equal(report.suggestion.openTracked, false, 'DATE ya no es hoy')
    assert.equal(report.rows[0].suggestion.openMinutes, 0)
  } finally {
    await stub.close()
  }
})

await check('lo asignado a otros queda al final del listado', async () => {
  const MINE_DONE = {
    id: '6006',
    key: 'FOR-6',
    fields: {
      summary: 'Mia terminada',
      issuetype: { name: 'Desarrollo' },
      status: { name: 'DONE', statusCategory: { key: 'done' } },
      assignee: { accountId: 'acc-me', displayName: 'Noelia' },
    },
  }
  const OTHER_DOING = {
    id: '7007',
    key: 'FOR-7',
    fields: {
      summary: 'De otra persona en curso',
      issuetype: { name: 'Desarrollo' },
      status: { name: 'DOING', statusCategory: { key: 'indeterminate' } },
      assignee: { accountId: 'acc-other', displayName: 'Ana Perez' },
    },
  }
  const stub = await startStub({
    'GET /rest/api/3/myself': { status: 200, body: ME },
    'POST /rest/api/3/search/jql': (ctx) =>
      ctx.body.jql.includes('statusCategory')
        ? { status: 200, body: { issues: [] } }
        : { status: 200, body: { issues: [MINE_DONE, OTHER_DOING] } },
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
    const report = await buildDailyReport({ jira, date: DATE })
    assert.deepEqual(
      report.rows.map((row) => row.key),
      ['FOR-6', 'FOR-7'],
      'sin el orden nuevo, DOING (de otra persona) iria antes que DONE (mia)',
    )
    assert.equal(report.rows[0].isMine, true)
    assert.equal(report.rows[1].isMine, false)
  } finally {
    await stub.close()
  }
})

await check('los pendientes se crean, se marcan y se borran', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bita-'))
  const file = join(dir, 'tasks.json')
  const tasks = createTasks(file)
  const handler = createApiHandler({ services: { tasks } })

  const empty = mockResponse()
  await handler(mockRequest('GET', '/api/tasks'), empty)
  assert.equal(empty.statusCode, 200)
  assert.deepEqual(JSON.parse(empty.body).tasks, [])

  const created = mockResponse()
  await handler(mockRequest('POST', '/api/tasks', { text: '  llamar   a   soporte  ' }), created)
  assert.equal(created.statusCode, 201)
  const task = JSON.parse(created.body).task
  assert.equal(task.text, 'llamar a soporte', 'normaliza los espacios')
  assert.equal(task.done, false)

  const blank = mockResponse()
  await handler(mockRequest('POST', '/api/tasks', { text: '   ' }), blank)
  assert.equal(blank.statusCode, 400, 'un pendiente vacio no vale')

  const done = mockResponse()
  await handler(mockRequest('PATCH', `/api/tasks/${task.id}`, { done: true }), done)
  assert.equal(done.statusCode, 200)
  assert.equal(JSON.parse(done.body).task.done, true)
  assert.ok(JSON.parse(done.body).task.doneAt, 'guarda cuando se cerro')

  const restored = mockResponse()
  await handler(mockRequest('PATCH', `/api/tasks/${task.id}`, { done: false }), restored)
  assert.equal(JSON.parse(restored.body).task.done, false)
  assert.equal(JSON.parse(restored.body).task.doneAt, '')

  const missing = mockResponse()
  await handler(mockRequest('PATCH', '/api/tasks/no-existe', { done: true }), missing)
  assert.equal(missing.statusCode, 404)

  const removed = mockResponse()
  await handler(mockRequest('DELETE', `/api/tasks/${task.id}`), removed)
  assert.equal(removed.statusCode, 200)
  assert.deepEqual(createTasks(file).list(), [], 'se persiste en disco')
})

await check('detecta una asignacion de un companero y descarta la propia', async () => {
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()
  const MINE = { id: '1001', key: 'FOR-1', fields: { summary: 'De Ana', status: { name: 'TO DO' } } }
  const SELF = { id: '2002', key: 'FOR-2', fields: { summary: 'Me la puse yo', status: { name: 'TO DO' } } }
  const stub = await startStub({
    'GET /rest/api/3/myself': { status: 200, body: ME },
    'POST /rest/api/3/search/jql': { status: 200, body: { issues: [MINE, SELF] } },
    'GET /rest/api/3/issue/FOR-1/changelog': {
      status: 200,
      body: {
        startAt: 0,
        maxResults: 100,
        total: 1,
        values: [{
          id: 'c1',
          author: { accountId: 'acc-other', displayName: 'Ana Perez' },
          created: hourAgo,
          items: [{ field: 'assignee', fromString: 'Ana Perez', toString: 'Noelia', to: 'acc-me' }],
        }],
      },
    },
    'GET /rest/api/3/issue/FOR-2/changelog': {
      status: 200,
      body: {
        startAt: 0,
        maxResults: 100,
        total: 1,
        values: [{
          id: 'c2',
          author: { accountId: 'acc-me', displayName: 'Noelia' },
          created: hourAgo,
          items: [{ field: 'assignee', fromString: '', toString: 'Noelia', to: 'acc-me' }],
        }],
      },
    },
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
    const result = await buildAssignments({ jira, accountId: 'acc-me' })
    assert.equal(result.assignments.length, 1, 'la autoasignacion no cuenta')
    assert.equal(result.assignments[0].key, 'FOR-1')
    assert.equal(result.assignments[0].by.displayName, 'Ana Perez')
    assert.equal(result.assignments[0].from, 'Ana Perez')
    assert.equal(result.failed, false)
  } finally {
    await stub.close()
  }
})

await check('una asignacion vieja queda fuera de la ventana', async () => {
  const longAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString()
  const ISSUE_OLD = { id: '1001', key: 'FOR-1', fields: { summary: 'Vieja', status: { name: 'TO DO' } } }
  const stub = await startStub({
    'GET /rest/api/3/myself': { status: 200, body: ME },
    'POST /rest/api/3/search/jql': { status: 200, body: { issues: [ISSUE_OLD] } },
    'GET /rest/api/3/issue/FOR-1/changelog': {
      status: 200,
      body: {
        startAt: 0,
        maxResults: 100,
        total: 1,
        values: [{
          id: 'c1',
          author: { accountId: 'acc-other', displayName: 'Ana Perez' },
          created: longAgo,
          items: [{ field: 'assignee', toString: 'Noelia', to: 'acc-me' }],
        }],
      },
    },
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
    const result = await buildAssignments({ jira, accountId: 'acc-me' })
    assert.equal(result.assignments.length, 0)
  } finally {
    await stub.close()
  }
})

await check('el informe trae el sprint de cada incidencia', async () => {
  const SPRINTED = {
    id: '1001',
    key: 'FOR-1',
    fields: {
      summary: 'En sprint',
      issuetype: { name: 'Desarrollo' },
      status: { name: 'DOING', statusCategory: { key: 'indeterminate' } },
      assignee: { accountId: 'acc-me', displayName: 'Noelia' },
      customfield_10020: [{ name: '9.10 (NOV 26)', state: 'active' }],
    },
  }
  const stub = await startStub({
    'GET /rest/api/3/myself': { status: 200, body: ME },
    'GET /rest/api/3/field': {
      status: 200,
      body: [{ id: 'customfield_10020', name: 'Sprint', custom: true, schema: { type: 'array' } }],
    },
    'POST /rest/api/3/search/jql': { status: 200, body: { issues: [SPRINTED] } },
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
    const report = await buildDailyReport({ jira, date: DATE })
    assert.deepEqual(report.rows[0].sprint, { name: '9.10 (NOV 26)', state: 'active' })
  } finally {
    await stub.close()
  }
})

await check('agrupa por sprint con el activo primero y el backlog al final', async () => {
  const rows = [
    { key: 'A-1', sprint: null },
    { key: 'B-1', sprint: { name: 'Sprint 9.11', state: 'future' } },
    { key: 'C-1', sprint: { name: 'Sprint 9.10', state: 'active' } },
    { key: 'C-2', sprint: { name: 'Sprint 9.10', state: 'active' } },
  ]
  const groups = groupBySprint(rows)
  assert.deepEqual(groups.map((group) => group.name), ['Sprint 9.10', 'Sprint 9.11', ''])
  assert.equal(groups[0].rows.length, 2, 'agrupa las del mismo sprint')
  assert.deepEqual(groupBySprint([]), [])
})

await check('/api/assignments devuelve los avisos de asignacion', async () => {
  let asked = null
  const fakeJira = {
    getMyself: async () => ME,
    getSiteUrl: () => 'https://jira.example',
    findRecentAssignments: async ({ days }) => {
      asked = days
      return { issues: [], jql: `assignee = currentUser() AND updated >= -${days}d`, failed: false }
    },
    getAssignmentChange: async () => null,
    sprintOf: () => null,
  }
  const handler = createApiHandler({ services: { jira: fakeJira } })

  const ok = mockResponse()
  await handler(mockRequest('GET', '/api/assignments'), ok)
  assert.equal(ok.statusCode, 200)
  const body = JSON.parse(ok.body)
  assert.deepEqual(body.assignments, [])
  assert.equal(body.windowHours, 48)
  assert.equal(body.siteUrl, 'https://jira.example')
  assert.equal(asked, 2)

  const bad = mockResponse()
  await handler(mockRequest('GET', '/api/assignments?days=99'), bad)
  assert.equal(bad.statusCode, 400)
})

await check('cada estado recibe su tono', async () => {
  assert.equal(statusTone('DOING'), 'doing')
  assert.equal(statusTone('In Progress'), 'doing')
  assert.equal(statusTone('BLOCKED'), 'blocked')
  assert.equal(statusTone('FAILED'), 'failed')
  assert.equal(statusTone('DONE'), 'done')
  assert.equal(statusTone('PENDING'), 'pending')
  assert.equal(statusTone('TO DO'), 'neutral', 'TO DO no se resalta')
  assert.equal(statusTone(''), 'neutral')
  assert.equal(statusTone(null), 'neutral')
})

await check('el informe trae la estimacion de Jira', async () => {
  const ESTIMATED = {
    id: '1001',
    key: 'FOR-1',
    fields: {
      summary: 'Con estimacion',
      issuetype: { name: 'Desarrollo' },
      status: { name: 'DOING', statusCategory: { key: 'indeterminate' } },
      assignee: { accountId: 'acc-me', displayName: 'Noelia' },
      timeoriginalestimate: 14400,
      timeestimate: 3600,
    },
  }
  const PLAIN = {
    id: '2002',
    key: 'FOR-2',
    fields: {
      summary: 'Sin estimacion',
      issuetype: { name: 'Desarrollo' },
      status: { name: 'TO DO', statusCategory: { key: 'new' } },
      assignee: { accountId: 'acc-me', displayName: 'Noelia' },
    },
  }
  const stub = await startStub({
    'GET /rest/api/3/myself': { status: 200, body: ME },
    'POST /rest/api/3/search/jql': { status: 200, body: { issues: [ESTIMATED, PLAIN] } },
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
    const report = await buildDailyReport({ jira, date: DATE })

    const withEstimate = report.rows.find((row) => row.key === 'FOR-1')
    assert.equal(withEstimate.estimateSeconds, 14400)
    assert.equal(withEstimate.remainingSeconds, 3600)

    const without = report.rows.find((row) => row.key === 'FOR-2')
    assert.equal(without.estimateSeconds, 0, 'sin estimacion queda a cero')
    assert.equal(without.remainingSeconds, 0)
  } finally {
    await stub.close()
  }
})

await check('editar el analisis del padre marca al hijo AT como tocado', async () => {
  const HU = {
    id: '9009',
    key: 'HU-1',
    fields: {
      summary: '(SMS) Desvio de sms ante una caida',
      issuetype: { name: 'HU' },
      status: { name: 'DOING', statusCategory: { key: 'indeterminate' } },
      assignee: { accountId: 'acc-me', displayName: 'Noelia' },
    },
  }
  const AT_CHILD = {
    id: '1001',
    key: 'FOR-1',
    fields: {
      summary: '(AT HU) (SMS) Desvio de sms',
      issuetype: { name: 'Análisis' },
      status: { name: 'TO DO', statusCategory: { key: 'new' } },
      parent: { key: 'HU-1' },
    },
  }
  const AF_CHILD = {
    id: '2002',
    key: 'FOR-2',
    fields: {
      summary: '(AF HU) (SMS) Desvio de sms',
      issuetype: { name: 'Análisis' },
      status: { name: 'TO DO', statusCategory: { key: 'new' } },
      parent: { key: 'HU-1' },
    },
  }
  const stub = await startStub({
    'GET /rest/api/3/myself': { status: 200, body: ME },
    'GET /rest/api/3/field': {
      status: 200,
      body: [
        { id: 'customfield_10020', name: 'Sprint', custom: true, schema: { type: 'array' } },
        { id: 'customfield_10251', name: 'Análisis Técnico', custom: true, schema: { type: 'string' } },
        { id: 'customfield_10250', name: 'Análisis Funcional', custom: true, schema: { type: 'string' } },
      ],
    },
    'POST /rest/api/3/search/jql': (ctx) => {
      const jql = ctx.body.jql
      if (jql.includes('updatedBy')) return { status: 200, body: { issues: [HU] } }
      if (jql.includes('statusCategory')) return { status: 200, body: { issues: [] } }
      if (jql.includes('parent in (')) return { status: 200, body: { issues: [AT_CHILD, AF_CHILD] } }
      return { status: 200, body: { issues: [] } }
    },
    'GET /rest/api/3/issue/HU-1/changelog': {
      status: 200,
      body: {
        startAt: 0,
        maxResults: 100,
        total: 1,
        values: [{
          id: 'c1',
          author: { accountId: 'acc-me', displayName: 'Noelia' },
          created: `${DATE}T10:00:00.000+0100`,
          items: [{ field: 'Análisis Técnico', fieldId: 'customfield_10251', fieldtype: 'custom', fromString: '', toString: 'texto' }],
        }],
      },
    },
    'GET /rest/api/3/issue/HU-1/comment': { status: 200, body: { startAt: 0, maxResults: 100, total: 0, comments: [] } },
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
    const report = await buildDailyReport({ jira, date: DATE })

    const at = report.rows.find((row) => row.key === 'FOR-1')
    assert.ok(at, 'el hijo AT entra en el informe')
    assert.equal(at.touched, true, 'cuenta como tocado')
    assert.equal(at.touchedViaParent.label, 'AT')
    assert.equal(at.touchedViaParent.parent, 'HU-1')
    assert.equal(
      at.activityParts[0].label,
      'vía AT de HU-1',
      'la fila explica por que aparece, en corto',
    )
    assert.equal(at.activityParts[0].detail, 'Análisis Técnico', 'el nombre completo va en el tooltip')

    assert.equal(report.rows.some((row) => row.key === 'FOR-2'), false, 'el AF no se marca con el campo tecnico')
    assert.equal(report.rows.some((row) => row.key === 'HU-1'), false, 'la HU sigue oculta como contenedor')
  } finally {
    await stub.close()
  }
})

await check('sin campo de analisis editado no se busca ningun hijo', async () => {
  const HU = {
    id: '9009',
    key: 'HU-1',
    fields: {
      summary: 'Solo estado',
      issuetype: { name: 'HU' },
      status: { name: 'DOING', statusCategory: { key: 'indeterminate' } },
    },
  }
  let parentQueries = 0
  const stub = await startStub({
    'GET /rest/api/3/myself': { status: 200, body: ME },
    'POST /rest/api/3/search/jql': (ctx) => {
      const jql = ctx.body.jql
      if (jql.includes('parent in (')) parentQueries += 1
      if (jql.includes('updatedBy')) return { status: 200, body: { issues: [HU] } }
      return { status: 200, body: { issues: [] } }
    },
    'GET /rest/api/3/issue/HU-1/changelog': {
      status: 200,
      body: {
        startAt: 0,
        maxResults: 100,
        total: 1,
        values: [{
          id: 'c1',
          author: { accountId: 'acc-me' },
          created: `${DATE}T10:00:00.000+0100`,
          items: [{ field: 'status', fromString: 'TO DO', toString: 'DOING' }],
        }],
      },
    },
    'GET /rest/api/3/issue/HU-1/comment': { status: 200, body: { startAt: 0, maxResults: 100, total: 0, comments: [] } },
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
    const report = await buildDailyReport({ jira, date: DATE })
    assert.equal(parentQueries, 0, 'sin edicion de analisis no se consultan hijos')
    assert.equal(report.rows.length, 0)
  } finally {
    await stub.close()
  }
})

await check('un padre no se imputa, pero SOP si', async () => {
  const containers = new Set(['HU', 'DT', 'Epic'])
  assert.equal(canImputeOn('HU', { containers }), false, 'tipo contenedor aunque no tenga hijas')
  assert.equal(canImputeOn('Epic', { containers }), false)
  assert.equal(canImputeOn('SOP', { hasSubtasks: true, containers }), true, 'SOP es la excepcion')
  assert.equal(canImputeOn('Desarrollo', { containers }), true)
  assert.equal(canImputeOn('BUG', { hasSubtasks: true, containers }), false, 'BUG con hijas es padre')
  assert.equal(canImputeOn('BUG', { hasSubtasks: false, containers }), true, 'BUG suelto si se imputa')
  assert.equal(canImputeOn('HU Técnica', { hasSubtasks: true, containers }), false)
  assert.equal(canImputeOn('Estructura Sprint', { hasSubtasks: true, containers }), false)

  const HU = {
    id: '1001',
    key: 'FOR-1',
    fields: { summary: 'HU', issuetype: { name: 'HU' }, status: { name: 'DOING', statusCategory: { key: 'indeterminate' } } },
  }
  const SOP = {
    id: '2002',
    key: 'FOR-2',
    fields: { summary: 'SOP', issuetype: { name: 'SOP' }, status: { name: 'DOING', statusCategory: { key: 'indeterminate' } }, subtasks: [{ id: '9', key: 'FOR-9' }] },
  }
  const BUG_PARENT = {
    id: '3003',
    key: 'FOR-3',
    fields: {
      summary: 'BUG con hijas',
      issuetype: { name: 'BUG' },
      status: { name: 'DOING', statusCategory: { key: 'indeterminate' } },
      subtasks: [{ id: '8', key: 'FOR-8' }],
    },
  }
  const stub = await startStub({
    'GET /rest/api/3/myself': { status: 200, body: ME },
    'POST /rest/api/3/search/jql': (ctx) => (
      ctx.body.jql.includes('statusCategory')
        ? { status: 200, body: { issues: [] } }
        : { status: 200, body: { issues: [HU, SOP, BUG_PARENT] } }
    ),
    'GET /worklogs': {
      status: 200,
      body: {
        metadata: { count: 2 },
        results: [
          { issue: { id: 1001 }, author: { accountId: 'acc-me' }, timeSpentSeconds: 1800, startDate: DATE },
          { issue: { id: 2002 }, author: { accountId: 'acc-me' }, timeSpentSeconds: 1800, startDate: DATE },
          { issue: { id: 3003 }, author: { accountId: 'acc-me' }, timeSpentSeconds: 1800, startDate: DATE },
        ],
      },
    },
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
    const tempo = createTempoClient({ token: 'tt', baseUrl: stub.baseUrl })
    const report = await buildDailyReport({
      jira,
      tempo,
      date: DATE,
      containerTypes: ['HU', 'DT', 'Epic', 'SOP'],
    })
    assert.equal(report.rows.find((row) => row.key === 'FOR-1').canImpute, false, 'la HU no se imputa')
    assert.equal(report.rows.find((row) => row.key === 'FOR-2').canImpute, true, 'el SOP si')
    assert.equal(
      report.rows.find((row) => row.key === 'FOR-3').canImpute,
      false,
      'un BUG con subtareas tambien es padre',
    )
  } finally {
    await stub.close()
  }
})

await check('/api/worklogs rechaza imputar en una tarea padre', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bita-'))
  const ledger = createLedger(join(dir, 'ledger.json'))
  const stub = await startStub({
    'GET /rest/api/3/myself': { status: 200, body: ME },
    'GET /rest/api/3/issue/1001': { status: 200, body: { id: '1001', key: 'FOR-1', fields: { issuetype: { name: 'HU' } } } },
    'GET /worklogs': { status: 200, body: { metadata: { count: 0 }, results: [] } },
    'POST /worklogs': { status: 200, body: { tempoWorklogId: 9010 } },
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
    const tempo = createTempoClient({ token: 't', baseUrl: stub.baseUrl })
    const handler = createApiHandler({ services: { jira, tempo, ledger } })

    const res = mockResponse()
    await handler(mockRequest('POST', '/api/worklogs', { issueId: 1001, date: DATE, seconds: 1800 }), res)
    assert.equal(res.statusCode, 409)
    assert.match(JSON.parse(res.body).error, /padre/)
    assert.equal(
      stub.requests.some((request) => request.method === 'POST' && request.path === '/worklogs'),
      false,
      'no se escribe nada en Tempo',
    )
  } finally {
    await stub.close()
  }
})

await check('/api/worklogs deja imputar en un SOP', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bita-'))
  const ledger = createLedger(join(dir, 'ledger.json'))
  const stub = await startStub({
    'GET /rest/api/3/myself': { status: 200, body: ME },
    'GET /rest/api/3/issue/2002': { status: 200, body: { id: '2002', key: 'FOR-2', fields: { issuetype: { name: 'SOP' } } } },
    'GET /worklogs': { status: 200, body: { metadata: { count: 0 }, results: [] } },
    'POST /worklogs': { status: 200, body: { tempoWorklogId: 9011 } },
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
    const tempo = createTempoClient({ token: 't', baseUrl: stub.baseUrl })
    const handler = createApiHandler({ services: { jira, tempo, ledger } })

    const res = mockResponse()
    await handler(mockRequest('POST', '/api/worklogs', { issueId: 2002, date: DATE, seconds: 1800 }), res)
    assert.equal(res.statusCode, 201)
  } finally {
    await stub.close()
  }
})

await check('una tarea en DOING movida hoy ya sugiere tiempo, aunque no la toques', async () => {
  const pad = (n) => String(n).padStart(2, '0')
  const stampFor = (minutesAgo) => {
    const d = new Date(Date.now() - minutesAgo * 60000)
    const off = -d.getTimezoneOffset()
    const abs = Math.abs(off)
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00.000`
      + `${off >= 0 ? '+' : '-'}${pad(Math.floor(abs / 60))}${pad(abs % 60)}`
  }

  const run = async (statusDate) => {
    const ISSUE = {
      id: '1001',
      key: 'FOR-1',
      fields: {
        summary: 'En curso',
        issuetype: { name: 'Desarrollo' },
        status: { name: 'DOING', statusCategory: { key: 'indeterminate' } },
        assignee: { accountId: 'acc-me', displayName: 'Noelia' },
        statuscategorychangedate: statusDate,
      },
    }
    const stub = await startStub({
      'GET /rest/api/3/myself': { status: 200, body: ME },
      'POST /rest/api/3/search/jql': (ctx) => (
        ctx.body.jql.includes('statusCategory') || ctx.body.jql.includes('updatedBy')
          ? { status: 200, body: { issues: ctx.body.jql.includes('updatedBy') ? [] : [ISSUE] } }
          : { status: 200, body: { issues: [] } }
      ),
    })
    try {
      const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
      // Siempre se consulta HOY: la cola de asignadas solo existe para hoy.
      // Lo que varia es cuando entro en DOING.
      const report = await buildDailyReport({ jira, date: TODAY })
      return report.rows.find((row) => row.key === 'FOR-1')
    } finally {
      await stub.close()
    }
  }

  const recent = await run(stampFor(30))
  assert.ok(recent.suggestedSeconds >= 28 * 60, `ventana abierta de ~30 min, fue ${recent.suggestedSeconds}`)
  assert.equal(recent.suggestion.openMinutes >= 29, true)

  const stale = await run(stampFor(3 * 24 * 60))
  assert.ok(stale, 'la tarea sigue en la cola de hoy')
  assert.equal(stale.suggestedSeconds, 0, 'si entro en DOING hace dias no se cuenta')
})

await check('sugerencia: tiempo en estado activo desde el inicio de jornada', async () => {
  const day = '2026-12-01'

  // Cerrada hoy: entro en DOING el dia anterior, se cierra a las 09:23.
  const closed = suggestFromTimeline({
    timeline: [
      { at: '2026-11-30T17:51:00.000+0100', from: 'PENDING', to: 'DOING' },
      { at: `${day}T09:23:00.000+0100`, from: 'DOING', to: 'DONE' },
    ],
    date: day,
    now: `${day}T09:30:00.000+0100`,
    jornadaStart: Date.parse(`${day}T08:00:00`),
  })
  assert.equal(closed.minutes, 83, 'de las 08:00 a las 09:23')
  assert.equal(closed.seconds, 83 * 60)
  assert.equal(closed.state, 'DOING')
  assert.equal(closed.to, `${day}T09:23:00.000+0100`)

  // Abierta: entra en DOING hoy y sigue asi.
  const open = suggestFromTimeline({
    timeline: [
      { at: `${day}T09:09:00.000+0100`, from: 'PENDING', to: 'TO DO' },
      { at: `${day}T09:26:00.000+0100`, from: 'TO DO', to: 'DOING' },
    ],
    date: day,
    now: `${day}T09:40:00.000+0100`,
    jornadaStart: Date.parse(`${day}T08:00:00`),
  })
  assert.equal(open.minutes, 14, 'de 09:26 hasta ahora, no desde el inicio de jornada')
  assert.equal(open.to, '', 'sigue abierta')

  // Sin transiciones hoy: que decida la otra lectura.
  assert.equal(suggestFromTimeline({
    timeline: [{ at: '2026-11-20T10:00:00.000+0100', from: 'TO DO', to: 'DOING' }],
    date: day,
    now: `${day}T10:00:00.000+0100`,
    jornadaStart: Date.parse(`${day}T08:00:00`),
  }), null)

  // Cerrada en un estado que no es activo y sin haber entrado nunca en uno.
  assert.equal(suggestFromTimeline({
    timeline: [{ at: `${day}T09:00:00.000+0100`, from: 'TO DO', to: 'BLOCKED' }],
    date: day,
    now: `${day}T10:00:00.000+0100`,
    jornadaStart: Date.parse(`${day}T08:00:00`),
  }), null)
})

await check('una anotacion puede llevar la clave de la incidencia', async () => {
  assert.deepEqual(parseNote('FOR-3536: el boton no responde'), { issueKey: 'FOR-3536', text: 'el boton no responde' })
  assert.deepEqual(parseNote('for-3536 - el boton'), { issueKey: 'FOR-3536', text: 'el boton' })
  assert.deepEqual(parseNote('revisar el listado'), { issueKey: '', text: 'revisar el listado' })
  assert.deepEqual(parseNote('FOR-1234'), { issueKey: '', text: 'FOR-1234' }, 'sin texto detras no es clave')
  assert.equal(parseNote('   '), null)

  assert.equal(normalizeKey('for-1234'), 'FOR-1234')
  assert.equal(normalizeKey('no-es-clave'), '')
  assert.equal(normalizeKey(''), '')
})

await check('la incidencia activa evita repetir la clave', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bita-'))
  const file = join(dir, 'notes.json')
  const notes = createNotes(file)

  const inherited = notes.add('el boton no responde', 'for-3536')
  assert.equal(inherited.issueKey, 'FOR-3536', 'la clave activa se aplica sola')
  assert.equal(inherited.text, 'el boton no responde')

  const explicit = notes.add('FOR-1111: otra cosa', 'FOR-3536')
  assert.equal(explicit.issueKey, 'FOR-1111', 'la clave escrita manda sobre la activa')
  assert.equal(explicit.text, 'otra cosa')

  const loose = notes.add('nota suelta', 'no-es-clave')
  assert.equal(loose.issueKey, '', 'una clave invalida no se guarda')

  const handler = createApiHandler({ services: { notes } })
  const created = mockResponse()
  await handler(mockRequest('POST', '/api/notes', { text: 'desde la api', issueKey: 'for-999' }), created)
  assert.equal(created.statusCode, 201)
  assert.equal(JSON.parse(created.body).note.issueKey, 'FOR-999')
})

await check('las anotaciones se crean, se editan y se borran', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bita-'))
  const file = join(dir, 'notes.json')
  const notes = createNotes(file)
  const handler = createApiHandler({ services: { notes } })

  const empty = mockResponse()
  await handler(mockRequest('GET', '/api/notes'), empty)
  assert.deepEqual(JSON.parse(empty.body).notes, [])

  const created = mockResponse()
  await handler(mockRequest('POST', '/api/notes', { text: '  FOR-3536: el   boton no responde ' }), created)
  assert.equal(created.statusCode, 201)
  const note = JSON.parse(created.body).note
  assert.equal(note.issueKey, 'FOR-3536', 'la clave sale del propio texto')
  assert.equal(note.text, 'el boton no responde')

  const plain = mockResponse()
  await handler(mockRequest('POST', '/api/notes', { text: 'revisar el listado' }), plain)
  assert.equal(JSON.parse(plain.body).note.issueKey, '')

  const blank = mockResponse()
  await handler(mockRequest('POST', '/api/notes', { text: '   ' }), blank)
  assert.equal(blank.statusCode, 400)

  const edited = mockResponse()
  await handler(mockRequest('PATCH', `/api/notes/${note.id}`, { text: 'FOR-3537: otra cosa' }), edited)
  assert.equal(JSON.parse(edited.body).note.issueKey, 'FOR-3537')

  const missing = mockResponse()
  await handler(mockRequest('DELETE', '/api/notes/no-existe'), missing)
  assert.equal(missing.statusCode, 404)

  const removed = mockResponse()
  await handler(mockRequest('DELETE', `/api/notes/${note.id}`), removed)
  assert.equal(removed.statusCode, 200)
  assert.equal(createNotes(file).list().length, 1, 'persiste en disco')
})

await check('exporta las anotaciones a un .docx valido', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bita-'))
  const notes = createNotes(join(dir, 'notes.json'))
  notes.add('FOR-1: primera')
  notes.add('segunda suelta con & y <raro>')
  const handler = createApiHandler({ services: { notes } })

  const res = mockResponse()
  await handler(mockRequest('GET', '/api/notes/export'), res)

  assert.equal(res.statusCode, 200)
  assert.match(res.headers['content-type'], /wordprocessingml\.document/)
  assert.match(res.headers['content-disposition'], /anotaciones-\d{4}-\d{2}-\d{2}\.docx/)

  const buffer = Buffer.isBuffer(res.body) ? res.body : Buffer.from(String(res.body))
  assert.equal(buffer.subarray(0, 4).toString('hex'), '504b0304', 'firma de ZIP')
  const xml = buffer.toString('utf8')
  assert.match(xml, /word\/document\.xml/, 'la parte del documento va dentro')
  assert.match(xml, /primera/, 'las entradas van sin comprimir')
  assert.match(xml, /segunda suelta/)
  assert.match(xml, /&amp;/, 'el texto se escapa para el XML')
  assert.match(xml, /&lt;raro&gt;/)
  assert.match(xml, /FOR-1/, 'el grupo lleva la clave como encabezado')
  assert.match(xml, /Sin incidencia/, 'las notas sin clave van a su propio grupo')
  assert.match(xml, />1\. */, 'las entradas van numeradas')
  assert.doesNotMatch(xml, /\d{2}\/\d{2}\/\d{4}/, 'el documento no lleva fecha')
})

await check('solo se avisa de lo que no se habia visto', async () => {
  const seen = new Set()

  assert.deepEqual(
    pickFresh(seen, [{ id: 'a' }, { id: 'b' }], { first: true }),
    [],
    'el primer sondeo siembra sin disparar avisos',
  )
  assert.deepEqual([...seen], ['a', 'b'])

  assert.deepEqual(pickFresh(seen, [{ id: 'a' }, { id: 'b' }]), [], 'lo ya visto no repite')
  assert.deepEqual(
    pickFresh(seen, [{ id: 'a' }, { id: 'b' }, { id: 'c' }]),
    [{ id: 'c' }],
    'solo el que acaba de llegar',
  )
  assert.deepEqual(pickFresh(seen, []), [])
})

await check('en un dia pasado la cola abierta se acota a lo que ya existia', async () => {
  let assignedJql = ''
  const CREATED_TODAY = {
    id: '1001',
    key: 'FOR-1',
    fields: {
      summary: 'Creada hoy',
      issuetype: { name: 'Desarrollo' },
      status: { name: 'DOING', statusCategory: { key: 'indeterminate' } },
      assignee: { accountId: 'acc-me', displayName: 'Noelia' },
    },
  }
  const ALREADY_THERE = {
    id: '2002',
    key: 'FOR-2',
    fields: {
      summary: 'En curso desde antes',
      issuetype: { name: 'Desarrollo' },
      status: { name: 'DOING', statusCategory: { key: 'indeterminate' } },
      assignee: { accountId: 'acc-me', displayName: 'Noelia' },
    },
  }
  const stub = await startStub({
    'GET /rest/api/3/myself': { status: 200, body: ME },
    'POST /rest/api/3/search/jql': (ctx) => {
      const jql = ctx.body.jql
      if (jql.includes('statusCategory')) {
        assignedJql = jql
        // Como haria Jira: si se acota por creacion, la de hoy no entra.
        return { status: 200, body: { issues: jql.includes('created <=') ? [ALREADY_THERE] : [CREATED_TODAY] } }
      }
      return { status: 200, body: { issues: [] } }
    },
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })

    const past = await buildDailyReport({ jira, date: DATE })
    assert.equal(past.isToday, false)
    assert.match(assignedJql, /created <= "2026\/11\/27"/, 'se acota a esa fecha')
    assert.deepEqual(past.rows.map((row) => row.key), ['FOR-2'], 'solo la que ya existia')
    assert.equal(isInProgress(past.rows[0]), true, 'cuenta como en curso para imputar')

    const today = await buildDailyReport({ jira, date: TODAY })
    assert.equal(today.isToday, true)
    assert.doesNotMatch(assignedJql, /created <=/, 'hoy no se acota')
    assert.deepEqual(today.rows.map((row) => row.key), ['FOR-1'])
  } finally {
    await stub.close()
  }
})

await check('edita el worklog aunque el token no pueda fijar facturacion', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bita-'))
  const ledger = createLedger(join(dir, 'ledger.json'))
  const calls = []
  const stub = await startStub({
    'GET /rest/api/3/myself': { status: 200, body: ME },
    'GET /worklogs/9003': {
      status: 200,
      body: {
        tempoWorklogId: 9003,
        startDate: DATE,
        startTime: '09:00:00',
        timeSpentSeconds: 3600,
        billableSeconds: 3600,
        description: 'antes',
      },
    },
    'PUT /worklogs/9003': (ctx) => {
      calls.push(ctx.body)
      if ('billableSeconds' in ctx.body) {
        return {
          status: 403,
          body: { errors: [{ message: 'El usuario no tiene permiso para establecer horas facturables en el espacio de destino' }] },
        }
      }
      return { status: 200, body: { ...ctx.body, tempoWorklogId: 9003 } }
    },
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
    const tempo = createTempoClient({ token: 't', baseUrl: stub.baseUrl })
    const handler = createApiHandler({ services: { jira, tempo, ledger } })

    const res = mockResponse()
    await handler(mockRequest('PUT', '/api/worklogs/9003', { seconds: 1800, description: 'después' }), res)
    assert.equal(res.statusCode, 200, JSON.parse(res.body).error ?? '')
    assert.equal(calls.length, 2, 'reintenta una sola vez')
    assert.equal(calls[0].billableSeconds, 3600, 'el primer intento conserva la facturacion')
    assert.equal('billableSeconds' in calls[1], false, 'el reintento no la manda')
    assert.equal(calls[1].timeSpentSeconds, 1800, 'las horas si se guardan')
    assert.equal(calls[1].description, 'después')
  } finally {
    await stub.close()
  }
})

await check('conserva los atributos cuando Tempo los devuelve anidados', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bita-'))
  const ledger = createLedger(join(dir, 'ledger.json'))
  const calls = []
  const stub = await startStub({
    'GET /rest/api/3/myself': { status: 200, body: ME },
    'GET /worklogs/9004': {
      status: 200,
      body: {
        tempoWorklogId: 9004,
        startDate: DATE,
        startTime: '08:30:00',
        timeSpentSeconds: 3600,
        billableSeconds: 3600,
        description: 'antes',
        attributes: { self: 'https://api.eu.tempo.io/4/worklogs/9004/work-attribute-values', values: [{ key: '_Horasfacturadas_', value: '2' }] },
      },
    },
    'PUT /worklogs/9004': (ctx) => {
      calls.push(ctx.body)
      return { status: 200, body: { ...ctx.body, tempoWorklogId: 9004 } }
    },
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
    const tempo = createTempoClient({ token: 't', baseUrl: stub.baseUrl })
    const handler = createApiHandler({ services: { jira, tempo, ledger } })

    const res = mockResponse()
    await handler(mockRequest('PUT', '/api/worklogs/9004', { seconds: 1800 }), res)
    assert.equal(res.statusCode, 200)
    assert.deepEqual(calls[0].attributes, [{ key: '_Horasfacturadas_', value: '2' }], 'no se pierden los valores')
  } finally {
    await stub.close()
  }
})

await check('la Daily del sprint en curso se fija arriba', async () => {
  const STRUCTURE_FUTURE = {
    id: '900',
    key: 'FOR-90',
    fields: { summary: 'Sprint 10.0', issuetype: { name: 'Estructura Sprint' }, status: { name: 'PENDING', statusCategory: { key: 'new' } } },
  }
  const STRUCTURE_ACTIVE = {
    id: '909',
    key: 'FOR-9',
    fields: { summary: 'Sprint 9.10', issuetype: { name: 'Estructura Sprint' }, status: { name: 'DOING', statusCategory: { key: 'indeterminate' } } },
  }
  const DAILY = {
    id: '1010',
    key: 'FOR-10',
    fields: {
      summary: 'Daily Sprint 9.10',
      issuetype: { name: 'Daily' },
      status: { name: 'DOING', statusCategory: { key: 'indeterminate' } },
      parent: { key: 'FOR-9' },
    },
  }
  const TOUCHED = {
    id: '1001',
    key: 'FOR-1',
    fields: {
      summary: 'Tocada hoy',
      issuetype: { name: 'Desarrollo' },
      status: { name: 'DOING', statusCategory: { key: 'indeterminate' } },
      assignee: { accountId: 'acc-me', displayName: 'Noelia' },
    },
  }
  const stub = await startStub({
    'GET /rest/api/3/myself': { status: 200, body: ME },
    'POST /rest/api/3/search/jql': (ctx) => {
      const jql = ctx.body.jql
      if (jql.includes('Estructura Sprint')) return { status: 200, body: { issues: [STRUCTURE_FUTURE, STRUCTURE_ACTIVE] } }
      if (jql.includes('issuetype = "Daily"')) {
        return { status: 200, body: { issues: jql.includes('parent = FOR-9') ? [DAILY] : [] } }
      }
      if (jql.includes('updatedBy')) return { status: 200, body: { issues: [TOUCHED] } }
      if (jql.includes('statusCategory')) return { status: 200, body: { issues: [] } }
      return { status: 200, body: { issues: [] } }
    },
  })
  try {
    const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
    const report = await buildDailyReport({ jira, date: TODAY })

    assert.equal(report.rows[0].key, 'FOR-10', 'la Daily va la primera aunque no sea suya')
    assert.equal(report.rows[0].pinned, true)
    assert.equal(report.rows[1].key, 'FOR-1', 'el resto mantiene su orden')
    assert.equal(report.rows[1].pinned, false)
  } finally {
    await stub.close()
  }
})

await check('un BUG reparte el analisis a su hijo, y sin AT/AF cae al DES', async () => {
  const AT = { id: '11', key: 'FOR-11', fields: { summary: '(AT BUG) algo', issuetype: { name: 'Análisis' }, status: { name: 'DONE' }, parent: { key: 'FOR-9' } } }
  const DES = { id: '12', key: 'FOR-12', fields: { summary: '(DES BUG) algo', issuetype: { name: 'Desarrollo' }, status: { name: 'DOING' }, parent: { key: 'FOR-9' } } }
  const BUG = {
    id: '900',
    key: 'FOR-9',
    fields: { summary: '(Citación) bug', issuetype: { name: 'BUG' }, status: { name: 'DOING', statusCategory: { key: 'indeterminate' } } },
  }

  const run = async ({ children, fieldId }) => {
    const stub = await startStub({
      'GET /rest/api/3/myself': { status: 200, body: ME },
      'GET /rest/api/3/field': {
        status: 200,
        body: [
          { id: 'customfield_10251', name: 'Análisis Técnico', custom: true, schema: { type: 'string' } },
          { id: 'customfield_10250', name: 'Análisis Funcional', custom: true, schema: { type: 'string' } },
          { id: 'customfield_10218', name: 'PreAnálisis', custom: true, schema: { type: 'string' } },
        ],
      },
      'POST /rest/api/3/search/jql': (ctx) => {
        const jql = ctx.body.jql
        if (jql.includes('updatedBy')) return { status: 200, body: { issues: [BUG] } }
        if (jql.includes('parent in (')) return { status: 200, body: { issues: children } }
        return { status: 200, body: { issues: [] } }
      },
      'GET /rest/api/3/issue/FOR-9/changelog': {
        status: 200,
        body: {
          startAt: 0,
          maxResults: 100,
          total: 1,
          values: [{
            id: 'c1',
            author: { accountId: 'acc-me' },
            created: `${DATE}T10:00:00.000+0100`,
            items: [{ field: 'x', fieldId, fieldtype: 'custom' }],
          }],
        },
      },
      'GET /rest/api/3/issue/FOR-9/comment': { status: 200, body: { startAt: 0, maxResults: 100, total: 0, comments: [] } },
    })
    try {
      const jira = createJiraClient({ baseUrl: stub.baseUrl, email: '', token: 't' })
      const report = await buildDailyReport({ jira, date: DATE })
      return report.rows
    } finally {
      await stub.close()
    }
  }

  const tecnico = await run({ children: [AT, DES], fieldId: 'customfield_10251' })
  assert.equal(tecnico.find((row) => row.key === 'FOR-11')?.touchedViaParent?.label, 'AT', 'AT al hijo AT')

  const funcionalSinAF = await run({ children: [AT, DES], fieldId: 'customfield_10250' })
  assert.equal(funcionalSinAF.find((row) => row.key === 'FOR-12')?.touchedViaParent?.label, 'DES', 'sin AF cae al DES')

  const triage = await run({ children: [AT, DES], fieldId: 'customfield_10218' })
  assert.equal(triage.find((row) => row.key === 'FOR-11')?.touchedViaParent?.label, 'AT', 'el triaje usa el analisis que haya')

  const triageSinNada = await run({ children: [DES], fieldId: 'customfield_10218' })
  assert.equal(triageSinNada.find((row) => row.key === 'FOR-12')?.touchedViaParent?.label, 'DES', 'sin analisis, al DES')

  // El BUG sigue visible: no es contenedor, no se esconde.
  assert.equal(triageSinNada.some((row) => row.key === 'FOR-9'), true)
})

await check('las flechas de fecha mueven un dia sin desfases', async () => {
  assert.equal(shiftLocalDate('2026-12-01', -1), '2026-11-30')
  assert.equal(shiftLocalDate('2026-12-31', 1), '2027-01-01', 'cruza el año')
  assert.equal(shiftLocalDate('2026-01-01', -1), '2025-12-31')
  assert.equal(shiftLocalDate('2026-03-29', 1), '2026-03-30', 'cambio de hora en marzo')
  assert.equal(shiftLocalDate('2026-10-25', 1), '2026-10-26', 'cambio de hora en octubre')
  assert.equal(shiftLocalDate('2026-12-01', 0), '2026-12-01')
})

await check('una tarea suya en DOING cuenta como en curso', async () => {
  assert.equal(isInProgress({ assigned: true, status: 'DOING' }), true)
  assert.equal(isInProgress({ assigned: true, status: 'In Progress' }), true)
  assert.equal(isInProgress({ assigned: true, status: 'TO DO' }), false, 'sin empezar no')
  assert.equal(isInProgress({ assigned: true, status: 'BLOCKED' }), false)
  assert.equal(isInProgress({ assigned: true, status: 'DONE' }), false)
  assert.equal(isInProgress({ assigned: false, status: 'DOING' }), false, 'de otro no')
})

await check('una tarea subida a mano sugiere desde el inicio de jornada', async () => {
  const now = new Date('2026-12-04T14:36:00')
  assert.equal(
    elapsedSinceWorkdayStart({ startTime: '08:00', date: '2026-12-04', now }),
    6 * 3600 + 36 * 60,
    'de 08:00 a 14:36',
  )
  assert.equal(elapsedSinceWorkdayStart({ startTime: '16:00', date: '2026-12-04', now }), 0, 'antes de empezar no hay nada')
  assert.equal(elapsedSinceWorkdayStart({ startTime: '08:00', date: '', now }), 0)
})

await check('la nota de una tarea se guarda, se cambia y se borra', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bita-'))
  const file = join(dir, 'task-notes.json')
  const taskNotes = createTaskNotes(file)

  assert.deepEqual(taskNotes.list(), {})

  const note = taskNotes.set('for-2722', '  Aquí creo que van 1h15m  ')
  assert.equal(note.key, 'FOR-2722', 'la clave se normaliza a mayusculas')
  assert.equal(note.text, 'Aquí creo que van 1h15m', 'se recortan los espacios')
  assert.match(note.updatedAt, /^\d{4}-\d{2}-\d{2}T/)

  assert.equal(createTaskNotes(file).list()['FOR-2722'].text, 'Aquí creo que van 1h15m', 'persiste en disco')

  assert.equal(taskNotes.set('FOR-2722', '   '), null, 'vacio borra')
  assert.deepEqual(taskNotes.list(), {})
  assert.throws(() => taskNotes.set('', 'algo'), 'sin clave no vale')

  const handler = createApiHandler({ services: { taskNotes } })
  const empty = mockResponse()
  await handler(mockRequest('GET', '/api/task-notes'), empty)
  assert.deepEqual(JSON.parse(empty.body).notes, {})

  const saved = mockResponse()
  await handler(mockRequest('PUT', '/api/task-notes/FOR-9', { text: 'revisar esto' }), saved)
  assert.equal(saved.statusCode, 200)
  assert.equal(JSON.parse(saved.body).note.text, 'revisar esto')

  const read = mockResponse()
  await handler(mockRequest('GET', '/api/task-notes'), read)
  assert.equal(JSON.parse(read.body).notes['FOR-9'].text, 'revisar esto')
})

const failed = results.filter((result) => !result.ok)
for (const result of results) {
  console.log(`${result.ok ? 'PASS' : 'FAIL'} ${result.name}${result.ok ? '' : ` => ${result.message}`}`)
}
console.log(`\n${results.length - failed.length}/${results.length} comprobaciones OK`)
process.exit(failed.length ? 1 : 0)
