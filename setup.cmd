@echo off
rem Coding Study: double-click to install (or update) and open the app.
powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/XL9610/coding-study-machine/stable/install.ps1 | iex"
if errorlevel 1 pause
