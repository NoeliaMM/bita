# Bita

Aplicación web personal para visualizar y resumir la actividad diaria y el tiempo dedicado a incidencias.

## Requisitos
- Node.js 20.19+ o 22.12+
- npm

## Arranque

Doble clic en **`arrancar-bita.cmd`** (en la raíz del proyecto). Levanta el servidor, espera a que responda y abre el navegador en http://localhost:5174/. Al cerrar la ventana o pulsar `Ctrl+C`, se detiene.

Para tenerlo a mano, crea un acceso directo a ese `.cmd` en el escritorio de Windows.

Desde WSL, lo mismo:

```bash
npm start
```

O el servidor en crudo, sin abrir el navegador:

```bash
npm install
npm run dev
```

### Requisito: el enlace `~/bita`

El `.cmd` entra al proyecto por un enlace en tu `$HOME`, para no arrastrar la `ñ` de `Muñoz` a través de cmd.exe:

```bash
ln -sfn "/mnt/c/Users/Noelia Muñoz/Documents/09.Personal/bita" ~/bita
```

Si mueves el proyecto, actualiza ese enlace y la ruta de `scripts/start.sh`.

### Nota sobre `~/.bashrc`

Si tu `.bashrc` define una función `npm()` que hace `docker compose exec`, este proyecto no tiene compose y el comando falla con `no configuration file provided`. La función del repo usa `command npm` cuando no hay `docker-compose.yml` al lado.

## Comprobación

```bash
npm run build
npm run check:report
```

`check:report` levanta un Jira simulado con `node:http` y verifica auth, detección de versión de API, reintento de 429 y la suma de worklogs. No necesita credenciales reales.

## Informe diario desde Jira

Dos formas de consultar el mismo informe, ambas de **solo lectura** (no se escriben worklogs ni en Jira ni en Tempo):

**En la interfaz:** `npm run dev` y abre **Mi actividad**. El servidor de Vite monta `/api/report`, así que las credenciales nunca llegan al navegador.
**En la terminal:** `npm run report` (o `npm run report -- --date 2026-11-27`, y `--json` para la salida cruda).

1. Copia `.env.example` a `.env` y rellena `JIRA_BASE_URL`, `JIRA_EMAIL` y `JIRA_API_TOKEN`.
2. Añade `TEMPO_API_TOKEN` para ver el tiempo. Es imprescindible: Tempo guarda sus worklogs en Jira a nombre de su cuenta de servicio, así que el autor real solo se conoce consultando la API de Tempo. Se crea en **Tempo → Settings → Data Access → API Integration → New Token**, con scope **Worklogs / View**. El token se muestra una sola vez y caduca a los 30 días por defecto.

El **punto de color** junto a la clave indica el origen: verde = registrada hoy, azul = trabajada sin tiempo imputado, gris = asignada sin actividad. Las columnas **HOY** y **TOTAL** muestran lo imputado ese día y el acumulado de la incidencia hasta esa fecha, leído de Tempo en una sola consulta con todos los ids. Las **flechas** junto al selector de fecha mueven un día atrás o adelante; hacia adelante se detienen en hoy. **ESTIMADO** es la estimación original de Jira (`timeoriginalestimate`); el tooltip añade lo que queda si difiere.

Junto a ella, **Qué hiciste** desglosa la actividad real: transiciones de estado, comentarios, worklogs y ediciones de campos.

**Notas por tarea:** el icono de nota al final del título abre una nota libre por incidencia —«aquí creo que van 1h 15m, pero no sé si todo el tiempo es de esta»—. Aparece en ámbar cuando existe y el texto sale al pasar el ratón por encima. Se guarda en `data/task-notes.json`, ignorado por git, y no toca Jira ni Tempo.

