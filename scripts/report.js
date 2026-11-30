import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createJiraClient } from '../server/jira.js'
import { createTempoClient } from '../server/tempo.js'
import { buildDailyReport, formatDuration } from '../server/report.js'
import { originLabel } from '../src/lib/activityView.js'
import { localDateString } from '../src/lib/dates.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function loadEnv() {
  const file = resolve(ROOT, '.env')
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

function parseArgs(argv) {
  const options = { date: localDateString(), json: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--json') {
      options.json = true
      continue
    }
    if (arg === '--date' || arg.startsWith('--date=')) {
      const value = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : argv[index + 1]
      if (!arg.includes('=')) index += 1
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value ?? ''))) {
        throw new Error('--date debe tener formato YYYY-MM-DD')
      }
      options.date = value
    }
  }
  return options
}

function fit(text, width) {
  const value = String(text ?? '')
  return value.length > width ? `${value.slice(0, width - 1)}…` : value.padEnd(width)
}

function printTable(report) {
  const headers = ['CLAVE', 'INCIDENCIA', 'ESTADO', 'HOY', 'TOTAL', 'ORIGEN', 'QUE HICISTE']
  const rows = report.rows.map((row) => [
    row.key,
    row.summary,
    row.status,
    row.mySeconds ? formatDuration(row.mySeconds) : '—',
    row.totalSeconds ? formatDuration(row.totalSeconds) : '—',
    originLabel(row),
    row.activityLabel || '—',
  ])
  const widths = headers.map((header, index) =>
    Math.min(52, Math.max(header.length, ...rows.map((row) => String(row[index]).length))),
  )
  console.log(headers.map((header, index) => fit(header, widths[index])).join('  '))
  console.log(widths.map((width) => '─'.repeat(width)).join('  '))
  for (const row of rows) {
    console.log(row.map((cell, index) => fit(cell, widths[index])).join('  '))
  }
}

async function main() {
  loadEnv()
  const options = parseArgs(process.argv.slice(2))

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

  const report = await buildDailyReport({ jira, tempo, date: options.date })

  if (options.json) {
    console.log(JSON.stringify(report, null, 2))
    return
  }

  console.log(`Bita · Informe del ${report.date} · ${report.user.displayName}`)
  console.log(`Consulta: ${report.jql}`)
  if (!report.precise) {
    console.log('Aviso: esta instancia no acepta updatedBy(); se usa assignee + updated, que puede incluir cambios de otras personas.')
  }
  const summary = [
    `${report.totals.touched} incidencias tocadas`,
    `${report.totals.loggedIssues} con tiempo`,
    `${formatDuration(report.totals.mySeconds)} registrados por ti`,
  ]
  console.log(summary.join(' · '))
  if (report.excludedContainers > 0) {
    console.log(`Se ocultan ${report.excludedContainers} tareas padre (${report.containerTypes.join(', ')}) sin tiempo registrado.`)
  }
  if (report.timeSource !== 'tempo') {
    console.log('')
    console.log('Sin TEMPO_API_TOKEN no hay columna de tiempo: Tempo firma sus worklogs en Jira con su cuenta de servicio,')
    console.log('asi que el autor real solo se conoce consultando la API de Tempo.')
  }
  console.log('')

  if (!report.rows.length) {
    console.log('Sin actividad para esa fecha.')
    return
  }
  printTable(report)
}

main().catch((error) => {
  console.error(`Error: ${error.message}`)
  process.exit(1)
})
