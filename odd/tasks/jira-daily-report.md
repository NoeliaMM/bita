# Jira daily report (read-only)

Objective: `npm run report` prints the issues the user touched today plus the hours already logged in Tempo, so they can be copied into the timesheet by hand.
Delivery: single slice, read-only, no writes to Jira or Tempo.
Test runner: `npm run check:report` (node + assert, no dependencies).

## Specs

- **S1** — "me de un informe de las actividades con las que he interactuado". Fuente: `issue in updatedBy("<accountId>", "YYYY/MM/DD")`. `updatedBy()` no acepta `currentUser()`: solo un usuario literal. Fallback si la instancia lo rechaza: `assignee = currentUser() AND updated >= fecha`, avisando en la salida.
- **S2** — "el tiempo para poder registrarlo en tempo". Fuente: Tempo Timesheets API v4 (`GET /worklogs?from=&to=&authorAccountId=`). **No** la API de Jira: Tempo firma sus worklogs con su cuenta de servicio, así que el autor real no está en Jira.
- **S3** — "quita el slice 3, no quiero escribir en tempo": ninguna llamada POST/PUT/DELETE a Jira ni a Tempo. La única escritura del proceso es stdout.
- **S4** — "con tener solo el resumen de los tiempos me vale": tiempo por incidencia, total del día y filas para incidencias con horas pero sin actividad ese día.
- **S5** — Credenciales fuera del frontend: `.env` leído solo por el proceso Node; `VITE_*` prohibido; el token nunca se imprime.
- **S6** — Sin dependencias nuevas. `node:http`, `fetch` nativo y `node:assert` únicamente.
- **S7** — Fecha objetivo en local, formato YYYY-MM-DD, reutilizando `src/lib/dates.js`. Acepta `--date YYYY-MM-DD` para otro día.
- **S8** — "que se me muestren las actividades que tengo asignadas y en las que he trabajado en el dia, sin necesidad de yo añadirlas". La UI deja de tener alta manual: Dashboard y Mi actividad se alimentan de Jira. El informe fusiona tres hechos por incidencia: `touched` (updatedBy), `logged` (Tempo) y `assigned` (`assignee = currentUser() AND statusCategory != Done`).
- **S9** — "no quiero que saque las tareas padres, solo las que realmente se llevan el tiempo, es decir AT, AF, DES..."". Se ocultan los tipos de agrupación (`HU`, `DT`, `Epic`) **salvo que tengan horas registradas**: un padre con tiempo sí se muestra. Lista configurable en `JIRA_CONTAINER_TYPES`.
- **S10** — "se podria imputar desde mi jiratime ya en tempo?"". Sí: diálogo **Imputar** por fila en Mi actividad. El servidor comprueba duplicados (409 + confirmación), crea el worklog vía `POST /4/worklogs` y anota el `tempoWorklogId` en `data/worklogs-log.json`. Solo se pueden borrar los worklogs de ese registro (`403` para el resto).
- **S11** — "un panel donde definir el tiempo de trabajo por día y en algun lugar ver si he imputado el tiempo suficiente". Jornada por día de la semana en **Configuración** (`data/settings.json`), progreso en el Dashboard y en Mi actividad, y `target` en la respuesta del informe (`0` = día no laborable).
- **S12** — Afinar el criterio de "tocada": `updatedBy` sigue siendo el prefiltro, y cada incidencia candidata se enriquece leyendo `changelog` y `comment`, filtrando por autor y día, para desglosar transiciones, comentarios, worklogs y ediciones de campos. El tipo de incidencia no se muestra: ya va en el título.
- **S13** — "añade otra pantalla donde aparezcan las tareas donde me mencionen, que esté escuchando y cuando entre alguna mencion nueva salte un aviso en la pantalla". Pantalla `/menciones`, sondeo cada 60 s desde el layout y aviso emergente; el filtro real es el nodo `mention` del ADF, no el texto del comentario.
- **S14** — "debajo del icono de imputar tiempo, añade un tiempo sugerido segun las acciones que haya realizado en la tarea, tiempo entre cambios de transcion", corregido después con: "no me puedo basar en otras tareas, no tienen nada que ver. Quiero hacer una lectura mas real de los cmbios de estado por ejemplo". Regla: suma de los huecos entre los cambios propios del día en esa incidencia, cada hueco recortado a 45 min. Solo se lee la propia incidencia: nada de históricos ni de otras tareas. Si la incidencia es suya, sigue en `DOING` y el informe es de hoy, el último cambio queda abierto y se cuenta hasta ahora (recortado a la jornada del día). Sin cambios hoy no hay sugerencia. Es una pista de lectura, nunca un valor que se impute solo.
- **S15** — "Me gusta la 4" (de una lista de ideas de productividad): lista local de pendientes que no son tickets, con casillas, fuera de Jira y de Tempo. Crear, marcar hecho, devolver a pendiente y borrar. Persistencia en `data/tasks.json`.
- **S23** — "añade que se pueda añadir un tooltip a las tareas para dejar alguna nota. Por ejemplo, en daily hoy creo que debería imputar 1h15m pero no sé si va todo el tiempo aquí". Nota libre **por incidencia** (no por día), una sola, visible como tooltip y editable desde un icono en la fila.
- **S22** — "con los bugs tienes que hacer lo mismo que con las HU, si tiene tarea de AT o AF que me salga vía AT o AF y si no tiene esas tareas me tiene que salir en la tarea de DES del bug. En vía AF o AT si no hay AF debería salir también si he modificado en la pestaña de Triage". Extiende el enlace padre→hijo a los `BUG` y añade `PreAnálisis` (`customfield_10218`) al mapeo, con respaldo al hijo `DES` cuando no hay análisis.
- **S21** — "Me gustaría que la tarea Daily del Sprint actual siempre se mostrase en Actividad puedes fijarla al principio del listado siempre (aunque haya días que no impute ahí)". La subtarea `Daily` de la *Estructura Sprint* en progreso se marca `pinned` y se ordena la primera de todas. Aparece en *Trabajado* aunque no se haya tocado ni imputado, y no entra en *Sin imputar*.
- **S20** — "añade otra funcionalidad nueva, valora donde, lo quiero para hacer un registro de anotaciones y poder descargar luego en un word ese listado (lo voy a usar para cuando esté haciendo un QA tener un sitio donde pueda ir rápidamente a apuntar cosas que veo)". Pantalla `/anotaciones`: alta de una línea, clave de incidencia opcional al principio del texto, borrado y descarga en `.docx`.
- **S19** — "la for-3536 la he puesto en DONE hoy, al poner una tarea en DONE, quizás podría sugerirme el tiempo desde las 8 de la mañana o desde que se cambió la transición". Lectura principal del tiempo sugerido: tiempo en estado activo hoy, desde `max(inicio de jornada, entrada en DOING)` hasta el cierre o hasta ahora. Requiere una hora de inicio configurable. Los huecos entre acciones quedan como lectura secundaria cuando hoy no hubo cambios de estado.
- **S18** — "una tarea padre no me debe dejar imputar en ella, a menos que sea un SOP". `canImpute` por fila: falsa para tipos contenedor (`HU`, `DT`, `Epic`), con `SOP` como excepción. Si es falsa no hay botón de reloj, y la API rechaza la creación con `409`. Editar y borrar worklogs existentes sigue permitido.
- **S17** — "analiza si existe alguna manera de vincular una edicion de la pestaña de Analisis Tecnico o Analisis Funcional de la tarea padre para que aparezca como tocada la tarea hija AF o AT". Si un contenedor tocado editó `Análisis Técnico` o `Análisis Funcional`, el hijo cuyo título empieza por `(AT ` o `(AF ` pasa a contar como tocado. Sin prefijo reconocible no se marca nada.
- **S16** — "me gustaria añadir en algun lugar que la app me notifique cuando un compañero me ha asignado una tarea" + "en asignadas, clasifica por sprint... lo digo por tener prioridades". Campana y toast para asignaciones de las últimas 48 h (prefiltro `updated >= -2d` y verificación en el changelog), etiqueta `nueva` en la fila, y la pestaña Asignadas agrupada por sprint con el activo primero.

