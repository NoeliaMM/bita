/**
 * Avisos de asignacion: incidencias que un companero te ha puesto a ti.
 *
 * Jira no tiene filtro "asignada por", asi que el prefiltr basta con las
 * asignadas que se movieron hace poco (asignar actualiza la incidencia) y la
 * certeza sale del changelog: entrada de `assignee` con `to` = tu cuenta y
 * autor distinto de ti.
 *
 * Sin estado de leido a proposito: "nueva" significa "asignada en las ultimas
 * horas". Se apaga solo, y no hace falta un boton que marcar.
 */

export const ASSIGNMENT_WINDOW_HOURS = 48
export const ASSIGNMENT_SCAN_DAYS = 2
export const ASSIGNMENT_MAX_CANDIDATES = 20

export async function buildAssignments({
  jira,
  accountId,
  days = ASSIGNMENT_SCAN_DAYS,
  windowHours = ASSIGNMENT_WINDOW_HOURS,
  now = new Date(),
}) {
  const found = await jira.findRecentAssignments({ days })
  const since = now.getTime() - windowHours * 60 * 60 * 1000
  const assignments = []

  for (const issue of (found.issues ?? []).slice(0, ASSIGNMENT_MAX_CANDIDATES)) {
    let change = null
    try {
      change = await jira.getAssignmentChange(issue.key, accountId)
    } catch {
      change = null
    }
    if (!change) continue
    const at = Date.parse(change.at)
    if (!Number.isFinite(at) || at < since) continue
    assignments.push({
      id: String(issue.id),
      key: issue.key,
      summary: issue.fields?.summary ?? '',
      status: issue.fields?.status?.name ?? '',
      sprint: jira.sprintOf?.(issue) ?? null,
      at: change.at,
      from: change.from,
      by: change.by,
    })
  }

  assignments.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  return { assignments, jql: found.jql, failed: Boolean(found.failed), windowHours }
}
