@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Narrative Kernel Lab
set "LAB_ROOT=%~dp0"
if exist "%LAB_ROOT%scripts\launch-lab.mjs" goto found
set "LAB_ROOT=%~dp0narrative-kernel-lab\"
if exist "%LAB_ROOT%scripts\launch-lab.mjs" goto found
set "LAB_ROOT=%USERPROFILE%\Desktop\narrative-kernel-lab\"
if exist "%LAB_ROOT%scripts\launch-lab.mjs" goto found
set "LAB_ROOT=%OneDrive%\Desktop\narrative-kernel-lab\"
if defined OneDrive if exist "%LAB_ROOT%scripts\launch-lab.mjs" goto found
echo Project not found. Put this launcher inside the narrative-kernel-lab folder.
goto failed

:found
cd /d "%LAB_ROOT%" || goto failed
set "LAB_NODE=%ProgramFiles%\nodejs\node.exe"
if exist "%LAB_NODE%" goto launch
set "LAB_NODE="
for %%N in (node.exe) do set "LAB_NODE=%%~$PATH:N"
if defined LAB_NODE goto launch
echo Node.js 24 was not found. Install Node.js 24 and try again.
goto failed

:launch
echo Starting Kernel Lab from "%CD%"
"%LAB_NODE%" scripts\launch-lab.mjs
if not errorlevel 1 exit /b 0
:failed
echo Kernel Lab could not start. Please keep the error above for troubleshooting.
pause
exit /b 1