## Tasks

| ID | Specs | Ruta | Estado | Evidencia |
|---|---|---|---|---|
| T1 | S6 | inline | done | `server/jira.js`: auth dual, probing v3→v2, reintento 429, `updatedBy` con accountId |
| T2 | S2, S4 | inline | done | `server/tempo.js`: cliente v4 con paginación por `metadata.count` |
| T3 | S1, S2, S4, S7 | inline | done | `server/report.js`: fusión de tocadas + registradas |
| T4 | S4, S5 | inline | done | `scripts/report.js`: CLI, tabla, `--date`, `--json` |
| T5 | S6 | inline | done | `scripts/check-report.js`: stub HTTP compartido Jira+Tempo, 9 aserciones |
| T6 | S5 | inline | done | `.env.example`, `README.md`, `package.json` |
| T7 | S1–S4 | inline | done | `server/api.js`: `/api/report` y `/api/health`, error real como 502 |
| T8 | S4, S5 | inline | done | `src/pages/Reports.jsx` + plugin `jiraApiPlugin` en `vite.config.js` |
| T9 | S1, S4 | inline | done | Badge "Modo demostración" condicionado a que existan actividades demo |
| T10 | S8 | inline | done | `findAssignedIssues()` + flags `touched/logged/assigned` en `server/report.js` |
| T11 | S8 | inline | done | `src/lib/useDailyReport.js`, Dashboard y Mi actividad con datos de Jira |
| T12 | S8 | inline | done | Eliminados `src/lib/storage.js`, el formulario de alta y el estado de actividades |
| T13 | S10 | inline | done | `server/tempo.js`: `createWorklog` y `deleteWorklog` |
| T14 | S10 | inline | done | `server/ledger.js` + rutas `GET/POST /api/worklogs` y `DELETE /api/worklogs/{id}` |
| T15 | S10 | inline | done | `src/components/ImputeDialog.jsx` y botón por fila en Mi actividad |
| T16 | S11 | inline | done | `server/settings.js` + rutas `GET/PUT /api/settings` |
| T17 | S11 | inline | done | Panel en Configuración y barra de progreso en Dashboard / Mi actividad |
| T18 | S12 | inline | done | `getIssueActivity` (changelog + comentarios) y columna "Qué hiciste" |
| T19 | S13 | inline | done | `server/mentions.js` + `/api/mentions` (caché 15 s) |
| T20 | S13 | inline | done | `useMentions` (sondeo 60 s), pantalla `/menciones`, aviso y contador |
| T21 | S14 | inline | done | `events` con hora en `getIssueActivity`, `server/suggestions.js` (`suggestFromActivity`), `suggestedSeconds` por fila y `~tiempo` con tooltip de línea temporal bajo la columna HOY |
| T22 | S15 | inline | done | `server/tasks.js`, rutas `/api/tasks`, pantalla `/pendientes` y `data/tasks.json` |
| T23 | S16 | inline | done | `server/assignments.js`, `/api/assignments`, campana y toast en `AppLayout`, `nueva` y subtablas por sprint en Mi actividad |
| T24 | S17 | inline | done | `editedFieldIds` en `getIssueActivity`, `findChildrenOfParents` y `linkParentAnalyses` en el informe |
| T25 | S18 | inline | done | `canImputeOn` en el informe, guarda `409` en `POST /api/worklogs` y celda sin botón en la tabla |
| T26 | S19 | inline | done | `startTime` en ajustes, `timeline` en `getIssueActivity`, `suggestFromTimeline` y campo en Configuración |
| T27 | S20 | inline | done | `server/notes.js`, `server/docx.js`, rutas `/api/notes` y export, pantalla `/anotaciones` |
| T28 | S21 | inline | done | `findSprintDaily` en el cliente, `pinned` por fila y orden en el informe, chincheta y lista en `Activity` |
| T29 | S22 | inline | done | `ANALYSIS_LINKS` con objetivos múltiples y respaldo DES, `ANALYSIS_PARENT_TYPES` con `BUG` |
| T30 | S23 | inline | done | `server/taskNotes.js`, rutas `/api/task-notes`, icono en la fila y `TaskNoteDialog` |

## Log

**L1 (usuario, literal)** — "ok,ahora quiero conectar con jira para que me diariamente me de un informe de las actividades con las que he interactuado y el tiempo par poder registrarlo en tempo"

**L2 (usuario, literal)** — "quita el slice 3, no quiero escribir en tempo, con tener solo el resumen de los tiempos me vale"

**L3** — Documentación oficial de Jira (26/11/2026): `worklogAuthor`/`worklogDate` ya no existen en JQL; sí `updatedBy(user, desde, hasta)` y `workItemHistory()`.

**L4** — Referencia de arquitectura: notiJira (Electron, MIT). `main.js` como único cliente HTTP, auth dual Basic/Bearer, probing v3→v2, reintento 429 con techo, paginación y concurrencia acotadas. Se copian patrones, no código.

**L5** — Decisión: Bita sigue siendo web con proceso Node local; Electron descartado por coste sin beneficio.

**L6** — **Corrección de una suposición mía**: en esta instancia los worklogs de Tempo se guardan en Jira con `author` y `updateAuthor` = "Timesheets by Tempo - Jira Time Tracking" (`accountType: "app"`), y la única propiedad es `{"key":"tempo","value":{"shadow":"true","tempo_id":7812}}`. No hay forma de saber desde Jira qué horas son del usuario. Se elimina toda la lógica de worklogs de Jira.

**L7** — Verificado contra la instancia real: `updatedBy(currentUser(), fecha)` da error de parseo ("Se esperaba ')' o ',' pero se obtuvo '('"). Con el accountId literal devuelve 16 incidencias; con `assignee + updated` devolvía 53, casi todas ruido.

**L8** — `workItemHistory()` funciona por API, pero no acepta rango de fechas: devuelve "recientemente visto" sin fecha. Se descarta del informe diario para no atribuir a hoy lecturas de otro día.

**L9** — Pendiente: validar el cliente de Tempo contra la instancia real. Requiere `TEMPO_API_TOKEN` en `.env`. Sin él el informe avisa y deja el tiempo a cero.

**L10** — Slice 2: la API corre **dentro del propio servidor de Vite** (`configureServer` y `configurePreviewServer`), sin proceso adicional ni dependencias. `npm run dev` y `npm run preview` sirven la UI y `/api/report` en el mismo puerto.

**L11** — El usuario reportó "sigo viendo el modo demo". Causa: la etiqueta estaba **hardcodeada** en `AppLayout.jsx` y se mostraba siempre. Ahora depende de que existan actividades con `source: 'demo'`; sin demos dice "Datos locales". No era un fallo de la integración.

**L12** — Verificado end-to-end: `13/13` aserciones, `npm run build` correcto, y `GET /api/report?date=2026-11-27` devuelve el informe real (16 incidencias, `precise: true`) sirviendo desde `vite preview`.

**L13** — El usuario seguía viendo "modo demo". Causa real: las 4 actividades de `src/data/demo.js` seguían guardadas en `localStorage` desde el primer arranque, así que la etiqueta condicional seguía siendo verdadera. Se elimina el concepto de demo: no se siembra nada, `src/data/demo.js` se borra, y al cargar se descartan las actividades con `source: 'demo'` (las manuales se conservan). Verificado: `13/13` y build correcto.

**L14 (usuario, literal)** — "pero lo que quiero es que se me muestren las actividades que tengo asignadas y en las que he trabajado en el dia, sin necesidad de yo añadiralas"

