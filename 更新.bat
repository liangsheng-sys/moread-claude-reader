@echo off
chcp 65001 >nul
cd /d "%~dp0"
rem 一键更新：检查 GitHub 上的新版本，列出更新内容，按回车更新（见 scripts\update.mjs）
rem 没装 Node.js 时提示并可自动安装（scripts\no-node.bat）（这里不先装组件：组件坏了正要靠更新来修）
rem 命令放在一个括号块里：cmd 先把整块读完再执行，一键更新途中这个 .bat 被换掉也不会乱
(
  where node >nul 2>nul || (call scripts\no-node.bat & exit /b)
  node scripts\update.mjs
  pause
  exit /b
)