**Análisis del padre:** editar *Análisis Técnico*, *Análisis Funcional* o *PreAnálisis* (la pestaña de triaje) en un padre no toca a sus hijos, así que el AT o AF nunca aparecería como tocado. Vale igual para **HU** y para **BUG**: cada campo apunta al hijo cuyo título empieza por su prefijo, y si ese hijo no existe, el trabajo cae al **DES** del padre — un BUG sin AT ni AF marca su DES, que es donde acaba el trabajo. La columna lo explica (`vía DES de FOR-3535`, con el nombre del campo en el tooltip). Si el padre no tiene ni análisis ni DES, no se marca nada: Jira no tiene un campo que distinga AT de AF, solo la convención del título. Se calcula leyendo el changelog y los comentarios de cada incidencia tocada y filtrando por tu `accountId` y el día. Cuando solo aparece `edición de campos`, sabes que no hubo trabajo real: un cambio de etiqueta o de título cuenta igual para Jira, pero no para ti.

La celda se recorta por ancho; el **tooltip** añade el recorrido de estados: `1 transición DOING→BLOCKED · edición de campos`. Con varias transiciones, todas en orden: `2 transiciones TO DO→DOING, DOING→DONE`.

**Tareas padre:** los tipos `HU`, `DT` y `Epic` solo agrupan trabajo, así que se ocultan salvo que tengan horas registradas. Se configuran en `JIRA_CONTAINER_TYPES` (separados por comas): si además quieres ocultar `BUG`, `SOP` o `Issue`, añádelos a esa lista.

**Daily fijada:** la subtarea `Daily` del sprint en curso —la que cuelga de la *Estructura Sprint* en progreso— se fija siempre la primera, con una chincheta, aunque ese día no hayas imputado en ella. No se cuela en *Sin imputar*: se fija para tenerla a mano, no para reclamarte tiempo.

**Tareas en curso:** las asignadas a ti en `DOING` que hoy no has tocado no se mezclan con la actividad del día. Viven en un cajón plegado, **En curso sin tocar hoy**, al final de la tabla de *Trabajado*, con su reloj para imputar. En cuanto les imputas tiempo dejan el cajón y suben a la actividad del día. Al día siguiente vuelven a bajar si no las has tocado.

**Doble clic** en una de esas filas la sube a mano sin imputar nada, para tenerla arriba mientras trabajas; doble clic en la fila ya subida la devuelve al cajón. La promoción se recuerda por día y se marca con una flecha.

Una fila promocionada **sí sugiere tiempo desde el inicio de la jornada**, porque no tiene actividad de hoy de la que tirar: al subirla estás diciendo «estoy en esta». Y se recorta a **lo que queda de jornada** —objetivo menos lo ya imputado hoy, en esta tarea o en otras—, porque no tiene sentido proponer seis horas cuando ya has registrado cuatro. El resto del cajón no sugiere nada, para no proponer seis horas en diez tarjetas a la vez.

**Orden del listado:** después, primero lo tuyo y luego lo asignado a otras personas o sin asignar. No se oculta nada —siguen ahí, con el nombre del asignado junto al título— pero queda fuera del camino principal.

### Imputar horas en Tempo

En **Mi actividad**, la columna **HOY** es el botón. Sin tiempo muestra un reloj naranja; con tiempo, la duración subrayada. Al pulsarla se abre el diálogo con lo registrado ese día.

En una **tarea padre** no hay reloj: solo agrupa trabajo. Se considera padre cualquier incidencia **con subtareas**, más los tipos contenedor aunque aún no las tengan (`HU`, `DT`, `Epic`); por eso también caen aquí los `BUG` y las `HU Técnica` con hijas. La celda muestra el tiempo sin dejar tocarlo y la API rechaza la escritura con `409`. La excepción es **`SOP`**, que sí lleva horas.

Debajo del reloj aparece a veces un **tiempo sugerido**. La lectura principal es **cuánto estuvo la incidencia en un estado activo hoy**: si entró en `DOING` ayer a las 17:51 y hoy la pasas a `DONE` a las 09:23, sugiere de las **08:00** a las 09:23. La hora de inicio se configura en **Configuración → Inicio de la jornada** y nada cuenta antes de ella. Si sigue activa, cuenta hasta el momento de mirar.