**L15** — Se elimina el modelo local: `src/lib/storage.js`, el formulario de alta, el borrado y el estado de actividades en `App.jsx`. Dashboard y Mi actividad consumen `/api/report` mediante el hook `src/lib/useDailyReport.js`. Se añade `findAssignedIssues()` y flags `touched/logged/assigned` por fila. Datos reales: 44 filas, 16 tocadas, 31 asignadas abiertas, `siteUrl` para enlazar a Jira. `14/14` aserciones y build correcto.

**L16 (usuario, literal)** — "no quiero que saque las tareas padres, solo las que realmente se llevan el tiempo, es decir AT, AF, DES..."

**L17** — Verificado contra la instancia: la jerarquía real es `HU`/`DT`/`Epic` como contenedores y `Análisis` (AT/AF), `Desarrollo` (DES), `Pruebas` (QA) como hijos con `parent`. Por eso se filtra por `issuetype`, no por el prefijo del título. Regla: se oculta un contenedor **solo si no tiene horas**; resultado real 44 → 29 filas (15 padres ocultos). `JIRA_CONTAINER_TYPES` permite añadir `BUG`, `SOP` o `Issue` a la exclusión.

**L18** — Al añadir `TEMPO_API_TOKEN` el informe salió con 0 horas. Dos bugs del cliente, encontrados con la API real:1. Tempo devuelve la incidencia anidada (`issue: { id }`), no como `issueId`; el código descartaba todas las entradas.
2. `/worklogs` **ignora** `authorAccountId` (misma respuesta con y sin filtro), así que el filtro por autor se aplica en cliente.
También se cambió la paginación a `metadata.next` en lugar de `metadata.count` (que es el tamaño de página). Resultado: 9 worklogs ese día, 5 del usuario, 2h 30m. `14/14` y build correcto.

**L19 (usuario, literal)** — "se podria imputar desde mi jiratime ya en tempo?"

**L20** — Sondeos previos con la API real: el token ya tenía permiso de escritura (`POST` vacío devuelve 400 de validación, no 401); solo hay un work attribute (`_Horasfacturadas_`) y **no es obligatorio**; `/4/periods` exige `from`/`to` y solo devuelve rangos, sin estado de cierre. Tempo además rechaza fechas demasiado antiguas, así que la imputación sirve para el día en curso.
El 401 inicial de los sondeos era un **espacio delante del token** en `.env`: el cargador recorta y funcionaba, el `curl` no.
Implementado con comprobación de duplicado (409 + `confirm: true`) y ledger local (`data/worklogs-log.json`, en `.gitignore`) que habilita deshacer solo lo creado por Bita. Verificado end-to-end por HTTP: worklog real devuelto con `ours: false`, `403` al borrar uno ajeno y ninguna escritura en disco. `20/20` y build correcto.

**L21 (usuario, literal)** — "ya está, me gustaría añadir un panel donde definir el tiempo de trabajo por día y en algun lugar ver si he imputado el tiempo suficiente"

**L22** — Jornada por día de la semana (`data/settings.json`, `GET/PUT /api/settings`), `target` en el informe y barra de progreso en Dashboard y Mi actividad. `23/23` y build correcto.

**L23 — incidente (mío)** — Al verificar el `PUT /api/settings` por HTTP usé el fichero real del usuario y sobrescribí su configuración (`mon 9.5, tue 9.5, wed 7, thu 7, fri 7`) con los valores por defecto. Lo detecté porque el `GET` previo devolvía valores distintos a los defaults, y lo restauré de inmediato. Lección: las verificaciones HTTP se hacen con un fichero temporal inyectado o solo con `GET`; nunca se escribe desde una prueba.

**L24 (usuario, literal)** — "me gustaria afinar mas con las tareas Tocadas. Qué criterios sigues para poner como tocada?"

**L25** — Criterio anterior documentado al usuario: una única JQL `issue in updatedBy(accountId, fecha)` y un booleano, con cinco puntos ciegos (no distingue qué cambió, cuenta crear, cuenta rank/etiquetas, los worklogs no aparecen, la etiqueta se oculta si hay tiempo).
Implementado: prefiltro `updatedBy` + enriquecimiento por incidencia con `changelog` y `comment`, filtrando por autor y día. Como el changelog devuelve lo más antiguo primero, `fetchRecentTrail` lee la cabeza para conocer el `total` y luego la cola. Columna "Qué hiciste" en CLI, Mi actividad e Informe. Caché de 60 s por fecha (`refresh=1` la salta) e invalidación al imputar o borrar. El usuario pidió no mostrar el tipo de incidencia. Real: 13 tocadas → 3,2 s. `24/24` y build correcto.

**L26 (usuario, literal)** — "me salen tareas en el panel de trabajado ese dia de tareas que no tengo asignadas"

**L27** — Datos reales del 27: 6 filas trabajadas no asignadas al usuario, de las cuales **4 están sin asignar** (nadie) y solo 2 son de compañeros (Jorge Lozano, Andrés Moreno). Son hijas de sus HU (MR, QA, DES, ERR) más un worklog propio en una incidencia de soporte. Decisión: **no filtrar por asignación** — escondería trabajo real y horas ya imputadas. Se añade `assignee` e `isMine` a la fila y se muestra "· Nombre" junto al título cuando es de otra persona. `25/25` y build correcto.

**L28 (usuario, literal)** — "me gustaria reorganizar un poco los paneles, realmente lo que me interesa es la actividad" → elige la Idea 1 (pantalla única).

**L29** — Reorganización: una sola pantalla **Mi actividad** con pestañas Trabajado / Sin imputar / Asignadas, jornada y contadores arriba. Se eliminan `Dashboard.jsx` y `Reports.jsx`, el menú queda en dos entradas y la ruta `/informes` desaparece. La pestaña "Sin imputar" filtra las tocadas con `mySeconds === 0` y el tiempo sin horas se marca en ámbar. `recharts` eliminado del proyecto: el bundle pasa de 692 kB a 298 kB (gzip 201 → 92 kB) y desaparece el aviso de chunk grande. `25/25` y build correcto.

**L30 (usuario, literal)** — "vamos a cambiar el nombre del proyecto a Bita. Cambia todo lo que haga referencia al antiguo nombre y busca un icono para la pestaña del navegador"

**L31** — Renombrado a Bita: `package.json` y lock, sidebar, título y descripción de `index.html`, cabecera del CLI, mensajes de error del servidor, variables de entorno internas (`BITA_LEDGER`, `BITA_SETTINGS`, `BITA_NO_OPEN`), nombre del plugin de Vite, lanzador (`arrancar-bita.cmd`) y enlace `~/bita`. Se conservan a propósito: las citas literales del usuario en este log y la ruta real del directorio. Favicon: SVG propio (cuadrado redondeado azul con una B blanca trazada con strokes), servido desde `public/favicon.svg` y enlazado en `index.html`; `theme-color` pasa a `#2563eb`. `25/25` y build correcto.

**L32 (usuario, literal)** — "añade otra pantalla donde aparezcan las tareas donde me mencionen, que esté escuchando y cuando entre alguna mencion nueva salte un aviso en la pantalla"

**L33** — Menciones: JQL `comment ~ currentUser() AND updated >= -14d` como prefiltro, y verificación real del nodo ADF `mention` con `attrs.id === accountId`; los comentarios propios se excluyen. Sondeo cada 60 s desde `AppLayout` (no solo en la pantalla), aviso emergente 12 s y contador en campana y menú. `mentionsMe` y `adfToText` cubren ADF y el formato plano de Server/DC. Detalle real: `attrs.text` ya incluye la arroba, así que anteponer `@` producía `@@Noelia Muñoz`. Estado de lectura en `localStorage` (`bita.mentions.seen`); la primera carga siembra sin avisar. Real: 6 menciones en 14 días. `26/26` y build correcto.

**L34 (usuario, literal)** — "sube el tiempo de consulta a 10-15 minutos, no hace falta tanto" → sondeo a 15 minutos.

