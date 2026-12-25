@echo off
title OLMS fault isolation test
cd /d "%~dp0"
if not exist logs mkdir logs
echo Stopping forum-service and checking that the rest of the system still works...
docker compose stop forum-service > logs\resilience.log 2>&1
docker compose --profile test run --rm --no-deps -e PHASE=down tests node resilience.mjs >> logs\resilience.log 2>&1
echo Starting forum-service again...
docker compose start forum-service >> logs\resilience.log 2>&1
docker compose --profile test run --rm --no-deps -e PHASE=up tests node resilience.mjs >> logs\resilience.log 2>&1
type logs\resilience.log
echo.
echo Report: tests\report\resilience-report.md
echo done > logs\resilience-done.txt
timeout /t 15
