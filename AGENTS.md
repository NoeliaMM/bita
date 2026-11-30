# Bita — instrucciones para OpenCode

## Objetivo
Bita es una aplicación web personal para consultar y resumir el tiempo dedicado a incidencias de Jira y otras actividades.

## Stack actual
- React + Vite
- JavaScript (no TypeScript, salvo petición expresa)
- Tailwind CSS 4
- React Router
- lucide-react
- Recharts
- Persistencia inicial mediante localStorage

## Principios de trabajo
1. Prioriza soluciones pequeñas y fáciles de entender. Evita sobrearquitectura.
2. Mantén los componentes reutilizables, pero no crees abstracciones prematuras.
3. Usa JavaScript y componentes funcionales de React.
4. Toda la interfaz debe estar en español.
5. Mantén un diseño SaaS moderno, limpio, responsive y accesible.
6. No añadas dependencias sin una razón clara.
7. Antes de terminar, ejecuta `npm run build` y corrige los errores.
8. No inventes integraciones ni afirmes que Jira está conectado si no lo está.
9. Los datos de demostración deben identificarse como tales.
10. No guardes secretos ni tokens de Jira en el frontend, localStorage o variables `VITE_*`.

## Persistencia
La aplicación no guarda actividades: se leen de Jira en cada visita y solo se muestran. No hay `localStorage` para datos de actividad.

Las credenciales viven en `.env` y solo las lee el proceso de Node (`server/`). El navegador nunca las recibe.

## Integración con Jira
La aplicación **lee** de Jira y Tempo sin límites: actividad, asignaciones y horas.

La única escritura es **imputar horas en Tempo**, y solo cuando el usuario lo pide explícitamente desde la interfaz:
- antes de escribir se comprueba si esa incidencia ya tiene tiempo ese día (409 + confirmación),
- se guarda cada `tempoWorklogId` creado en `data/worklogs-log.json`,
- solo se pueden borrar los worklogs de ese registro; nunca los creados en Tempo o Jira.

Nunca expongas un API token en el navegador, en `localStorage` ni en variables `VITE_*`. Toda llamada autenticada pasa por el middleware `/api`, montado en el servidor de Vite (`vite.config.js`).

## Comandos
- `npm install`: instalar dependencias.
- `npm run dev`: arrancar desarrollo.
- `npm run build`: comprobar compilación.
- `npm run preview`: previsualizar build.

## Alcance
La lectura de Jira y Tempo es libre. La escritura se limita a crear worklogs en Tempo bajo demanda explícita del usuario, con comprobación de duplicados y registro local para poder deshacer. No implementar nada más que escriba en Jira o Tempo mientras no se pida.