**L35 (usuario, literal)** — "el actualizar hace un refresco de la pantalla muy feo, no puede mantenerse y solo ir añadiendo arriba si entra alguna nueva?"

**L36** — Causa doble: había **dos** encuestadores (`AppLayout` y la página) y cada respuesta **reemplazaba** el array de menciones, remontando filas. Solución: `MentionsProvider` único en `App`, `mergeMentions` que reutiliza el objeto anterior cuando nada cambió (identidad estable para `React.memo`), `initial` solo para la primera carga y `refreshing` únicamente para el spinner del botón. Las nuevas llegan ordenadas por fecha, así que se añaden arriba. `markAllRead` pasa a depender de `[]` para no recrearse en cada render. `27/27` y build correcto.

**L37 (usuario, literal)** — "dale vida a marcar como leido"

**L38** — El botón estaba muerto por diseño: la página marcaba como leído automáticamente al entrar, así que `unread` llegaba a 0 antes de poder pulsarlo. Se elimina ese automatismo (también del clic en la campana y del aviso) y la acción pasa a ser explícita. Nuevo estado visual: punto azul + etiqueta "nueva" + fondo azul tenue en las pendientes; al marcar, esas filas parpadean en verde 800 ms (`transition-colors duration-700`), el botón muestra "Leídas" con el check agrandado 1,6 s y el contador del menú y la campana bajan a cero. `unreadIds` sale del hook para poder animar fila a fila. `27/27` y build correcto.

**L39 (usuario, literal)** — "me falta algo en el listado de mi actividad, necesitaria saber si la actividad ya tiene tiempo registrado" → aclarado: "me refiero al total historico".

**L40** — Columna **TOTAL** por incidencia (acumulado hasta la fecha del informe) y renombrado de la anterior a **HOY**. Se obtiene con **una sola** llamada a Tempo pasando `issueId` repetido para todas las filas visibles (`getWorklogs` acepta `issueIds`), no una por incidencia: sería un N+1 de 30 peticiones. Contraste real: FOR-648 marca 9h 25m y `/worklogs/issue/14276` devuelve 9,42 h (30 worklogs míos de 157). Si la llamada falla, la columna queda a cero sin romper el informe. `27/27` y build correcto.

**L41** — Detalle observado al verificar: el día 27 pasó de 5 incidencias con tiempo y 2h 30m a 7 y 6h 30m. No es un fallo: son worklogs imputados desde la propia app durante las pruebas.

**L42 (usuario, literal)** — "en la pantalla del portatil se van a dos filas algunas columnas, puedes refactorizar la interfaz del listado para hacer que entre todo en una fila, sin empeorar la carga cognitiva? que propones?"

**L43** — Listado compacto a una línea: `table-fixed` con anchos porcentuales (12/34/10/9/9/20/6), `truncate` + `title` en Título, Estado y Qué hiciste, padding `px-4` y celdas `py-3`. La columna ORIGEN desaparece y pasa a un **punto de color** junto a la clave (verde registrada, azul tocada sin tiempo, gris asignada) para liberar ancho. "Qué hiciste" se oculta por debajo de 1280 px. Detalle fino: el `truncate` del título necesita `min-w-0` porque dentro de un flex el `min-width` automático impide encogerlo. `✓ built in 27.87s`.

**L44 (usuario, literal)** — "añade, cuando la tare tenga una transicion los estados en el tooltip, por ejemplo, si fue de DOING A blocked, puedes añadir D->B o algo corto que se entienda"

**L45** — `getIssueActivity` guarda ahora `statusChanges: [{ from, to }]` además del contador. `describeActivity` acepta `withStatusChanges` y `row.activityDetail` lleva el recorrido: la celda mantiene el resumen corto y el tooltip muestra `1 transición DOING→BLOCKED · edición de campos`. Se descartaron las siglas tipo `D→B` porque DOING y DONE comparten inicial; los nombres reales son igual de cortos y no se confunden. Real del 27: `DOING→FAILED`, `TO DO→DOING`, `2 transiciones TO DO→DOING, DOING→DONE`. `27/27` y build correcto.

**L46 (usuario, literal)** — "haz que se pueda editar el tiempo de HOY, y nos vamos a llevar el botón de imputar a la columna hoy, en lugar de la rayita ponemos el icono en naranja y si ya hay tiempo imputado, al pulsar sobre el tiempo se levantara la modal de editar"

**L47** — La columna HOY pasa a ser la acción: reloj naranja sin tiempo, duración subrayada con tiempo. Se elimina la columna de acción (6 columnas: 12/38/10/12/10/18). Edición de worklogs con `PUT /4/worklogs/{id}`: el contrato exige `authorAccountId`, `startDate` y `timeSpentSeconds`, así que antes de reescribir se hace `GET` del worklog y se conservan `startTime`, `attributes` y `billableSeconds`; sin eso, una edición podría borrar la facturación. Se permite editar cualquier worklog propio, pero borrar solo los del ledger. Si hay un único registro, el diálogo abre directamente en edición. `28/28` y build correcto.

**L48 (usuario, literal)** — "vamos a iniciar un repositorio para subir a mi github, pero antes me gustaria cambiar el combre de las carpetas del proyecto"

**L49 — migración pendiente (importante para la siguiente sesión)** — Se decide mover el proyecto de `09.Personal/jiratime-inicial/jiratime` a **`09.Personal/bita`** (una sola carpeta, sin envoltorio). El `mv` falla con `Permission denied` porque en `/mnt/c` Windows bloquea el renombrado de una carpeta que es el directorio de trabajo de un proceso, y `opencode`, `engram` y `codegraph` lo tienen ahí. Hay que cerrar OpenCode y ejecutar desde WSL:

```bash
cd "/mnt/c/Users/Noelia Muñoz/Documents/09.Personal"
mv jiratime-inicial/jiratime bita
rmdir jiratime-inicial
ln -sfn "/mnt/c/Users/Noelia Muñoz/Documents/09.Personal/bita" ~/bita
```

Después, abrir OpenCode en `~/bita`. Queda pendiente: actualizar la ruta del comando `ln` en el README, `git init`, primer commit y publicar en GitHub. `gh` no está instalado; `git` sí (2.53).

**L50** — Repo inicializado: `git init -b main`, `.gitattributes` (`text=auto`, `*.cmd eol=crlf`, `*.sh eol=lf`, binarios) y `core.filemode=false` por drvfs. Primer commit `06b7573`, 37 ficheros y 6606 líneas. Quedan ignorados `.env`, `data/`, `dist/` y `node_modules/`. Además se reparó el enlace `~/bita`: tras el `mv` de L49, WSL devolvía ENOENT con la ruta larga porque el dentry de 9p quedó cacheado; se recreó apuntando a la ruta corta 8.3 (`/mnt/c/Users/NOELIA~1/DOCUME~1/09D0CA~1.PER/bita`) y ya resuelve. Pendiente: remoto de GitHub.

**L51 (usuario, literal)** — "ok, ahora vamos a añadir otr afuncionalidad, debajo del icono de imputar tiempo, añade un tiempo sugerido segun las acciones que haya realizado en la tarea, tiempo entre cambios de transcion...etc"

**L52 — la premisa no se sostiene (medido, no opinado)**. Se extrajeron las líneas temporales reales del 27/11 (23 tocadas, 6 con tiempo) comparando acciones en Jira contra lo imputado en Tempo. Resultado: FOR-3497 y FOR-3496, con **una sola acción**, tienen 2h imputadas cada una; FOR-3495, con **3 acciones repartidas en 3h32**, tiene 0h. Los huecos son casi siempre `0h00` (operaciones en bloque a la misma hora) o `3h23` (tiempo muerto). Tres reglas de actividad probadas daban ~50 min de error medio por incidencia. Causa: Jira registra clics, no trabajo.