Si hoy no hubo cambios de estado, cae a la lectura secundaria: la suma de los huecos entre tus propios cambios, con cada hueco recortado a **45 minutos**. El tooltip dice la línea temporal exacta (`DOING 08:00→09:23 · 83 min`), así que siempre puedes ver de dónde sale el número.

Si la incidencia **es tuya**, sigue en `DOING` y el informe es del día de hoy, el último cambio queda abierto y se cuenta **hasta el momento de mirar**: una tarea en `DOING` desde las 08:19 lleva casi dos horas. La ventana abierta se corta en la jornada configurada del día.

Las demás filas pueden no mostrar nada, y es normal: si imputas en bloque (cinco incidencias a las 10:02) o la tarea ya está terminada, no hay intervalo que leer y no se inventa nada. Menos de un minuto tampoco se enseña: es ruido de dos clics seguidos.

- Cada registro se puede **editar** (horas, minutos, descripción) y, si lo creó Bita, **borrar**.
- Si solo hay un registro, el diálogo se abre directamente en edición.
- Al guardar se lee el worklog actual antes de reescribirlo, para no perder hora de inicio ni atributos. La facturación se reenvía para conservarla; si tu cuenta no puede fijarla y Tempo responde `403`, se reintenta sin ese campo: editar horas o descripción no puede depender de un permiso que no tienes.

- Antes de escribir se consulta Tempo: si la incidencia ya tiene tiempo ese día, pide confirmación explícita (no bloquea, avisa).
- Cada worklog creado se anota en `data/worklogs-log.json` con su `tempoWorklogId`.
- Solo esos se pueden borrar desde la interfaz. Un worklog creado en Tempo o en Jira nunca se toca.
- Si el periodo está cerrado o el token no tiene permiso de escritura, Tempo devuelve un error con su mensaje y no se escribe nada a medias.
- Tempo limita cuánto se puede retroceder en la fecha: sirve para hoy o ayer, no para rellenar meses atrás.

### Radar

La pantalla **Radar** lista los comentarios de Jira de los últimos 14 días donde te nombran de verdad. Arriba aparecen además las asignaciones de las últimas 48 horas, con quién te las pasó, el título de la tarea y un enlace **Ver** que la abre en Jira.

Los dos bloques —asignaciones y menciones— comparten la misma forma: cabecera azul con el contador y cuerpo blanco con las filas. No se fía de una búsqueda de texto: descarga cada comentario y comprueba que el nodo `mention` del ADF apunta a tu `accountId`. Un comentario tuyo no cuenta.

Se revisa **cada minuto** en segundo plano, desde cualquier pantalla, y también al volver a la pestaña. Cuando entra una mención nueva aparece un aviso abajo a la derecha y un contador rojo en la campana y en el menú lateral.

La lista **no se reemplaza** al actualizar: se fusiona por id y solo se montan las filas nuevas, que aparecen arriba. El sondeo vive en un único proveedor (`MentionsProvider`), así que la cabecera y la pantalla comparten estado y no hay peticiones duplicadas.

El estado de lectura se guarda en `localStorage` (`bita.mentions.seen.v2`) y **solo cambia cuando pulsas Marcar leídas**. Las pendientes llevan un punto azul, la etiqueta "nueva" y un fondo tenue; al marcarlas, la fila parpadea en verde y el contador desaparece.

El estado de lectura empieza **vacío**: todo lo que no hayas marcado aparece como nuevo. El primer chequeo de cada sesión **no dispara avisos emergentes**, solo siembra: al abrir la app verás el contador de la campana, no una lluvia de toasts por menciones antiguas. El aviso salta con lo que llega mientras trabajas.

### Asignaciones

La campana de la cabecera cuenta también las tareas que un compañero te ha asignado en las últimas **48 horas**. El aviso emergente dice quién te la pasó, y en **Mi actividad → Asignadas** esas filas llevan la etiqueta `nueva`.

