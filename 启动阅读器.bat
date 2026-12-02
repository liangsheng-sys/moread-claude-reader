@echo off
chcp 65001 >nul
cd /d "%~dp0"
rem 没装 Node.js 时提示并可自动安装（scripts\no-node.bat）；组件（npm 依赖）缺了自动装（scripts\ensure-deps.mjs）
rem 命令放在一个括号块里：cmd 先把整块读完再执行，一键更新途中这个 .bat 被换掉也不会乱
(
  where node >nul 2>nul || (call scripts\no-node.bat & exit /b)
  node scripts\ensure-deps.mjs || (pause & exit /b)
  node scripts\launch.mjs
  timeout /t 3 >nul
  exit /b
)
