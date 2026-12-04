/**
 * Devuelve la fecha en formato YYYY-MM-DD usando la zona horaria local.
 * `toISOString()` no sirve aquí: devuelve la fecha en UTC y provoca
 * desfases de un día en zonas con offset positivo.
 */
export function localDateString(date = new Date()) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** Desplaza una fecha YYYY-MM-DD un numero de dias, sin lios de zona horaria. */
export function shiftDate(date, deltaDays) {
  const base = new Date(`${date}T12:00:00`)
  base.setDate(base.getDate() + deltaDays)
  return localDateString(base)
}
