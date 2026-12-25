@echo off
title OLMS automated tests
cd /d "%~dp0"
if not exist logs mkdir logs
echo [1/2] Unit tests (pure logic of each service)...
docker compose --profile test run --rm --no-deps unit-tests > logs\tests.log 2>&1
echo [2/2] Integration and system tests (API through the gateway)...
docker compose --profile test run --rm tests >> logs\tests.log 2>&1
type logs\tests.log
echo.
echo Reports: tests\report\unit-report.md and tests\report\test-report.md
echo done > logs\tests-done.txt
echo.
echo Press any key to close this window.
pause >nul
