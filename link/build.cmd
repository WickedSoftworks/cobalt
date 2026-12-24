@echo off
rem Builds Cobalt Link and puts it where Cobalt offers it for download.
cd /d "%~dp0"
cargo build --release || exit /b 1
if not exist dist mkdir dist
copy /y target\release\cobalt-link.exe dist\ >nul && echo Ready: %~dp0dist\cobalt-link.exe
