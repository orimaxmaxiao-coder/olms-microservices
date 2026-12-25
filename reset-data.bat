@echo off
cd /d "%~dp0"
echo This deletes ALL data in the 9 databases and restores the seed data.
pause
docker compose down -v
docker compose up -d --build
echo Done. Open http://localhost:8080
pause
