export const formatDuration = (seconds) => {
  const minutes = Math.round(Number(seconds || 0) / 60)
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`
}

export const workedToday = (row) => Boolean(row.touched || row.logged)

export const isOpenAssigned = (row) => Boolean(row.assigned) && row.statusCategory !== 'done'

export function originLabel(row) {
  if (row.logged) return 'Registrada'
  if (row.touched) return 'Tocada'
  if (row.assigned) return 'Asignada'
  return '—'
}
