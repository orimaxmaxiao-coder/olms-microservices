@echo off
title OLMS reset data
cd /d "%~dp0"
if not exist logs mkdir logs
echo Deleting ALL data in the databases and restoring the sample data...
docker compose down -v > logs\reset.log 2>&1
docker compose up -d --build >> logs\reset.log 2>&1
docker compose ps > logs\compose-ps.txt 2>&1
echo done > logs\reset-done.txt
echo Done. Open http://localhost:8080
timeout /t 10
