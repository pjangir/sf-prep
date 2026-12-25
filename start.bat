@echo off
cd /d "%~dp0"
where py >nul 2>nul && (py -3 server.py & goto end)
where python >nul 2>nul && (python server.py & goto end)
echo Python 3 is not installed. Get it from https://www.python.org/downloads/ and try again.
:end
pause
