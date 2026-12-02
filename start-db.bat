@echo off
REM Starts the 3 replica set nodes (primary 27017, secondary 27018, arbiter 27019)
REM and opens a ready-to-use PowerShell. Double-click it, from the repo root.
REM Adjust MONGO_HOME if MongoDB and mongosh live somewhere else.
set "MONGO_HOME=D:\Mongo"
set "PATH=%PATH%;%MONGO_HOME%\server\bin;%MONGO_HOME%\mongosh\bin"
cd /d "%~dp0"

if not exist secrets\mongo-keyfile (
  echo ERROR: secrets\mongo-keyfile not found. Follow step 1 of section 5 of the README.
  pause
  exit /b 1
)
if not exist data\node1 mkdir data\node1
if not exist data\node2 mkdir data\node2
if not exist data\arbiter mkdir data\arbiter

start "mongod 27017 (primary)"   cmd /k mongod --config config\mongod-27017.conf
start "mongod 27018 (secondary)" cmd /k mongod --config config\mongod-27018.conf
start "mongod 27019 (arbiter)"   cmd /k mongod --config config\mongod-27019.conf

echo Waiting for the nodes to start...
timeout /t 8 /nobreak >nul
start "mi-e-store shell" powershell -NoExit -ExecutionPolicy Bypass -File "%~dp0tools\shell.ps1"
