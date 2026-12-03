@echo off
rem 三个 .bat 在找不到 node 命令时调用：说明 + 可用 winget 自动安装 Node.js LTS
echo.
echo 没找到 Node.js。CC伴读 需要 Node.js 18 或更高版本。
echo Node.js was not found. CC Reader needs Node.js 18 or newer.
where winget >nul 2>nul || goto manual
choice /c YN /m "现在用 winget 自动安装 Node.js 吗 / Install Node.js with winget now"
if errorlevel 2 goto manual
winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
echo.
echo 装好后请关掉这个窗口，重新双击刚才那个文件（新装的 Node.js 在新窗口里才找得到）。
echo When it's done, close this window and double-click the same file again.
pause
exit /b 1
:manual
echo 请到 https://nodejs.org 下载 LTS 版安装，装好后重新双击刚才那个文件。
echo Please install the LTS version from https://nodejs.org, then double-click the same file again.
pause
exit /b 1
