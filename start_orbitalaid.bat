@echo off
setlocal
title OrbitalAid Launcher
cd /d "%~dp0"

echo ========================================================
echo   ORBITALAID - Space Situational Awareness Launcher
echo ========================================================
echo.

if not exist ".venv\Scripts\python.exe" (
    echo [ERROR] Python virtual environment not found at .venv\Scripts\python.exe
    echo Run: python -m venv .venv ^&^& .venv\Scripts\pip install -r backend\requirements.txt
    pause
    exit /b 1
)

if not exist "node_modules" (
    echo [INFO] node_modules not found. Installing frontend dependencies...
    call npm install
    if errorlevel 1 (
        echo [ERROR] npm install failed.
        pause
        exit /b 1
    )
)

netstat -ano | findstr ":8001 " | findstr "LISTENING" >nul
if errorlevel 1 (
    echo [1/2] Starting FastAPI backend on http://127.0.0.1:8001 ...
    start "OrbitalAid Backend (FastAPI :8001)" cmd /k "cd /d ""%~dp0backend"" && ""%~dp0.venv\Scripts\python.exe"" -m uvicorn app.main:app --reload --port 8001"
    timeout /t 2 /nobreak >nul
) else (
    echo [1/2] FastAPI backend is already running on http://127.0.0.1:8001
)

netstat -ano | findstr ":5173 " | findstr "LISTENING" >nul
if errorlevel 1 (
    echo [2/2] Starting Vite frontend on http://localhost:5173 ...
    start "OrbitalAid Frontend (Vite :5173)" cmd /k "cd /d ""%~dp0"" && npm run dev"
) else (
    echo [2/2] Vite frontend is already running on http://localhost:5173
)

echo.
echo Both services are starting in separate windows:
echo   - Frontend : http://localhost:5173
echo   - Backend  : http://127.0.0.1:8001
echo   - API Docs : http://127.0.0.1:8001/docs
echo.
echo Close those two terminal windows to stop OrbitalAid.
echo.
timeout /t 3 /nobreak >nul
start "" "http://localhost:5173"
endlocal