**L53 — decisión (usuario)**: tiempo sugerido = **mediana de sus worklogs por tipo de incidencia** en los 60 días anteriores. Validado con datos reales: 288 worklogs, 218 incidencias, tipos resueltos 218/218 con 3 consultas `id in (...)`. Medianas: Pruebas 30m (n=88), Desarrollo 1h30 (n=59), Análisis 1h (n=51), Error 30m (n=28), SOP 30m (n=22), Tarea 2h13 (n=14). El día del informe queda fuera de la ventana para no usar como referencia lo que se está decidiendo. Coste: 4,5 s el informe completo, 1 llamada a Tempo + 3 a Jira.

**L54** — Implementación sin dependencias nuevas: `server/suggestions.js` (`SUGGESTION_DAYS`, `shiftDate`, `median`, `loadTypeMedians`), `findIssueTypes` en `server/jira.js`, `suggestedSeconds`/`suggestionSamples` por fila y bloque `suggestion` en el informe, y el `~tiempo` bajo la columna HOY con tooltip de tipo y muestra. Si Tempo falla o no hay histórico, el informe se construye igual y no muestra pista: nunca se inventa un valor. `32/32` y build correcto. Pendiente de decidir: prellenar el diálogo al pulsar la sugerencia.

**L55 (usuario, literal)** — "no, no me convence, no me puedo basar en otras tareas, no tienen nada que ver. Quiero hacer una lectura mas real de los cmbios de estado por ejemplo"

**L56 — corrección aplicada**: se descarta la mediana por tipo (L53/L54) y se elimina del código: fuera `loadTypeMedians`, `findIssueTypes` y sus tests. El motivo de fondo sigue siendo cierto —comparar con otras tareas no dice nada de esta— y además el usuario tiene razón en lo importante: la lectura tiene que salir de la propia incidencia.

Nueva regla: suma de los huecos entre los cambios propios del día, cada hueco recortado a 45 min. Para eso `getIssueActivity` deja de tirar los timestamps y devuelve `events` (`at`, `type`, `from`, `to`, `field`), ordenados. El tooltip del `~tiempo` muestra los intervalos reales (`12:00→12:20 (20m)`) y avisa cuando recorta.

**L57 — límite medido, para no vender humo**: con datos reales solo el 10-20% de las filas tiene dos cambios separados en el tiempo. Del 27/11: 6 filas con algo que leer de 36, y un único intervalo útil (`FOR-3524`, 12:00→12:20, 21 min sugeridos frente a 15 imputados). Recuento por días: 24/11 11 de 62 (3h07), 25/11 5 de 56 (1h56), 26/11 9 de 49 (1h34), 30/11 6 de 26 (1h19). La causa es el uso real de Jira: transiciones en bloque a la misma hora y tareas de un solo clic. Por eso no se rellena con un mínimo artificial: cuando no hay intervalo, no hay sugerencia. `30/30` y build correcto.

**L58 (usuario, literal)** — "si una tarea es mia y está en doing cuenta el tiemp hasta now"

**L59** — Ventana abierta: cuando la fila es del usuario (`isMine`), el estado está activo (`DOING` / `In Progress`) y el informe es del día en curso, el último cambio queda abierto y se suma `now - últimoCambio`. Solo se aplica a hoy (`report.suggestion.openTracked`); en un día pasado no tiene sentido contar hasta ahora. La ventana abierta se recorta a la jornada del día (o a 480 min si el día no tiene objetivo). El tooltip añade `09:42→ahora (34m)`.

Detalle observado al medir: había sugerencias de **menos de un minuto** que se pintaban como `~0h 00m` (dos clics seguidos). Se descartan por debajo de 60 s. Resultado real del 30/11: 4 de 26 filas con sugerencia — `FOR-3498` 1h57 (en DOING desde las 08:19), `FOR-1370` 34m, más dos tareas cerradas con huecos reales. `32/32` y build correcto.

**L60 (usuario, literal)** — "las tareas asignadas a otros dejalas al final, las que mas me itneresan son las mias"

**L61** — Orden del listado: `isMine` pasa a ser la primera clave de ordenación y `statusRank` la segunda. Sin esto, una tarea de otra persona en DOING se colaba antes que una mía en DONE. No se oculta nada: lo ajeno queda al final, con su asignado visible. Real del 30/11: 22 mías primero y luego 4 (tres de compañeros y una sin asignar). Test nuevo que fija justo el caso contrario (mía en DONE antes que de otra persona en DOING). `33/33` y build correcto.

**L62 (usuario, literal)** — "de momento la 1 no, no quiero estar pendiente de otra app, esta la usare para imputar al final del dia o en momentos determiandos. Me gusta la 4"

**L63** — Se descarta el cronómetro manual (idea 1): el usuario no quiere una segunda app que atender, y esta la usa al cerrar el día o en momentos concretos. Se implementa la idea 4 con el mínimo viable: `server/tasks.js` (`createTasks`, normalización de texto, tope de 200), rutas `GET/POST /api/tasks` y `PATCH/DELETE /api/tasks/{id}`, y pantalla `/pendientes` con alta por Enter, marcar hecho, devolver y borrar. Sin fechas, sin prioridades, sin proyectos: en cuanto crezca compite con Jira y pierde. `data/tasks.json` queda en `data/`, ignorado por git. `34/34` y build correcto.

**L64 (usuario, literal)** — "ok, pero en asignadas, clasifica por sprint, me da igual como lo hagas, por subtablas o tablas diferntes, lo digo por tener prioridades"

**L65** — Avisos de asignación sin estado de leído: «nueva» = asignada en las últimas 48 h, así que se apaga solo y no hace falta un botón que pueda quedarse muerto (lección de L38). Detección: JQL `assignee = currentUser() AND updated >= -2d` como prefiltro —asignar actualiza la incidencia— y verificación real en el changelog (`field: assignee`, `to` = mi cuenta, autor distinto). Se descarta la autoasignación. Un solo sondeo: `useMentions` pide menciones y asignaciones en paralelo cada 15 min. La campana suma ambos; el toast de asignación lleva a `/?tab=asignadas`.

**L66** — Sprint: es el campo `customfield_10020` en esta instancia, con id variable. Se descubre una vez con `GET /rest/api/3/field` (nombre «Sprint», tipo array) y se cachea en el proceso; si no existe, el informe funciona igual sin sprint. `sprintOf` elige el `active` o, si no hay, el último. Agrupación: activo → futuro → resto, ordenando por número de incidencias (determinista, sin adivinar nombres), y `Sin sprint` al final. Real del 30/11: 16 asignadas abiertas en 3 grupos (13 / 2 / 1) y 1 asignación real de Jorge Lozano a las 08:57. `39/39` y build correcto.

**L67 (usuario, literal)** — "añade una columan en el listado de actividad con el tiempo estimado de la tarea"

**L68** — Columna **ESTIMADO** con `timeoriginalestimate` de Jira, y el restante (`timeestimate`) en el tooltip cuando difiere. Antes de pintarla se comprobó que el campo se usa en la instancia: las asignadas abiertas de hoy no tienen estimación, pero sí hay incidencias estimadas (`originalEstimate is not EMPTY` devuelve datos), así que la columna muestra guion cuando falta en vez de inventarse nada. Anchos reajustados a 7 columnas (11/35/8/7/11/8/20) y `min-w` de la tabla a 820 px. `41/41` y build correcto.

**L69 (usuario, literal)** — "pon la columna estimado destrás del total"

**L70** — Orden final de columnas: Incidencia · Título · Estado · Hoy · Total · Estimado · Qué hiciste. Anchos 11/35/8/11/8/7/20. La estimación queda al final porque se compara con lo imputado, no al revés: primero ves cuánto llevas, luego cuánto estaba previsto. `41/41` y build correcto.

