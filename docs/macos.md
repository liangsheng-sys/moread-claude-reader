# 在 Mac 上试用 CC伴读

[Mac 快速开始](#用-git-安装) · [iPhone Safari](#iphone-safari) · [English quick start](#macos-quick-start)

从 1.15.0 起，Mac 和 Windows 共用同一个版本。Mac 可以在本机读书、写批注和使用伴读。**手机阅读目前需要一台 Windows 电脑**。如果你只想用 iPhone 读书，请直接看 [iPhone Safari](#iphone-safari)。

## 第一次打开

**如果用 Safari 下载了 ZIP，先看这里。** 我们在 macOS 15（Intel）和 macOS 26（Apple Silicon）上测试过。Safari 从本机下载并自动解压测试包后，双击「启动阅读器.command」时，两台 Mac 都提示 Apple 无法验证该文件是否含有恶意软件。测试在提示处停止。这个版本尚未提供经过 Apple 公证的安装包。

遇到这类警告，请先取消，核对文件来源和完整性，并阅读 [Apple 的安全说明](https://support.apple.com/zh-cn/102445)。无法确认时请勿运行。下列步骤适用于你已确认可信、系统允许执行的副本。

### 用 Git 安装

推荐用 Git 安装，方便以后从「设置 → 版本与更新」升级。先安装 [Git](https://git-scm.com/downloads/mac) 和适合本机芯片的 [Node.js 24](https://nodejs.org/)，重新打开终端。确认项目来源后，在自己能写入的位置执行以下命令。每条命令成功后再执行下一条。

```sh
git clone https://github.com/liangsheng-sys/moread-claude-reader.git
cd moread-claude-reader
node scripts/launch.mjs --prepare
```

已有可信副本的读者可以直接进入含有 `package.json` 的目录，双击 **启动阅读器.command**，或在该目录的终端运行最后一条命令。首次运行需要联网安装组件，请在这台 Mac 上安装依赖，别从其他电脑复制 `node_modules`。

书库打开后，点「加书」选择文件，或把书拖到页面上。也可以把书放进程序目录下的 `书库`，点「重新扫描」。先试读几页，再回书库确认进度。

没有自动打开时，访问终端显示的网址，默认是 [127.0.0.1:8848](http://127.0.0.1:8848/)。服务只监听本机。关闭网页后，服务仍在后台。要完全退出，先在阅读器关闭伴读，等文件复制完成，再在程序目录执行 `node scripts/launch.mjs --stop`。

## 伴读

只读书可以跳过。需要伴读时，先在终端里单独运行想用的命令，完成该工具的登录和必要授权。命令分别为 Claude 的 `claude`、Gemini 的 `agy`、Codex 的 `codex` 和 Pi 的 `pi`。确认能运行后退出该工具，在阅读器设置里选后端。Claude 的项目 MCP 默认连接 8848，请使用默认端口。

点页面里的启动按钮，或双击 **和Claude一起读.command**。双伴读会分别启动 Claude 和 Gemini。要从已有终端启动，在阅读器运行时执行 `node scripts/companion.mjs --backend pi`，最后一个参数也可改成 `claude`、`agy`、`codex`。工具授权、用量和费用由各自的账号决定。

## 遇到问题

| 现象 | 处理 |
| --- | --- |
| 首次打开时系统提示无法验证来源或无法检查恶意软件 | 先取消，核对下载来源和文件完整性。遇到文件损坏或有害软件警告时停止使用该副本。详见 [Apple 的安全打开说明](https://support.apple.com/zh-cn/102445)。 |
| 系统询问能否访问「下载」「桌面」或「文稿」 | 核对申请访问的应用和书库位置。可在「系统设置 → 隐私与安全 → 文件和文件夹」查看相应应用的访问范围。只选择需要的位置，详见 [Apple 的文件夹访问说明](https://support.apple.com/zh-cn/guide/mac-help/mchld5a35146/mac)。 |
| 终端明确提示脚本没有执行权限 | 确认文件来源后，在程序目录执行 `chmod u+x 启动阅读器.command 和Claude一起读.command`，或用上面的终端命令。 |
| 找不到 Node 或伴读命令 | 在终端执行 `command -v node npm claude agy codex pi`，检查所需的程序。用版本管理器时，从能找到它的终端启动阅读器。变更 PATH 后先停止再启动服务。 |
| 提示「请检查记录目录的读写权限」 | 看终端列出的路径。检查记录目录及其中的 `books` 子目录能否读写，已有的 `paths.json` 和 `book-ids.json` 是否是可以打开的文件。它们关联书和阅读记录，请保留原文件，恢复访问后重新启动。 |
| 提示「请检查书库的读取权限」 | 确认书库所在磁盘已连接，配置的路径是文件夹，启动阅读器的终端能列出其中的书。 |
| 启动失败或书库没内容 | 查看 `data/server.log`，检查项目和数据目录可写、书库目录可读，以及终端对书库所在文件夹的访问权限。端口被另一份阅读器占用时，先核对安装位置。 |
| 换芯片或更新 Node 后 PDF 无法打开 | 停止服务，在程序目录运行 `npm ci --include=optional --replace-registry-host=registry.npmmirror.com` 重装依赖。再执行 `node scripts/launch.mjs --prepare`。 |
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

- Mac 暂不支持系统提醒、开机启动、快捷方式、从书库移到废纸篓和手机唤醒。
- 目前只发布了 Windows 手机连接程序。Mac 设置页会显示「此平台的手机连接程序尚未发布」。无需安装 Windows 的连接程序，电脑本地阅读可以照常使用。

### iPhone Safari

1. 在 Windows 电脑打开「设置 → 手机阅读 → 允许手机连接」，按提示登录 Tailscale。保持电脑唤醒，阅读器开着。
2. 展开「给手机装上」。在 iPhone 安装 Tailscale，登录同一账号并打开连接。跳过安卓安装码。用 Safari 打开下方「苹果手机或不想装应用」给出的网址。如果打不开，试试旁边的 IP 地址。
3. 想从主屏幕进入时，先回到书库，再点 Safari 的分享按钮，选择「添加到主屏幕」。如果显示「作为网页 App 打开」，保持开启，再点「添加」。找不到这项操作时可参考 [Apple 的操作说明](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/27/ios/27)。

**切换入口或清除浏览数据前先确认同步。** 断网时留在 Safari 的进度和批注，主屏幕窗口可能看不到。重新联网后，从原入口回到书库，等补发提示消失，再到电脑上核对最近的批注或进度。若提示书不在电脑上，请先把书放回书库。

Safari 和主屏幕图标都需要连上电脑才能打开新书。添加图标不会把书存到手机。已在 iOS 18.6 模拟器上验证 Safari 阅读、长按划线和主屏幕启动。真机、跨设备配对、锁屏和蜂窝网络切换仍待验证。

## macOS quick start

**Safari downloads.** On both test Macs (Intel on macOS 15 and Apple Silicon on macOS 26), Finder showed a warning that Apple could not verify the launcher was free of malware after Safari downloaded and unpacked the local test ZIP. We stopped at the warning. This preview does not include a notarized installer. Check the [Apple safety guidance](https://support.apple.com/en-us/102445) and proceed only with a verified copy you trust and are allowed to run.

Windows and Mac share one release. For local reading on Mac, install [Git](https://git-scm.com/downloads/mac) and [Node.js 24](https://nodejs.org/). Open a new Terminal window in a writable folder. Verify the source and run each command after the previous one succeeds.

```sh
git clone https://github.com/liangsheng-sys/moread-claude-reader.git
cd moread-claude-reader
node scripts/launch.mjs --prepare
```

For an existing trusted copy, double-click **启动阅读器.command** or run the last command in the project directory. The first run needs network access. Open the printed local URL if the browser does not open automatically. Choose files in the browser or drag them onto the library. Use Finder to remove files. Git installs can update from Settings → Version and updates.

Stop if macOS reports malware or damage. For a folder access request, check the requesting app and library location under [Files & Folders](https://support.apple.com/guide/mac-help/mchld5a35146/mac).

For optional AI features, sign in to your chosen CLI in Terminal first. Use the reader's launch button or run `node scripts/companion.mjs --backend pi` with `pi`, `codex`, `claude` or `agy`. Use the default port for Claude. Stop companions before running `node scripts/launch.mjs --stop`. Check `data/server.log` for startup errors.

OCR requires a manual Python setup. System reminders, login startup, shortcuts and phone wake are unavailable. Only Windows computers can currently host phone reading sessions.

### iPhone Safari quick start

On a Windows computer, enable phone access in Settings → Phone reading. Keep the computer awake and the reader running. Sign in to Tailscale on both devices with the same account. Connect Tailscale on your iPhone, skip the Android code and open the library URL in Safari. Try the displayed IP address if the name fails.

From the library, choose Share → Add to Home Screen for a shortcut. Opening a new book still requires a connection to the computer. Before switching between Safari and the shortcut or clearing browser data, reconnect from the original window and confirm your latest progress and annotations on the computer.

Reading, long-press highlighting and Home Screen launch were tested in the iOS 18.6 simulator. Physical iPhone pairing, lock-screen recovery and cellular handoff remain untested.
