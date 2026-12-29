# 在 Mac 上试用 CC伴读

[English quick start](#macos-quick-start)

## 第一次打开

1. 从 [Node.js](https://nodejs.org/) 安装与芯片匹配的 Node.js 24，再打开一个新终端。把含有 `package.json` 的程序目录放在自己能写入的位置。请在这台电脑上安装依赖，别从另一台机器复制 `node_modules`。
2. 双击 **启动阅读器.command**。第一次需要联网安装组件，完成后自动用默认浏览器打开书库。也可以在终端输入 `cd `，把程序目录拖入终端，回车后执行下面两条命令。
3. 通过「加书」选择文件，或把书拖到书库页面。也可以把书放进程序目录下的 `书库`，点「重新扫描」。先试读几页，再回书库确认进度。

```sh
node scripts/ensure-deps.mjs
node scripts/launch.mjs
```

没有自动打开时，访问终端显示的网址，默认是 [127.0.0.1:8848](http://127.0.0.1:8848/)。服务只监听本机。关闭网页后，服务仍在后台。要完全退出，先在阅读器关闭伴读，等文件复制完成，再在程序目录执行 `node scripts/launch.mjs --stop`。

## 伴读

只读书可以跳过。需要伴读时，先在终端里单独运行想用的命令，完成该工具的登录和必要授权。命令分别为 Claude 的 `claude`、Gemini 的 `agy`、Codex 的 `codex` 和 Pi 的 `pi`。确认能运行后退出该工具，在阅读器设置里选后端。Claude 的项目 MCP 默认连接 8848，请使用默认端口。

点页面里的启动按钮，或双击 **和Claude一起读.command**。双伴读会分别启动 Claude 和 Gemini。要从已有终端启动，在阅读器运行时执行 `node scripts/companion.mjs --backend pi`，最后一个参数也可改成 `claude`、`agy`、`codex`。工具授权、用量和费用由各自的账号决定。

## 遇到问题

| 现象 | 处理 |
| --- | --- |
| 双击没有执行权限 | 确认文件来源后，在程序目录执行 `chmod u+x 启动阅读器.command 和Claude一起读.command`，或用上面的终端命令。 |
| 找不到 Node 或伴读命令 | 在终端执行 `command -v node npm claude agy codex pi`，检查所需的程序。用版本管理器时，从能找到它的终端启动阅读器。变更 PATH 后先停止再启动服务。 |
| 启动失败或书库没内容 | 查看 `data/server.log`，检查项目和数据目录可写、书库目录可读，以及终端对书库所在文件夹的访问权限。端口被另一份阅读器占用时，先核对安装位置。 |
| 换芯片或更新 Node 后 PDF 无法打开 | 停止服务，在程序目录运行 `npm ci --include=optional`，它会重装依赖。再执行上面的两条启动命令。 |
| 想改书库或备份 | 在 `config.local.json` 设置 `libraryDir` 为书库的绝对路径。停止服务后一起备份 `data`、书库和本机配置。移除文件请使用访达。 |
| 更新没有完成 | Git 安装版可在终端运行 `node scripts/update.mjs`，日志在 `data/update.log`。测试分支请等正式版发布后再更新。 |

### 扫描版 PDF

OCR 可选。建议安装匹配本机芯片的 Python 3.12。准备好 Python 后，在程序目录运行以下命令。将 `"ocr": {"python": "./.venv/bin/python"}` 作为一个字段合并进 `config.local.json`，保留已有设置，然后重启阅读器。如果提示找不到 Python，请先检查该路径是否指向创建好的虚拟环境。相对路径以程序目录为准。

```sh
python3 -m venv .venv
.venv/bin/python -m pip install --prefer-binary rapidocr onnxruntime pypdfium2
```

打开扫描版 PDF 后点「识别文字（OCR）」。识别完成后，在书内搜索一段原文，检查能否跳回对应页面。

### 手机与系统功能

- Mac 暂不提供 Windows 计划提醒、开机启动、快捷方式、回收站和从手机唤醒阅读器。阅读器开着时才可连接。
- 当前发布清单只有 Windows 连接程序。Mac 需等待相应芯片的连接程序发布。设置里提示「尚未发布」时请勿使用 Windows 的可执行文件。手机阅读不影响电脑本地阅读。
- iPhone 可以先连接 Windows 主机。在电脑「设置 → 手机阅读」开启连接，按页面提示登录 Tailscale，在手机连上同一网络后用 Safari 打开页面给出的网址。请保持电脑唤醒。
- 在 Safari 打开书库后，可用分享菜单中的「添加到主屏幕」。清单将入口设在书库。断网期间未发出的操作保存在当前浏览器的本地存储中，请先在原入口确认同步完成，再切换入口或清除数据。主屏幕独立窗口和真机网络切换仍待实测。

## macOS quick start

Install Node.js 24 for your Mac. Use a writable copy of the project. Double-click **启动阅读器.command**, or run `node scripts/ensure-deps.mjs` followed by `node scripts/launch.mjs` from the project directory. The first run needs network access. Open the printed loopback URL if the browser does not open automatically. Choose files in the browser or drag them onto the library. Use Finder to remove files.

For optional AI features, sign in to your chosen CLI in Terminal first. Use the reader's launch button or run `node scripts/companion.mjs --backend pi` with `pi`, `codex`, `claude` or `agy`. Use the default port for Claude. Stop companions before running `node scripts/launch.mjs --stop`. Check `data/server.log` for startup errors.

OCR requires a manual Python setup. System reminders, login startup, shortcuts and phone wake are unavailable. Mac phone access requires a matching connector release. The published connector currently targets Windows only.
