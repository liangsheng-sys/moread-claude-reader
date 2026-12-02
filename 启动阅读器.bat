@echo off
chcp 65001 >nul
cd /d "%~dp0"
rem 命令放在一个括号块里：cmd 先把整块读完再执行，一键更新途中这个 .bat 被换掉也不会乱
(
  node scripts\launch.mjs
  timeout /t 3 >nul
  exit /b
)
