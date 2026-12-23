@echo off
chcp 65001 >nul
cd /d "%~dp0"
rem 伴读模式：Claude 用 Monitor 监听阅读器，「问 Claude」和主动陪读任务实时到达（见 .claude\skills\companion）
rem 启动脚本按阅读器设置里的「阅读风格」「伴读角色」选好 output style，再运行 claude "/companion"（只影响这次伴读）
rem 没装 Node.js 时提示并可自动安装（scripts\no-node.bat）；组件（npm 依赖）缺了自动装（scripts\ensure-deps.mjs）
rem 命令放在一个括号块里：cmd 先把整块读完再执行，一键更新途中这个 .bat 被换掉也不会乱
(
  where node >nul 2>nul || (call scripts\no-node.bat & exit /b)
  node scripts\ensure-deps.mjs || (pause & exit /b)
  node scripts\companion.mjs %*
  if errorlevel 1 pause
  exit /b
)
