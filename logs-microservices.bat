@echo off
cd /d "%~dp0"
if not exist logs mkdir logs
docker compose ps > logs\compose-ps.txt 2>&1
docker compose logs --no-color --tail 80 > logs\all-services.log 2>&1
echo saved > logs\logs-done.txt
