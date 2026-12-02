@echo off
chcp 65001 >nul
cd /d "%~dp0"
rem 一键更新：检查 GitHub 上的新版本，列出更新内容，按回车更新（见 scripts\update.mjs）
rem 命令放在一个括号块里：cmd 先把整块读完再执行，一键更新途中这个 .bat 被换掉也不会乱
(
  node scripts\update.mjs
  pause
  exit /b
)
