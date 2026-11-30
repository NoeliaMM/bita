#!/usr/bin/env bash
# Arranca Bita y abre el navegador cuando el servidor ya responde.
# Ctrl+C lo detiene.
set -uo pipefail

cd "$(dirname "$0")/.." || exit 1

# nvm no se carga en shells no interactivos; lo cargamos aquí para que el
# script funcione igual desde un .cmd de Windows o desde una terminal normal.
if [ -s "$HOME/.nvm/nvm.sh" ]; then
  . "$HOME/.nvm/nvm.sh"
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "No encuentro npm. Revisa la instalación de Node (nvm)."
  exit 1
fi

URL="http://localhost:5174/"

if [ ! -f .env ]; then
  echo "Falta el archivo .env."
  echo "Copia .env.example a .env y rellena JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN y TEMPO_API_TOKEN."
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "Faltan las dependencias. Ejecutando npm install..."
  npm install || exit 1
fi

npm run dev &
server_pid=$!

cleanup() {
  kill "$server_pid" 2>/dev/null
}
trap cleanup EXIT INT TERM

for _ in $(seq 1 60); do
  if curl -sf -o /dev/null "$URL"; then
    break
  fi
  if ! kill -0 "$server_pid" 2>/dev/null; then
    echo
    echo "El servidor se ha detenido. Revisa los mensajes de arriba."
    exit 1
  fi
  sleep 0.5
done

if [ "${BITA_NO_OPEN:-}" != "1" ] && command -v powershell.exe >/dev/null 2>&1; then
  powershell.exe -NoProfile -Command "Start-Process '$URL'" >/dev/null 2>&1
fi

echo
echo "Bita en $URL"
echo "Pulsa Ctrl+C para detenerlo."
wait "$server_pid"
