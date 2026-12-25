@echo off
title OLMS performance test (300 users)
cd /d "%~dp0"
if not exist logs mkdir logs
if exist logs\perf-done.txt del logs\perf-done.txt
echo Load test: 300 simultaneous users for about 75 seconds (SRS PR-01, PR-02, PR-07)...
docker compose --profile test run --rm --no-deps perf-tests > logs\perf.log 2>&1
type logs\perf.log
echo.
echo Report: tests\report\perf-report.md
echo done > logs\perf-done.txt
timeout /t 15