Jira no tiene filtro «asignada por», así que se prefiltra con `assignee = currentUser() AND updated >= -2d` —asignar actualiza la incidencia— y la certeza sale del `changelog`: una entrada de `assignee` con `to` = tu cuenta y autor distinto de ti. Si te la asignas tú, no avisa. No hay botón de «marcar como leído»: «nueva» significa «en las últimas 48 horas» y se apaga solo.

La pestaña **Asignadas** se agrupa por sprint: primero el activo, después el resto por volumen de trabajo, y el backlog (`Sin sprint`) al final.

Esa pestaña es **la cola abierta de hoy**, no un histórico: al consultar un día pasado desaparece, junto con su tarjeta. Jira no guarda «lo que tenía asignado aquel día», y sin reconstruir el changelog cualquier otra cosa sería inventada.

### Pendientes

La pantalla **Pendientes** recoge los cabos sueltos que no son tickets: llamar a soporte, pedir un alta, avisar de algo. Se añaden con una línea de texto, se marcan con un clic y quedan en **Hechos**, desde donde se pueden devolver a la lista.

Vive fuera de Jira a propósito: si algo necesita seguimiento serio, es una incidencia. Aquí solo lo que se perdería por no apuntarlo. Se guarda en `data/tasks.json`, ignorado por git.

### Anotaciones

La pantalla **Anotaciones** es un cuaderno de campo: apuntas rápido lo que ves mientras pruebas y sigues. No se marca ni se cierra, se acumula.

Hay una **incidencia activa** en el selector *Para*: se elige una vez y las siguientes notas van ahí sin repetir la clave. Se recuerda entre sesiones, y pulsar la etiqueta de un grupo también la fija. Si escribes otra clave al principio (`FOR-1234:`), esa manda y pasa a ser la activa.

La lista se **agrupa por tarea**, para poder llevar varios QA a la vez sin mezclar hallazgos. El grupo con la anotación más reciente queda arriba y *Sin incidencia* al final.

**Descargar Word** genera un `.docx` con una **lista numerada** por tarea, en orden de escritura y sin fechas: título, grupo por incidencia y las anotaciones numeradas desde 1 en cada grupo.

Vive en `data/notes.json`, ignorado por git. El `.docx` se construye sin dependencias: es un ZIP con el XML de Word dentro, con las entradas sin comprimir — un formato válido que Word abre sin avisos.

### Jornada laboral

En **Configuración** defines las horas objetivo de cada día de la semana y la **hora de inicio de la jornada**, que es el primer instante que cuenta al sugerir tiempo. Por defecto: 8 h de lunes a jueves y 7 h el viernes, fines de semana a 0. Se guarda en `data/settings.json` (ignorado por git).

El Dashboard muestra una barra con lo imputado frente al objetivo de hoy y cuánto falta. Mi actividad repite el dato para la fecha consultada. Un día con 0 h objetivo se trata como no laborable: no hay barra ni exigencia.

Las credenciales las lee únicamente el proceso de Node. Nunca se exponen al navegador, ni se guardan en `localStorage`, ni se imprimen en la salida. Con `npm run preview` funciona igual, sirviendo el build.

## Persistencia
No hay datos locales. La actividad y el tiempo se consultan a Jira y Tempo en cada visita mediante `/api/report`, y solo se muestran.

## Estado
- [x] Estructura inicial React + Vite
- [x] Mi actividad como única pantalla: tocadas, sin imputar y asignadas
- [x] Datos reales de Jira (sin datos de demostración)
- [x] Jornada laboral configurable y progreso de imputación
- [x] Imputar horas en Tempo desde la interfaz
- [x] Informe diario de solo lectura en la terminal (`npm run report`)
- [x] Conexión segura: API local, credenciales fuera del navegador
- [x] Pendientes fuera de Jira (llamadas, recados)
- [x] Anotaciones de QA con descarga en Word
- [ ] Informes semanales y mensuales

## OpenCode
Abre OpenCode desde la raíz del proyecto. Lee `AGENTS.md` antes de modificar código.