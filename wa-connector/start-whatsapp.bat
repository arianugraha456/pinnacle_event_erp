@echo off
title Pinnacle ERP - WhatsApp
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js belum terpasang. Unduh versi LTS dari https://nodejs.org lalu jalankan lagi. & pause & exit /b 1)
if not exist node_modules (echo Memasang komponen, tunggu sebentar... & call npm install --omit=dev --no-audit --no-fund)
node index.js
pause
