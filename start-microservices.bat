@echo off
title OLMS microservices
cd /d "%~dp0"
if not exist logs mkdir logs
echo Building and starting all containers (first time downloads images, takes several minutes)...
docker compose up -d --build > logs\compose-up.log 2>&1
docker compose ps > logs\compose-ps.txt 2>&1
type logs\compose-ps.txt
echo.
echo Website:  http://localhost:8080
echo RabbitMQ: http://localhost:15672  (guest / guest)
echo done > logs\started.txt
timeout /t 10