**L71 — análisis previo**: los campos son `customfield_10251` (Análisis Técnico) y `customfield_10250` (Análisis Funcional), de tipo string, y el changelog los registra. El vínculo padre→hijo es sólido (`parent = HU`). Lo que **no** existe es un campo que distinga AT de AF: comparé FOR-3496 (AF) contra FOR-3497 (AT) campo a campo y ambos son `issuetype = Análisis`; solo los separa el prefijo del título. Se acepta esa convención con fallo seguro (sin prefijo no se marca).

**L72** — Implementación: los contenedores tocados ya no se descartan antes de leer su changelog (antes la HU ni se consultaba). `getIssueActivity` gana `editedFieldIds` porque Jira devuelve el **nombre** en `items[].field` y el id en `items[].fieldId`; mi primera versión comparaba por nombre y por eso marcaba 0 filas. Con el id, real del 30/11: 2 filas enlazadas (`FOR-3496` AF y `FOR-3497` AT, ambas de `FOR-3495`) y 1 el 27/11. Coste: una consulta `parent in (...)` agrupada y cero llamadas por hijo. 3,0-3,1 s el informe. `43/43` y build correcto.

**L73 (usuario, literal)** — "cambia vía Análisis Tecnico por vía AT  y vía Análisis Fúncional por AF"

**L74** — La etiqueta de la fila pasa a `vía AT de FOR-3495` y `vía AF de FOR-3495`. El nombre completo (`Análisis Técnico` / `Análisis Funcional`) se queda en el `detail`, que es el tooltip de la celda, para no perder la pista de qué campo fue. `43/43` y build correcto.

**L75 (usuario, literal)** — "haz el panel lateral plegable"

**L76** — Panel lateral plegable en escritorio: botón en la cabecera (junto al breadcrumb) que lo deja en una barra de 76 px con los iconos centrados, sus `title` y el contador de menciones convertido en punto. Se ocultan textos, etiquetas de sección, tarjeta inferior y versión. La preferencia se guarda en `localStorage` (`bita.sidebar.collapsed`) y el contenido acompaña con `lg:pl-[76px]`. En móvil no cambia nada: sigue siendo un cajón completo, ahí no hay ancho que ahorrar. Build correcto.

**L77 — trampa**: `containerTypesFromEnv()` devuelve el Set con la grafía original (`HU`, `DT`, `Epic`), mientras el informe normaliza a minúsculas. La primera versión de `canImputeOn` comparaba en minúsculas contra el Set crudo y por eso la API dejaba imputar en una HU. El test lo cazó (`201 !== 409`). Ahora la comparación normaliza ambos lados.

**L78** — Implementación en tres capas: `canImpute` por fila en el informe, guarda en `POST /api/worklogs` (lee el `issuetype` de la incidencia; si esa lectura falla, deja pasar para no bloquear una imputación legítima) y celda sin botón en la tabla. La regla solo bloquea **crear**: editar o borrar worklogs existentes sigue abierto, para poder arreglar un registro antiguo. `46/46` y build correcto. En los días probados no hay ningún padre visible (los contenedores solo aparecen si ya tienen horas), así que el efecto se verá la primera vez que una HU con tiempo quede en el listado.

**L79 (usuario, literal)** — "sigue dejandome imputar en tareas padres diferentes a soporte"

**L80 — la regla estaba mal definida, no mal implementada**. Con datos reales, los tipos que actúan como padre son `HU` (12), **`BUG` (7)**, `HU Técnica` (1), `DT` (1), `Estructura Sprint` (1) y `Epic` (1). La lista de contenedores (`HU`, `DT`, `Epic`) dejaba fuera `BUG`, `HU Técnica` y `Estructura Sprint`. Se cambia el criterio a **estructural**: es padre toda incidencia con `fields.subtasks` no vacío, y la lista de contenedores queda como respaldo para un padre que aún no tiene hijas. `SOP` sigue exento. Real del 01/12: 4 filas bloqueadas, todas `BUG` con subtareas (FOR-3411, FOR-3535, FOR-3505, FOR-3127). `46/46` y build correcto.

**L81 (usuario, literal)** — "revisa porque me sale un aviso en la campanita , pero no tengo mensajes pendientes, no recuerdo si miraba algo mas"

**L82** — No era un fallo de conteo: la campana suma menciones pendientes **y** asignaciones de las últimas 48 h, y había una (`FOR-3528`, Jorge Lozano, 30/11 08:57, ~23 h de antigüedad). El problema era de transparencia: el tooltip decía «1 avisos» —con el plural mal— y el clic llevaba a Menciones, donde no había nada, así que el badge parecía fantasma. Ahora el `title`/`aria-label` desglosa («1 asignación reciente · 0 menciones pendientes») y la pantalla de Menciones muestra una tarjeta con la asignación, quién la hizo y un enlace a `/?tab=asignadas`. El aviso se apagará solo cuando la asignación salga de la ventana de 48 h.

**L83 (usuario, literal)** — "Podemos cambiar el nombre y el icono  de Menciones por otra cosa? dame opciones"

**L84** — Se renombra la pantalla a **Radar** (icono `Radar`) porque ya no solo lista menciones: también muestra las asignaciones recientes. Ruta `/radar`, con redirección desde `/menciones` para no romper marcadores; se actualizan el sidebar, el título del layout, el enlace de la campana y el del toast. El subtítulo pasa a «Lo que llega y te concierne: menciones y asignaciones recientes». Los nombres internos (`Mentions.jsx`, `MentionsProvider`, `useMentions`) se quedan como están: renombrarlos no cambia nada visible y toca tres ficheros con riesgo de romper el sondeo. `46/46` y build correcto.

**L85 — el caso que se escapaba**: `FOR-3536` entró en `DOING` el 30/11 a las 17:51 y se cerró hoy 01/12 a las 09:23. Tenía **una sola acción** hoy, así que la regla de huecos daba cero. La línea temporal de estado sí dice algo: estuvo en curso desde el inicio de la jornada hasta que se cerró.

**L86** — Implementación: `getIssueActivity` devuelve ahora `timeline` (transiciones de estado de **cualquier autor**, no solo del usuario; ahí está el valor, porque a veces otro mueve la tarea). `suggestFromTimeline` toma la última entrada en un estado activo, la recorta contra `inicio de jornada` y cierra en la transición o en "ahora". Nueva preferencia `startTime` (`08:00` por defecto) en `data/settings.json` y en Configuración. Si hoy no hay transiciones, cae a la lectura de huecos y a la ventana abierta por `statuscategorychangedate`. Real del 01/12: `FOR-3536` 1h 23m (17:51→09:23 recortado a las 08:00) y `FOR-3533` 17m (09:26→ahora). `48/48` y build correcto.

**L87 — decisión sobre el Word**: se genera un `.docx` real (ZIP + OOXML) en lugar de un HTML renombrado a `.doc`, porque Word avisa de que «el formato no coincide con la extensión» con el truco del HTML y eso molesta en un documento que se produce a menudo. El ZIP usa entradas **stored** (sin compresión): válido, y evita implementar deflate. Validado con `zipfile` de Python (`testzip()` sin errores) y abriendo el `document.xml` real.

**L88** — Implementación: `server/notes.js` (parseo `FOR-1234: texto` → clave + texto, sin exigir clave), `server/docx.js` (`createZip`, `buildDocx`, CRC32 propio, escapado XML), rutas `GET/POST /api/notes`, `PATCH/DELETE /api/notes/{id}` y `GET /api/notes/export`. Pantalla `/anotaciones` con la lista invertida (lo nuevo arriba) y el Word en orden de escritura. `data/notes.json` ignorado por git. `51/51` y build correcto.

**L89 (usuario, literal)** — "me gustaria agruparlo por tarea, a veces llevo varios QAs a la vez"

**L90** — Anotaciones agrupadas por incidencia, en pantalla y en el Word. Orden: el grupo con la anotación más reciente arriba, *Sin incidencia* al final; dentro de cada grupo, lo nuevo primero en pantalla y la versión cronológica en el documento. `buildDocx` acepta `sections` con encabezado, así que la clave deja de repetirse en cada línea. Verificado el `.docx` real: grupos `FOR-3536`, `FOR-3411` y `Sin incidencia` en ese orden. `51/51` y build correcto.

