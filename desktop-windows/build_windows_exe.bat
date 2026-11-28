@echo off
setlocal
title TerraNova Intelligence v4.3.0 — Windows Portable EXE & Inno Setup 6 Builder

call "%~dp0build_windows_inno6.bat" %*
exit /b %errorlevel%
