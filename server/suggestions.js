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
  openFrom = '',

  maxOpenMinutes = SUGGESTION_MAX_OPEN_MINUTES,
} = {}) {
  const events = [...(activity?.events ?? [])]
    .filter((event) => Number.isFinite(time(event.at)))
    .sort((a, b) => time(a.at) - time(b.at))

  const result = { seconds: 0, gaps: [], capped: false, single: false, openSeconds: 0 }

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

  const anchor = Number.isFinite(time(openFrom)) ? openFrom : events.at(-1)?.at
  if (open && Number.isFinite(time(now)) && Number.isFinite(time(anchor))) {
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

/**
 * Tiempo que la incidencia estuvo en un estado activo hoy.
 *
 * Es la lectura que sirve cuando la tarea se cierra: si entro en DOING el dia
 * anterior y hoy pasa a DONE a las 09:23, el tramo es desde el inicio de la
 * jornada (nunca antes) hasta ese momento. Si sigue activa, hasta ahora.
 *
 * Devuelve null cuando hoy no hubo ninguna transicion de estado: entonces
 * decide la otra lectura (huecos entre acciones).
 */
export function suggestFromTimeline({ timeline, date, now, jornadaStart, maxMinutes = 480 }) {
  const transitions = (timeline ?? [])
    .filter((entry) => Number.isFinite(Date.parse(entry?.at)))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))

  const today = transitions.filter((entry) => String(entry.at).slice(0, 10) === date)
  if (today.length === 0) return null

  const last = today.at(-1)
  const lastAt = Date.parse(last.at)

  // Entrada mas reciente en un estado activo, hasta el ultimo cambio de hoy.
  const entry = [...transitions]
    .reverse()
    .find((item) => Date.parse(item.at) <= lastAt && isActiveStatus(item.to))
  if (!entry) return null

  const startMs = Math.max(Number(jornadaStart) || 0, Date.parse(entry.at))
  const endMs = isActiveStatus(last.to) && Number.isFinite(Date.parse(now))
    ? Date.parse(now)
    : lastAt
  const minutes = (endMs - startMs) / 60000
  if (!(minutes > 0)) return null

  return {
    seconds: Math.round(Math.min(minutes, maxMinutes) * 60),
    state: entry.to,
    from: entry.at,
    to: isActiveStatus(last.to) ? '' : last.at,
    minutes: Math.round(minutes),
    capped: minutes > maxMinutes,
  }
}
