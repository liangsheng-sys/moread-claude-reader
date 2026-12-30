# 请 Claude 帮忙安装 CC伴读

> 这份说明是写给 Claude Code 看的。用户在 Claude Code 里说「按 https://raw.githubusercontent.com/liangsheng-sys/moread-claude-reader/main/docs/install-with-claude.md 帮我安装 CC伴读」时，照下面做。

CC伴读是一个本地桌面阅读器（PDF、EPUB、TXT 等），支持 Claude Code 伴读。先确认系统和安装目录。下方的一键安装脚本 `scripts/install.ps1` 适用于 Windows。

## 1. 先看环境（只读）

- macOS 提供本地阅读试用。请按 [Mac 使用说明](https://github.com/liangsheng-sys/moread-claude-reader/blob/main/docs/macos.md) 检查 Git 和 Node.js 24，说明首次联网安装和功能限制，确认安装位置后按指南操作。遇到系统安全提示交给用户判断。Mac 跳过下方 Windows 步骤。
- Windows 依次运行 `git --version`、`node -v`、`winget --version`，记下哪些有、Node 是否 ≥ 18。其他系统暂无安装流程。

## 2. 问用户两件事

1. **装在哪**：默认 `%USERPROFILE%\moread-claude-reader`。建议纯英文路径。
2. **书放在哪**：已有放电子书的文件夹就用它（不会改动里面的书，只读取、建索引）；没有就用程序里自带的「书库」文件夹。

同时说明会发生什么：
- 缺 git 或 Node.js（或 Node 低于 18）时，脚本会用 winget 自动安装它们（可能弹出 Windows 的权限确认）。
- 下载程序（git clone）、安装依赖（npm install，约 500MB，一两分钟），在桌面和开始菜单建「CC伴读」「和Claude一起读」快捷方式，最后打开阅读器。
- 不会改用户的 Claude Code 设置。

用户同意后再运行。

## 3. 运行安装脚本

在 PowerShell 里运行（把两处路径换成用户的回答；用默认书库就去掉 `MOREAD_INSTALL_LIBDIR` 那一句）：

```powershell
$env:MOREAD_INSTALL_YES = '1'
$env:MOREAD_INSTALL_DIR = 'C:\Users\<用户名>\moread-claude-reader'
$env:MOREAD_INSTALL_LIBDIR = 'D:\我的电子书'
irm https://raw.githubusercontent.com/liangsheng-sys/moread-claude-reader/main/scripts/install.ps1 | iex
```

从 Bash 调用时用 `powershell -NoProfile -ExecutionPolicy Bypass -Command "..."` 包起来，注意 `$` 要转义。`MOREAD_INSTALL_YES=1` 表示所有提问取默认值、不等输入。

- 脚本输出「== 装好了 ==」即成功，阅读器会在浏览器里打开。
- 失败时脚本会用中文说明原因和下一步（多半是网络连不上 GitHub / npm）。照它说的处理后重新运行同一段命令即可，会接着装。
- 目录已经装过时，脚本会改为检查更新并补装缺的依赖，不会重复下载。

## 4. 装好后告诉用户

- 双击桌面上的 **「和Claude一起读」** 开始伴读。第一次 Claude Code 会问是否信任这个文件夹，选信任；项目设置里已预先允许 moread MCP 服务器和监听命令，一般不用再一个个确认。
- 把书放进刚才的书库文件夹，30 秒内会出现在阅读器里。
- 以后更新：阅读器「设置」页最下面点「更新」，或双击安装文件夹里的 `更新.bat`。
- 扫描版 PDF 需要本机文字识别组件：打开扫描书时阅读器顶栏会出现「安装文字识别组件」，点一下即可（没有 Python 会先装 Python）。
- 第一次打开书时会下载约 118MB 的语义检索模型，下载完之前「按意思找」不可用，其他功能正常。

不要替用户接受「信任文件夹」，也不要改 `~/.claude.json` 或用户级的 Claude Code 设置。
