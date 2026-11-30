@echo off
title Bita - no cierres esta ventana
wsl.exe --cd /home/salutic/bita -e bash scripts/start.sh
echo.
echo Bita se ha detenido.
pause