**L91 (usuario, literal)** — "no hace falta la fecha en el word, saca una lista enumerada"

**L92** — El Word pierde la fecha (y la hora) y pasa a una **lista numerada por grupo**: `FOR-3536` → `1.`, `2.`… La numeración se escribe en el texto en vez de usar `numbering.xml` de OOXML: se copia y pega igual de bien y no añade otra parte al paquete. El subtítulo queda en «N anotaciones». Verificado sobre el `.docx` real: sin fecha y con la numeración empezando en 1 en cada grupo. `51/51` y build correcto.

**L93 (usuario, literal)** — "creo que no me están saltando las notificaciones/toasts cuando me mencionan o me asignan tareas"

**L94** — No había fallo de datos: `/api/mentions` y `/api/assignments` respondían 200 con 4 y 2 avisos. El problema era de **cadencia**: el sondeo era de 15 minutos y solo anuncia lo que aparece con la app abierta, así que en la práctica nunca coincidía. Además el temporizador del toast colgaba del efecto que dependía de `fresh`, y el siguiente sondeo lo cancelaba: un aviso podía quedarse en pantalla para siempre. Cambios: sondeo a **60 s**, caché del servidor alineada a 60 s, `visibilitychange` refresca al volver a la pestaña, y el temporizador del toast ahora depende del propio toast. Se extrae `pickFresh` (pura y con test) para dejar probado que el primer sondeo siembra sin avisar y que solo se anuncia lo nuevo. `52/52` y build correcto.

**L95 (usuario, literal)** — "seria posible no tener que estar metiendo FOR-XXX cada vez que registro algo?"

**L96** — Incidencia activa en Anotaciones: selector *Para* en el propio formulario, recordado en `localStorage` (`bita.notes.target`). La nota se envía con `issueKey` de respaldo y el servidor la aplica solo si el texto no trae su propia clave (`parsed.issueKey || normalizeKey(defaultKey)`). Si el texto trae otra clave, manda y pasa a ser la activa. La etiqueta de cada grupo es un botón que fija la incidencia, y la activa se marca en azul. `normalizeKey` rechaza lo que no tiene forma de clave. `53/53` y build correcto.

**L97 (usuario, literal)** — "dale otro aspecto al badge de FOR-XXX es demasiado tosco o quita el badge y marca como un panel"

**L98** — La clave deja de ser una píldora (fondo azul, texto 11 px en negrita y anillo) y pasa a ser **cabecera de panel**: texto semibold `slate-800`, barra izquierda de 4 px que solo se enciende cuando esa incidencia es la activa, punto azul junto a la clave activa y contador a la derecha en `tabular-nums`. Sigue siendo un botón que fija la incidencia activa. Razón: una píldora compite con el contenido y se lee como un aviso; una cabecera identifica la sección. Build correcto.

**L99 (usuario, literal)** — "revisa porque si me voy a un día de actividad pasado, me salen tareas que he creado hoy"

**L100 — no era un filtro roto, era una consulta sin fecha**. `findAssignedIssues()` lanza `assignee = currentUser() AND statusCategory != Done`, que es la cola **abierta ahora**: al mirar el 27/11 se colaban las tareas creadas hoy. `buildDailyReport` solo pide esa cola cuando `localDateOf() === date`; en un día pasado el informe se queda con lo que pasó ese día (tocadas + registradas). El payload expone `isToday` y la UI esconde la pestaña Asignadas y su tarjeta, con la rejilla a 3 columnas. Real: 01/12 → 25 filas con 18 solo-asignadas; 27/11 → 32 filas y 0 asignadas; 20/11 → 79 y 0. `54/54` y build correcto.

**L101** — Efecto colateral detectado por los tests: tres casos usaban `DATE` (día pasado) esperando ver la cola de asignadas. Se pasan a `TODAY`, y el test de la ventana abierta ahora consulta siempre el día de hoy variando solo cuándo entró en DOING, que es el escenario real.

**L102 (usuario, literal)** — "me da este error al intentar actualizar un registro de tiempo: Tempo PUT /worklogs/7899 fallo (HTTP 403): El usuario no tiene permiso para establecer horas facturables en el espacio de destino"

**L103** — Causa: el PUT reenviaba `billableSeconds` copiado del worklog actual (L47) para no perder la facturación al reescribir. Su cuenta **lee** ese campo pero no puede **fijarlo**, así que Tempo rechaza el PUT entero por ese motivo. Ahora se intenta con el campo y, si el error menciona facturables/billable, se reintenta una vez sin él. Verificado en solo lectura sobre el worklog real `7899`: tiene `billableSeconds: 15000` y el autor es la usuaria, así que el GET funciona y el fallo era exclusivamente el campo.

**L104** — Segundo defecto de la misma familia, encontrado al revisar: Tempo devuelve `attributes` como `{ self, values }`, no como array, así que `Array.isArray(current.attributes)` era siempre falso y los atributos se perdían al editar sin avisar. Ahora se aceptan las dos formas (`values` incluido) y se envía el array que espera el PUT. `56/56` y build correcto.

**L105 (usuario, literal)** — "parece que lo hace bien"

**L106 — duda cerrada**: al editar sin enviar `billableSeconds`, Tempo **conserva** la facturación del worklog. Confirmado por la usuaria tras la corrección de L103. Por tanto el reintento sin ese campo es seguro y no hace falta leer el worklog después de guardar para avisar de una pérdida.

**L107 — la jerarquía real**: cada sprint tiene una incidencia `Estructura Sprint` (FOR-2718 = «Sprint 9.10», DOING) y colgando sus ceremonias como subtareas: `Daily`, `Sprint Planning`, `Review`, `Retro`... La `Daily` del sprint actual es `FOR-2722`, **sin asignar**, y las subtareas **no llevan sprint propio**: hay que llegar por el padre.

**L108** — Implementación: `findSprintDaily()` busca las `Estructura Sprint` en `openSprints()` y se queda con la que está **en progreso** (las futuras y cerradas se descartan; `openSprints()` devuelve también el sprint siguiente y estructuras de otros proyectos). De ella, su subtarea `Daily`. En el informe se marca `pinned` y se ordena la primera, por delante incluso de lo tuyo. En la UI lleva chincheta, entra en *Trabajado* aunque no se haya tocado, y se excluye de *Sin imputar* salvo que la hayas tocado. Coste: dos JQL más por informe, que ya está cacheado. Real del 02/12: `FOR-2722` primera con 0 h. `57/57` y build correcto.

**L109 (usuario, literal)** — "en Radar, en las tareas asignadas, añade la descripción y que el enlace de Ver me lleve a Jira en lugar de a la pagina de Actividad"

**L110** — La tarjeta de asignadas de Radar pasa a una fila por tarea: clave, quién la asignó, hace cuánto, el **título** de la incidencia y un enlace **Ver** a `${siteUrl}/browse/KEY`. `useMentions` expone `siteUrl` (llega en el payload de `/api/assignments`) para construir el enlace sin duplicar configuración. Aviso del usuario a mitad: se mantiene el **fondo azul** original del panel; el primer intento lo había convertido en tarjeta blanca con cabecera y no le gustó. Build correcto.

**L111 (usuario, literal)** — "par igualar, puedes añadir al bloque de menciones una descripcion, al igual que donde pones 1 tarea asignada por un compañero tambien en azul ..., y el cuerpo del panel lo dejas en blanco. Y el de arriba igual, donde se listen las tareas en blanco"

**L112** — Los dos bloques de Radar quedan con la misma forma: cabecera azul (`bg-blue-50/60`, texto `blue-800`) con icono y contador, y cuerpo blanco con las filas separadas por `divide-slate-100`. En menciones, el contador y la píldora «N sin leer» dejan el párrafo suelto y pasan a la cabecera. En asignadas, el texto del cuerpo vuelve a la paleta normal (`slate`) para no competir con la cabecera; el azul queda en la clave y en «Ver». Build correcto.

