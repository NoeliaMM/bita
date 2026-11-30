/**
 * Tiempo sugerido a partir de los cambios de estado del dia.
 *
 * Cada entrada de `events` es una accion del usuario sobre la incidencia, con
 * su hora. Entre dos acciones el usuario estaba trabajando en esa incidencia,
 * salvo que el hueco sea tan grande que lo mas probable es que estuviera en
 * otra cosa: por eso cada hueco se recorta a `maxGapMinutes`.
 *
 * Si la incidencia es del usuario, sigue en un estado activo y el informe es
 * del dia en curso, el ultimo cambio queda abierto: se cuenta hasta `now`.
 * Una tarea en DOING desde las 13:37 lleva abierta ese rato.
 *
 * Solo mira lo que paso en la propia incidencia. No compara con otras tareas
 * ni con historicos: no hay dos tareas iguales.
 *
 * Es una pista de lectura, nunca un valor que se impute solo.
 */

/** Tope por hueco: mas de esto se considera tiempo en otra cosa. */
export const SUGGESTION_MAX_GAP_MINUTES = 45

/** Estados en los que se considera que la tarea esta en curso. */
const ACTIVE_STATUS = /DOING|IN[ _-]?PROGRESS|EN CURSO/i

/** Tope de la ventana abierta cuando no se conoce la jornada del dia. */
export const SUGGESTION_MAX_OPEN_MINUTES = 480

export function isActiveStatus(status) {
  return ACTIVE_STATUS.test(String(status ?? ''))
}

const time = (value) => (typeof value === 'string' ? Date.parse(value) : NaN)

/**
 * @param activity  resultado de `getIssueActivity` (usa `events`)
 * @param options.now             instante ISO hasta el que cuenta la ventana abierta
 * @param options.open            la incidencia es del usuario y sigue activa
 * @param options.maxOpenMinutes  tope de la ventana abierta
 */
export function suggestFromActivity(activity, {
  maxGapMinutes = SUGGESTION_MAX_GAP_MINUTES,
  now = null,
  open = false,
  maxOpenMinutes = SUGGESTION_MAX_OPEN_MINUTES,
} = {}) {
  const events = [...(activity?.events ?? [])]
    .filter((event) => Number.isFinite(time(event.at)))
    .sort((a, b) => time(a.at) - time(b.at))

  const result = { seconds: 0, gaps: [], capped: false, single: false, openSeconds: 0 }

  if (events.length === 0) return result
  result.single = events.length === 1

  for (let index = 1; index < events.length; index += 1) {
    const previous = events[index - 1]
    const current = events[index]
    const minutes = (time(current.at) - time(previous.at)) / 60000
    if (!(minutes > 0)) continue
    const counted = Math.min(minutes, maxGapMinutes)
    if (counted < minutes) result.capped = true
    result.seconds += counted * 60
    result.gaps.push({
      from: previous.at,
      to: current.at,
      minutes: Math.round(minutes),
      counted: Math.round(counted),
    })
  }

  if (open && Number.isFinite(time(now))) {
    const anchor = events.at(-1).at
    const minutes = (time(now) - time(anchor)) / 60000
    if (minutes > 0) {
      const counted = Math.min(minutes, maxOpenMinutes)
      if (counted < minutes) result.capped = true
      result.openFrom = anchor
      result.openMinutes = Math.round(minutes)
      result.openSeconds = Math.round(counted * 60)
      result.seconds += result.openSeconds
    }
  }

  result.seconds = Math.round(result.seconds)
  return result
}