**L113 — jerarquía del BUG**: cuelga el mismo esquema que la HU con el tipo en el prefijo (`(AT BUG)`, `(DES BUG)`, `(MR BUG)`, `(QA BUG)`), y **no todos tienen AT**: `FOR-3535` solo tiene DES, MR y QA. De ahí la necesidad del respaldo. «Triage» resultó ser la pestaña que edita `customfield_10218` «PreAnálisis»; no había ningún campo con la palabra triage en el nombre.

**L114** — Mapeo final: Análisis Técnico → `(AT )`; Análisis Funcional → `(AF )`; PreAnálisis → `(AF )` y si no `(AT )`; si no hay ninguno de los dos, `(DES )`. Un mismo hijo puede recibir el trabajo de dos campos y se marca una sola vez. Candidatos: contenedores + `BUG` (`ANALYSIS_PARENT_TYPES`). Sin consultas nuevas: los hijos solo se piden para padres con ediciones de análisis. Real del 02/12: `FOR-3543 AT de FOR-3542`; del 30/11: `FOR-3536 DES de FOR-3535` (el BUG sin AT/AF) y los dos hijos de la HU `FOR-3495`. `58/58` y build correcto.

**L115 (usuario, literal)** — "añade junto al selector de fechas de mi actividad flechas para moverse entre día antes o despues"

**L116** — Flechas a los lados del selector: `ChevronLeft` / `ChevronRight`, 42 px de alto como el resto de controles de la cabecera. La de avanzar se deshabilita en hoy (no hay futuro que consultar) con tooltip «Ya estás en hoy». El cálculo vive en `shiftDate` (`src/lib/dates.js`), que desplaza al mediodía para no cruzar el cambio de hora. `58/58` y build correcto.

**L117 (usuario, literal)** — "en mi actividad quiero que aparezcan las tareas que yo tenga asignadas en doing aunque ese dia no las hay tocado aun, si tengo una tarea en doing del dia anterior y quiero imputar horas no me aparece"

**L118** — `isInProgress` (asignada + estado activo, mismo criterio que el servidor) se suma al filtro de *Trabajado*, que pasa a ser tocadas + registradas + fijadas + en curso. Real del 03/12: 11 filas en la pestaña, **10 de ellas entran solo por estar en DOING** (FOR-159, FOR-3128, FOR-3401, FOR-3411, FOR-3470, FOR-3471, FOR-3498, FOR-3535, FOR-3542, FORT-500).

**L119 — decisión**: *Sin imputar* se deja como estaba (tocado sin horas). Incluir ahí las 10 tareas en curso habría convertido el contador en «todo lo que tengo abierto», que no dice nada. La fila se alcanza igual desde *Trabajado*, que es la pestaña por defecto. `60/60` y build correcto.

**L120 (usuario, literal)** — "se podrian separar de alguna forma del listado de actividad real, por ejemplo ponerlas abajo de la tabla plegadas y que solo suban arriba si imputo horas o separarlas por sprint, no quiero que se me mezclen con la actividad del dia pero si quiero tenerlas a mano par imputar tiempo si necesito"

**L121** — Las de `DOING` sin tocar salen de *Trabajado* y pasan a un cajón plegado **En curso sin tocar hoy** al final de la tabla, con contador en la cabecera y el mismo `IssueTable` dentro (reloj para imputar). Imputar horas recarga el informe, la fila pasa a `logged` y sube sola a la actividad del día. Real del 03/12: tabla principal con **1** fila (la Daily fijada) y cajón con **10**. Se descarta agrupar por sprint dentro del cajón: la pestaña *Asignadas* ya lo hace y aquí el objetivo es tenerlas a mano. `60/60` y build correcto.

**L122 (usuario, literal)** — "cambia este día en lugar de ese dia"

**L123** — La etiqueta del cajón dice «En curso sin tocar hoy» en el día actual y «En curso sin tocar este día» en una fecha pasada.

**L124 (usuario, literal)** — "cambia esta descripcion para que refleje bien lo que se muestra en radar Comentarios de Jira donde te nombran. Se revisan automáticamente cada 15 minutos."

**L125 — fallo mio, detectado por el usuario**: al renombrar la pantalla a Radar (L84) dije que cambiaba el subtítulo, pero el `replace` no encontró la cadena —tenía el texto en otra línea— y falló en silencio. El título sí cambió; la descripción se quedó diciendo «Comentarios… cada 15 minutos», que además era falso desde que el sondeo pasó a 60 s. Ahora: «Comentarios de Jira donde te nombran y tareas que un compañero te acaba de asignar. Se revisa cada minuto en segundo plano.» Lección: con `str.replace` en Python, verificar que la cadena existe (`assert`) antes de dar el cambio por hecho.

**L126 (usuario, literal)** — "añade que si hago doble click en la fila de una tarea de las que están en curso hoy, pueda pasarla arriba"

**L127** — Doble clic en una fila del cajón la promociona a la actividad del día sin tocar Jira ni Tempo: es estado de interfaz, `localStorage` (`bita.activity.promoted`) con una entrada por fecha, podada a los 10 días. La fila sube a *Trabajado* con una flecha y su tooltip; doble clic sobre ella la devuelve. Se corta la propagación del doble clic en el botón del reloj para que abrir el diálogo no promocione de paso. `60/60` y build correcto.

**L128 (usuario, literal)** — "la tarea que he pasado, estaba en doing, deberia darme tiempo sugerido desde primera hora d el amañana, no?"

**L129** — No lo daba, y con razón: esa tarea no se había tocado hoy, así que no tenía ancla del día ni huecos, y la ventana abierta por `statuscategorychangedate` solo aplica si el cambio es de hoy. Se usa la señal que el usuario sí da: **la promoción** (doble clic). Una fila promocionada sin sugerencia del servidor recibe `elapsedSinceWorkdayStart` — de la hora de inicio configurada a ahora, recortado a la jornada — con tooltip «Desde el inicio de la jornada (08:00) hasta ahora». El resto del cajón sigue sin sugerencia: a las 14:36 serían 6h36 en diez tarjetas. `61/61` y build correcto.

**L130 (usuario, literal)** — "deberia restar si tengo tiempo imputado de otras tareas de hoy"

**L131** — La sugerencia de una fila promocionada se recorta a **lo que queda de jornada**: `min(elapsed, target - totals.mySeconds)`, es decir, objetivo menos todo lo imputado hoy, venga de esta tarea o de otras. Con objetivo 7h y 3h ya registradas, sugiere como máximo 4h aunque lleve desde las 8. El tooltip lo dice cuando recorta: «recortado a lo que queda de jornada (4h 00m)». Si no queda nada, no se muestra sugerencia. `61/61` y build correcto.

**L132** — Nota por incidencia en `data/task-notes.json` (`{ "FOR-2722": { text, updatedAt } }`), normalizando espacios, clave en mayúsculas y tope de 400 caracteres; guardar vacío borra. Rutas `GET /api/task-notes` y `PUT /api/task-notes/{clave}`. En la fila, icono `StickyNote` al final del título: invisible hasta pasar el ratón si no hay nota, ámbar si la hay, con el texto como tooltip nativo. Diálogo `TaskNoteDialog` con contador, Borrar y Guardar.

**L133** — Se elige **por incidencia** y no por día (decisión del usuario): un recordatorio del tipo «aquí van 1h15m» suele seguir siendo cierto mañana. La nota no viaja al Word ni a Radar: es para ti mientras imputas. `62/62` y build correcto.

**L134 (usuario, literal)** — "quitale el placeholder, era un ejemplo"

**L135** — Fuera el `placeholder` del `textarea` de la nota: el ejemplo («aquí creo que van 1h15m…») se colaba como sugerencia de qué escribir.
