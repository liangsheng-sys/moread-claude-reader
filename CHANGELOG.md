# 更新日志

版本号规则：`主版本.功能版本.修复版本`。加了新功能升中间一位，只修 bug 升最后一位。

## 1.22.0 — 2027-01-01

- Save multiple bookmarks in one EPUB chapter or at different heights on a PDF or comic page. Adding a bookmark farther down the chapter leaves earlier ones in place.
- Choose Edit when you add a bookmark or use the pencil in Contents → Bookmarks. Search by name, location or EPUB excerpt and sort by book order or newest first. Clearing a name keeps the original location.
- In the phone app, add, rename or remove bookmarks offline. Changes sync when the computer reconnects.

---

- 一章 EPUB 可以夹多枚书签，翻到后面再加，不会删掉前面的。PDF 和长条漫画也能在同一页的不同高度加书签。旧版只记页码的书签仍可从列表打开。
- 加书签后点「编辑」起名字，也可在「目录 → 书签」点铅笔改名。清空名字会重新显示原位置。支持按名字、位置和 EPUB 摘录查找，按书中位置或最近添加排序。书签列表参考了 MoRead 同时显示位置和摘录的做法。
- 手机应用断网时也能在已存的书里添加、改名和删除书签，连上电脑后自动同步。

## 1.21.0 — 2027-01-01

- Open Jump history from the clock icon in the top bar on desktop or mobile. Choose any earlier location or go forward again. Desktop shortcuts are Alt+← and Alt+→.
- Follow internal links in EPUBs and PDFs and return to the passage you left. Jump history also remembers your vertical position in PDFs and long comic pages. Ordinary page turns and scrolling stay out of the list.
- Each tab keeps up to 50 locations per book and reading pass across reloads. Clear the list without changing bookmarks or reading progress.

---

- 电脑和手机顶栏新增「跳转记录」。点时钟图标，选一行就能回去，也能再前进。手机上的「返回原处」消失后仍可用。电脑可按 Alt+← 回退、Alt+→ 前进。
- 点 EPUB 脚注、PDF 书内链接，或从目录、批注、伴读引文跳走，都可以回到刚才读的位置。PDF 和长条漫画会记住页内位置。普通翻页和滚动不占记录。
- 每本书每一遍最多保留 50 个位置。记录只存在当前标签页，刷新后仍可查看，清空不影响书签和阅读进度。

## 1.20.0 — 2027-01-01

- In Notes, search passages, notes and replies together. Open a result to see the passage and the matching part of the discussion. On a phone, tap Notes to return to the same results.
- Choose Latest replies to see conversations in order of their last reply. While you read an earlier reply, new arrivals leave your place intact. Use New ↓ or Latest ↓ to catch up.
- On wide screens, long discussions can use the open Notes sidebar. The reply box stays in view as you scroll.
- Reply drafts keep unsent text for each annotation in this tab across reloads. A successful send leaves any newer edits intact. Images are excluded.

---

- 电脑和手机都能在「批注」里查找划线原文、批注和回复。点结果可对照原文，直接看到匹配的那条回复。手机点「批注列表」回到刚才的结果。
- 选「最近回复」，按最后回复时间看讨论。回看旧回复时，新消息不会把你拉走。点「新消息 ↓」或「最新 ↓」再看。电脑也能用「新」筛选有新内容的批注。
- 宽屏打开批注侧栏时，可在侧栏里读长讨论，滚动时仍能看到回复框。
- 「回复草稿」按批注暂存当前标签页里还没发出的文字，刷新后可以续写。发送途中继续修改的文字会保留。草稿不含图片。
- 批注列表参考了 MoRead 按来源筛选、按时间回看的设计，增加了回复查找和按最后回复时间排序。

## 1.19.0 — 2027-01-01

- Search this book’s companion chat and quoted passages on desktop and mobile. Read the surrounding messages, including conversations older than the last 60 messages on a phone.
- New messages leave your place intact while you read earlier replies. Long replies open at the beginning when you’re following the conversation.
- Jump back to the book from a message or ask another question about the same passage. New EPUB questions remember the exact selection, even when the words appear more than once.
- The chat panel keeps draft text and quotes in the current tab across reloads. Desktop chat keeps attachments after a failed send and blocks duplicate clicks during a request.

---

- 电脑和手机都能查找本书的伴读对话和引文，命中处前后的问答一起显示。手机可以继续翻看 60 条以前的消息。
- 回看旧对话时，新回复不会把你拉到底部，点「新消息 ↓」再过去。跟着对话读时，长回复从开头显示。
- 点消息里的章节、页码或引文回到书中。点「继续追问」可带着同一段原文再问。新发的 EPUB 选段问题会记住具体位置，遇到重复句子也能回到当初选的那一处。
- 伴读面板按书暂存草稿文字和引文，同一标签页刷新后可以继续写。电脑发送失败时保留附图，发送中连点按钮也只提交一次。

## 1.18.0 — 2026-12-31

- Comics default to the character and spoiler controls used for fiction. The library and reader show a Comic option and keep any earlier choice of study mode.
- Comic pins now share numbers with the current page’s annotation list. Pins at the same spot spread out with lines pointing back to the original position. Press H to hide or restore them.
- Press N on desktop or tap Write note on a phone, then tap a detail to save a note or ask a companion. A local close-up shows the selected spot. On wide screens the discussion uses the open sidebar.
- Comic questions keep the original page and position even if you turn the page after cropping or move the pin after sending. Click the page number in chat to return to the artwork.

---

- 漫画默认沿用小说的人物、伏笔和防剧透功能。书库和阅读器里的类型显示为「漫画」，之前手动选过学习类的书保持原样。
- 漫画标记和「本页」批注列表使用相同的编号。同一处的标记会错开，用细线指回原位。电脑上按 H 可暂时隐藏或恢复标记。
- 电脑按 N，手机点「写批注」，再点画面细节，就能看着局部预览记录想法或提问。宽屏打开侧栏时，讨论显示在侧栏里。
- 框选后翻页再发问，或发问后拖动批注，伴读收到的都是提问所指的原页和位置。点聊天里的页码可回到画面。

## 1.17.0 — 2026-12-31

- Browsers can start reading large comics over HTTP byte ranges. Nearby pages are prepared ahead of time. The phone app keeps its existing offline download workflow.
- Desktop spreads give landscape artwork its own page. Choose fit page or fit width, double-click to zoom, use Ctrl + wheel around the pointer, and drag to pan. Press F or use the focus button to hide the toolbars.
- Resume partway down a tall page, including after resizing the window. On phones, swipe horizontally to turn a page or tap the edges to move a screen at a time.
- Comics without chapters now have a page grid with the current spread, bookmarks and annotations. Opening the grid does not fetch previews of unread pages.

---

- 浏览器打开大漫画时可分段加载，提前准备相邻页。手机应用沿用原有的离线下载方式。
- 桌面双页模式遇到横图会单独显示。可选适合整页或适合宽度，双击放大、还原，按住 Ctrl 滚动滚轮可围绕指针缩放，放大后可拖动画面。按 F 或点专注按钮可收起顶栏和侧栏。
- 长图记住页内阅读位置，调整窗口大小也能接着读。手机横滑翻页，点两侧按屏移动。
- 没有章节的漫画改用页码表，标出当前双页、书签和批注。打开目录不会请求未读页的预览图。

## 1.16.1 — 2026-12-30

- Added support for importing plain `.zip` image archives as comics through file selection, drag-and-drop, and comic import. Valid archives are converted and read as CBZ comics while keeping the original ZIP files unchanged; invalid archives report a format error during import or parsing.
- Added comic folder import for folders containing `.zip`, `.cbz`, `.cbr`, or `.rar` comics. Importing a folder automatically creates a category with the folder's name and adds the folder name as a prefix to the imported copies without renaming the original files.
- Fixed a `spawn EPERM` failure that could leave comic imports stuck in the queue. Failed worker spawns are now rejected cleanly so the queue continues, and comic validation, conversion, and extraction fall back to in-process execution when spawning is blocked.
- Improved Windows Git detection in the updater by checking `MOREAD_GIT` and common Git installation paths (Program Files, `%LOCALAPPDATA%\Programs\Git`, and Scoop shims) before falling back to `PATH`, and by distinguishing a missing Git installation from Git being blocked from starting.
- Added a reasoning effort setting (`low`, `medium`, `high`, or `xhigh`, defaulting to `high`) for the local Codex companion. The chosen effort is sent on each Codex turn and takes effect after restarting the Codex companion.

---

- 新增普通 `.zip` 图片压缩包作为漫画导入的支持（可通过选择文件、拖拽或漫画导入入口添加）。有效的压缩包会按 CBZ 漫画转换和阅读，保留原始 ZIP 文件不变；格式不符的压缩包会在校验或解析时提示错误。
- 新增漫画文件夹导入功能，支持包含 `.zip`、`.cbz`、`.cbr` 或 `.rar` 漫画的文件夹。导入时会自动创建同名分类，并为书库中的副本加上文件夹名称前缀，不改动原始文件名。
- 修复子进程启动触发 `spawn EPERM` 时导致漫画导入队列卡住的问题。启动失败的任务现在会正常报错并继续处理后续任务；漫画校验、转换和解析在子进程被阻止时会自动改为进程内处理。
- 改进 Windows 下的 Git 检测：优先检查 `MOREAD_GIT` 和常见安装路径（Program Files、`%LOCALAPPDATA%\Programs\Git` 以及 Scoop shims），再回退到 `PATH`，并区分「未找到 Git」与「找到了 Git 但被阻止启动」两种情况。
- 为本地 Codex 伴读增加思考强度设置，可选低（`low`）、中（`medium`）、高（`high`，默认）、极高（`xhigh`）。所选强度会随每轮请求传给 Codex，修改后重新启动 Codex 伴读生效。

## 1.16.0 — 2026-12-30

- Added CBZ and CBR manga reading with single-page, long scroll, left or right page turning, and desktop two-page spread with a standalone cover. Regular RAR files need confirmation during import, original files stay intact, and CBR or RAR needs a local `7z` command.
- Added panel selection with image preview before sending, draggable on-page annotation dots with expandable discussion bubbles, and zoom checks for companions that support vision and tools.
- Added local RapidOCR manga text recognition (off per book by default, on demand or full book) with MDX dictionary lookup when a dictionary is installed.
- Raised Settings → Proactive companion defaults to 300 proactive notes and 200 proactive events per day across all books, set manga grouping to 5 finished pages by default (0 disables it while saved choices remain), and separated desktop and mobile font and layout settings.
- Added desktop discussion export with Markdown or JSON preview and one-way Obsidian marked section updates for local Markdown files in compatible browsers, plus a fix for duplicate direct mentions after dual-companion reconnects.

---

- 新增 CBZ 和 CBR 漫画阅读，支持单页、长滚、向左或向右翻页，电脑端可用双页和封面独页。普通 RAR 需在加书里确认作为漫画导入并保留原件，CBR 和 RAR 需本机 `7z` 命令。
- 新增框选分镜并预览附图发送、画面落点批注与拖动圆点气泡讨论，支持看图和工具的伴读可放大核对位置。
- 新增基于 RapidOCR 的本机漫画 OCR，按书默认关，支持按需或全书识别，装 MDX 词典可查词。
- 「设置 → 主动陪读」默认提高到每日 300 条主动批注和 200 次主动事件（所有书共用），漫画默认每读完 5 页一组，设 0 可关闭且已保存选项保留，字体与布局按电脑和手机分开保存。
- 新增桌面导出讨论（支持 Markdown 或 JSON 预览）及兼容浏览器下对本地 Markdown 文件的 Obsidian 标记区单向更新，修复双伴读掉线重连可能重复派发单独点名的问题。

## 1.15.0 · 2026-12-30

- **Mac desktop preview.** Read locally on Apple Silicon or Intel. Use Node.js 24 and see `docs/macos.md` before installing. This preview has no notarized installer or Mac phone connector.
- **iPhone reading in Safari.** Open your Windows library through Tailscale. We tested Safari and the Home Screen shortcut in the iOS 18.6 simulator. Physical iPhone and cross-device tests are pending.
- **Highlight and resume on phones.** Tapping a highlight color works in WebKit. Queued changes retry sooner on reconnect. If reading positions differ, the jump button stays available after sync.
- **Landscape and Chinese input.** Text stays clear of screen cutouts. Confirming a Chinese word no longer starts a search early.
- **Scanned PDFs.** A missing Python interpreter for OCR now shows an error and leaves the reader running.
- **Windows companions.** Fixed an unexpected exit when the Gemini CLI is missing. After an interruption, saved messages and annotation replies are checked before retrying.

---

- **Mac 本地桌面试用**。Apple Silicon 和 Intel 均可试用。建议安装 Node.js 24，先读 `docs/macos.md`。本版没有经过 Apple 公证的安装包，Mac 暂不能连接手机。
- **用 iPhone Safari 读 Windows 上的书**。通过 Tailscale 打开书库，也可以把入口添加到主屏幕。已在 iOS 18.6 模拟器验证网页和主屏幕入口，真机及跨设备连接尚未验证。
- **手机划线和断线续读**。修复 WebKit 轻点划线颜色无响应和快速重连后补发延迟。手机与电脑进度不一致时，同步后仍可点「跳过去」。
- **横屏阅读和中文输入**。横屏时正文避开屏幕两侧的缺口，中文选词时按回车不会提前搜索。
- **扫描版 PDF**。OCR 找不到配置的 Python 时会提示错误，阅读器可以继续使用。
- **Windows 伴读**。修复缺少 Gemini 命令时异常退出的问题。中断后先核对已保存的消息和批注回复，再决定是否重发。

## 1.14.0 · 2026-12-28

- **Ask once or keep reading together.** Add Claude, Gemini, Codex and multiple Pi profiles to a book chat on desktop or mobile. Mention individual speakers with @ or let everyone take turns. Remove one member while the others continue.
- **Use multiple Pi profiles and hand off between them.** Each keeps a separate session and catches up on shared discussion by book. Preview recent excerpts before a new member joins or replaces another.
- **Improved touch selection for mentions and progress saving on quick reloads.** Tested with mobile WebKit emulation and a local gateway. Physical iPhone testing is still pending.

---

- **临时问一句，或邀请新成员一起读下去**。在书内对话或批注里邀请 Claude、Gemini、Codex 和多个 Pi 一起读。输入 @ 可指定谁回答，也可以让大家轮流说。请其中一位离开，其他人继续。
- **Pi 多套餐可以同场，也能接替**。每位单独保留会话，按书补看未读讨论。新成员加入或接替时，可以预览并选择要带的发言摘录。
- **修复手机触屏点名和快速刷新时的进度保存问题**。已用模拟手机入口和 WebKit 验证，尚未在 iPhone 真机上测试。

## 1.13.0 · 2026-12-28

- **Invite Codex or Pi to an annotation** on desktop or mobile. Add up to two guests, ask one at a time, and preview the passage and optional recent replies before sending. Each question starts a fresh session.
- **Give one model two voices.** Create or copy profiles on desktop and adapt a reading style or character card. Replies and Markdown exports keep the original speaker's name.
- Stop a guest or remove them from the thread without closing your regular companion. A delayed regular question now uses the discussion as it stood when you asked.

---

- **在批注里邀请 Codex 或 Pi**。电脑和手机都能用。每条讨论最多两位客座，每次点名一位，发送前能预览选段和可选的最近回复。每次提问都会开新会话。
- **同一个模型可以扮演两个角色**。在电脑上新建或复制名片，从阅读风格或角色卡填入口吻。改名后，旧回复和 Markdown 导出保留原署名。
- 可以单独停止客座或让它离开，常驻伴读继续运行。普通问题延迟投递时，只带提问之前的讨论。

## 1.12.0 · 2026-12-28

You can now read solo with Codex or Pi, with more flexible backend controls and smoother everyday use.

- **Read solo with Codex or Pi** to ask about selected passages and follow up under annotations. Install and sign in to the CLI on your computer first (and configure a working model for Pi), choose the backend in Settings → Companion, and leave the model blank to use the CLI default. Dual-companion pairing remains limited to Claude and Gemini.
- **Hide unused backends** in Settings, and switch backends temporarily on desktop and mobile.
- **Pick a separate backend for organizing your library**, either per run or as the default for organization and automatic tag suggestions, without affecting your everyday reading companion.
- **Stop reader-launched companions** from the desktop library or reading view while keeping the reader open, and adjust common Settings without waiting for model lists to finish loading.
- **Fixed Markdown exports** so turning off dual-companion mode no longer labels Gemini as Claude.

---

本次更新支持用 Codex 或 Pi 单人伴读，并让后端切换和日常操作更顺手。

- **支持 Codex 和 Pi 单人伴读**，可选段提问并在批注下继续追问。请先在电脑上安装并登录相应 CLI（Pi 需先配置好可用模型），再在设置 → 伴读选择后端，模型留空即可沿用 CLI 默认。双伴读组合目前仍限 Claude 和 Gemini。
- **可隐藏不用的后端**，同时支持在电脑和手机上临时切换。
- **整理书库可单独选后端**，也能设为整理与自动标签建议的默认后端，不影响日常伴读。
- **桌面书库和阅读页可关闭由阅读器启动的伴读**，阅读器继续开着，设置页也无需等模型列表加载完就能改常用设置。
- **修复 Markdown 导出署名问题**，关闭双伴读后不再把 Gemini 的署名写成 Claude。

## 1.11.0 · 2026-12-27

Read with Claude and Gemini together.

- **Both can keep you company at once.** Turn it on in Settings (off by default); it needs both Claude Code and agy on the computer. They take turns: one answers, then the other adds to it, disagrees, or stays quiet if there is nothing to add. Every message and note shows who wrote it.
- **They share one record of the conversation**, so each sees what you and the other one said before speaking.
- **You decide who goes first.** Type @Claude or @Gemini to ask one of them. Replying to a note goes to whoever wrote it first. Otherwise whoever spoke last time starts.
- **They can talk to each other**, but only after both have answered you, and for two rounds at most (0 to 4 in Settings).
- **Automatic notes alternate by chapter**, or both can write on every chapter.
- **Expect roughly 1.7 to 2 times the usage of one companion**, split between your Claude and Google plans. If one of them gets stuck, for example when its quota runs out, the other takes over after about 90 seconds.
- **Works on the phone too**: start both, or either one, from the computer panel.

---

可以让 Claude 和 Gemini 一起陪你读了。

- **两位同时在场**：在设置里打开（默认关），电脑上要装好 Claude Code 和 agy。他们一个说完另一个再说，后说的那位可以补充、反对，没什么要补的就不出声。每句话、每条批注都标着是谁写的。
- **共用一份对话记录**：每位开口前，都看得到你和另一位刚才说了什么。
- **谁先说由你定**：打 @Claude 或 @Gemini 就是点名问那一位；回复批注时，写批注的那位先答；其余时候，上次后说的那位先说。
- **他们也会互相聊**：要等两位都答完你，最多聊两轮（设置里可调 0～4）。
- **自动写的段评按章轮流**，也可以改成每章两位都写。
- **总用量大约是只开一位时的 1.7～2 倍**，分别算在 Claude 和 Google 的额度里。其中一位卡住时（比如额度用完），大约 90 秒后换另一位接着答。
- **手机上也能用**：「电脑」面板里可以两位一起打开，也可以只开一位。

## 1.10.0 · 2026-12-27

- **Start either companion from the phone.** The computer panel now lets you pick Claude or Gemini each time you turn the companion on. It applies to that one start and leaves the default in Settings alone. The choice only shows if agy is installed on the computer.
- **Rare characters in older Chinese e-books no longer show up blank**, such as 䶮 in 刘䶮 and 䜣 in 奕䜣. These books store them under an old encoding that today's fonts don't cover. Pages, search and the text Claude reads now all use the standard characters. Books you already have don't need to be added again, and existing notes stay in place.

---

- **手机上也能选让谁陪读**：「电脑」面板里打开伴读前，可以选 Claude 或 Gemini。只管这一次，不改设置里的默认项。电脑上装了 agy 才会出现这个选择。
- **老电子书里的生僻字不再是空白**，比如「刘䶮」的䶮、「奕䜣」的䜣。这些书用的是早年的编码，现在的字体不认。页面、查找和 Claude 读到的原文现在都换成了正式的字。已经在书库里的书不用重新加，原来的批注位置不变。

## 1.9.0 · 2026-12-27

Read on your phone: the books on your computer, with the same progress, notes and conversations.

- **Turn it on in Settings → Phone reading** (off by default). The phone reaches your computer through Tailscale, signed in to the same account on both, so only your own devices can connect. Nothing in this computer's network settings changes. The computer and the reader have to be running.
- **Setup is two QR codes.** Turning it on downloads a small connection program (9 MB, once). Settings then shows one code to get Tailscale and one to install the app, which comes straight from your computer. Later app versions arrive with CC Reader updates: the app tells you, and one tap updates it.
- **Made for a small screen.** Tap or swipe to turn pages, long-press to highlight, write notes or ask Claude, plus search, contents, bookmarks and themes. PDFs show one page per screen and load only the pages you read, so large ones don't use up your data.
- **Turn the reader and the companion on and off from the phone.** The computer icon in the library and the chat panel opens two switches. To open the reader while it's closed, first turn on "Let the phone open the reader when it's closed" in Settings → Phone reading (off by default): a small program then waits in the background (about 80 MB of memory). The computer has to be on and signed in to Windows.
- **Reading lists, categories and tags in the phone library.** Browse a list in its order (books you don't own yet included) or filter by category or tag, with the same colours and cover labels as on the computer.
- **New notes from Claude are marked, batch by batch**, with the same rules and settings as on the computer: opening one, or the next batch arriving, clears the mark.
- **Phones can only read, write notes, chat, and switch the reader and companion on or off.** Adding or deleting books, settings and updates stay on the computer.
- **Android app** (Android 11 or later). It adds what a browser can't do: turning pages with the volume keys (off by default), hiding the system bars, and saving books on the phone.
- **Reading without a connection.** Saved books open offline. Progress, reading time, notes, bookmarks and messages are kept on the phone and sent when the computer is reachable again: once each, and with the time you wrote them. If you have read on the computer since, the computer's position wins.
- **Claude's welcome back no longer gets lost** when you open the book before starting the companion: it now waits up to 20 minutes for Claude to come online.

---

可以在手机上读了：读的是电脑里的书，进度、批注和对话都接着电脑上的来。

- **在「设置 → 手机阅读」里打开**（默认关）：手机通过 Tailscale 连到电脑，两边登录同一个账号，只有你自己的设备连得上。不改这台电脑的网络设置。读的时候电脑和阅读器要开着。
- **扫两个码就装好**：第一次打开开关时会自动下载一个连接程序（9 MB，只下一次）。然后设置页显示两个二维码，一个装 Tailscale，一个装应用，应用直接从你的电脑下载。以后应用的新版随 CC伴读 的更新一起来，应用里会提示，点一下就更新。
- **按手机屏幕做的页面**：点或滑翻页，长按选字就能划线、写批注、问 Claude，也有查找、目录、书签和主题。PDF 一屏一页，只取你读到的那几页，大书也不会一下子用掉很多流量。
- **手机上能开关电脑上的阅读器和伴读**：书库和对话面板里的电脑图标，点开是两个开关。想在阅读器关着时也能打开它，先到「设置 → 手机阅读」打开「阅读器关着时，也能从手机打开」（默认关），之后会有一个小程序在后台等着（约 80 MB 内存）。电脑要开着，并且登录了 Windows。
- **手机书库里能看书单、分类和标签**：书单按顺序列出（还没入库的也在），也能按分类、标签筛；标签颜色和封面书标跟着电脑上的设置。
- **Claude 新写的批注会标出来，并分批显示**：规则和设置跟电脑上一样，点开看过、或者下一批来了，就不再标新。
- **手机上只能读书、写批注、聊天、开关阅读器和伴读**：加书删书、改设置、更新都只能在电脑上做。
- **安卓应用**（安卓 11 起）：补上浏览器做不到的事，包括音量键翻页（默认关）、隐藏系统栏、把书存到手机。
- **没联网也能读**：存过的书断网照样打开。进度、阅读时长、批注、书签和留言先记在手机里，连上电脑后自动补上，不会重复，时间按你写下的时候算。如果之后在电脑上又读过，以电脑上的位置为准。
- **隔了一阵回来，Claude 的招呼不会再丢**：以前先翻开书、后启动伴读就收不到；现在 20 分钟内伴读上线都会补上。

## 1.8.1 · 2026-12-24

Fixes for EPUBs whose chapters are one long file.

- **Claude no longer comments on parts you haven't reached.** An EPUB file can hold a whole chapter, and CC Reader treated opening the file as having read all of it. It now tracks how far into the file you are. Long files are split by length (600 characters count as a page, following "Pages per segment"), and Claude is only sent the part you have finished.
- **The spoiler guard is just as precise.** Reading, searching and annotating stop at the last screen you have seen, not at the end of the file.
- **"Finished" and "stuck" are fixed too.** Opening the last file of a book no longer marks the book finished, and reading on through a long chapter no longer looks like being stuck on one page.
- **Clicking an annotation in the sidebar goes to the right screen**, not to the start of the file. The same goes for table-of-contents entries that share a file, and the contents list highlights the right one.
- **Clicking the page closes the annotation popup in EPUBs**, as it already did in PDFs (also the dictionary card and the display menu). A half-written reply is kept for next time.
- **Quoted text in annotations is easier to read.** Since 0.20 excerpts could end up in a thin, flat serif (STSong) on Windows PCs; Chinese is back to SimSun and English now uses Georgia, so excerpts still look different from the notes. On a Simplified Chinese Windows, the Traditional Chinese and Japanese interfaces now use their own fonts instead of YaHei.
- Notes Claude already left ahead of your position are kept, and Claude is told not to bring them up.

---

修的是「一整章是一个长文件」的 EPUB。

- **Claude 不再评你还没读到的内容**：EPUB 的一个文件可能装着一整章，以前只要打开这个文件就当成整章读完了。现在会记住读到文件里的哪个位置；长文件按字数切段（600 字算一页，跟着「每段页数」走），读完一段才把这一段发给 Claude。
- **防剧透同样精确**：Claude 读原文、搜索、留批注，都只到你看过的那一屏，不再是整个文件。
- **「读完」和「卡住」的判断也修了**：刚打开最后一个文件，不会再被算成读完整本书；在长章里一直往下读，不会再被当成卡在一页。
- **点侧栏批注会跳到批注所在的那一屏**，不再停在文件开头。目录里同在一个文件的小节也能跳准，高亮的也是正在读的那一节。
- **EPUB 里点书页就能关掉批注弹窗**，和 PDF 一样（查词卡片、显示菜单也是）。写了一半的回复会留着，下次打开接着写。
- **批注里的摘录更清楚**：0.20 起在很多 Windows 电脑上会显示成又细又扁的华文宋体，现在中文换回宋体、英文改用 Georgia，和批注的黑体仍有对比。简体 Windows 上，繁体和日文界面不再用雅黑，改用各自的字体。
- Claude 以前提前留下的批注不会删，但会提醒它：你还没读到那里，别提。

## 1.8.0 · 2026-12-24

Adding books no longer stalls, Settings gets a sidebar, and new versions announce themselves.

- **Adding books is fast and keeps going.** "Choose files…" now opens the normal Windows file window, and CC Reader copies the files itself. A 16 MB PDF plus a small EPUB used to take 23–43 seconds in our test and now takes about 1 second. Adding carries on when you go to another page; the library page lists progress, and other pages show a small "Adding 2/5" you can click.
- **You can cancel.** Cancel one file or all of them; half-copied files are cleaned up. Files dragged onto the page are still uploaded by the browser (it can't tell us where they are), so they can be cancelled too, and the browser warns you before you leave mid-upload.
- **Why it used to hang.** Extracting text and building the search index ran inside the same process that serves the pages, so the second book waited for the first. That work now runs separately and starts only after all the books are in. Indexing itself is not faster (a 1,000-page book can still take several minutes), but it no longer blocks anything.
- **Settings sidebar.** Sections are listed on the left; click to jump, and the current one is highlighted. It is still one page, so Ctrl+F finds everything. On narrow windows the list becomes a row at the top.
- **Tag suggestions for new books are now off by default.** If you want Claude to suggest tags whenever you add a book, turn on "Suggest tags for new books" in Settings. If you had already set this switch yourself, your choice is kept.
- **Update reminder.** When a new version is out, a small card on the library page shows what's new, with "Update now", "Later" and "Skip this version". At most once every 24 hours, however many versions came out. Turn it off in Settings → Version & updates; the dot next to Settings stays. Only for installs made with git.

---

加书不再卡住，设置页有了左侧目录，出新版本时会提醒你。

- **加书变快，离开页面也不中断**：「选择文件…」现在打开的是 Windows 自己的选文件窗口，由 CC伴读 直接复制。实测一本 16 MB 的 PDF 加一本小 EPUB，原来要 23～43 秒，现在约 1 秒。切到别的页面照样继续；书库页有进度列表，其他页面顶栏显示「加书 2/5」，点一下就回来。
- **可以取消**：单个取消或全部取消，复制了一半的文件会清掉。直接拖进页面的书仍由浏览器上传（浏览器不告诉我们文件在哪），同样能取消，传到一半要离开页面时会提醒。
- **以前为什么卡住**：提取文字、建检索索引和页面用的是同一个进程，第二本要等第一本忙完。现在这些活单独跑，等书全部加完才开始。建索引本身没有变快（上千页的书仍可能要好几分钟），只是不再挡着别的事。
- **设置页左侧目录**：列出所有分区，点一下就跳过去，当前分区会高亮。仍是一整页，Ctrl+F 能搜到全部设置。窗口窄时变成顶部一行。
- **「新书自动建议标签」默认关闭**：想让 Claude 在每次加书后自动建议标签，到设置里打开。你自己动过这个开关的，照你设的不变。
- **更新提醒**：有新版本时，书库页右下角弹一张小卡片，写着更新要点，带「现在更新」「稍后」「这个版本不再提醒」。不管出了几个版本，24 小时最多弹一次。可以在「设置 → 版本与更新」里关掉，「设置」旁的小圆点照旧。只对用 git 安装的有效。

## 1.7.0 · 2026-12-23

Read with Gemini: the reading companion can now run on Google's Antigravity CLI (`agy`) instead of Claude Code.

- **Gemini companion.** Set the companion backend to Gemini in Settings (default stays Claude; nothing changes for Claude users). `和Claude一起读.bat` and the reader's start button open a small log window instead of a chat terminal: one plain line per event ("Message on p. 28 → replied (36s)"). Closing the window stops the companion. You talk to Gemini only in the reader.
- **First run.** Gemini only loads CC Reader's companion in a folder you trust. If it isn't trusted yet, the log window explains what to do, opens `agy` in the folder for you to trust it, and starts again. If you aren't signed in, it runs `agy login`.
- **Steady.** One message at a time. A message is marked read only after it reaches Gemini. A stuck or crashed turn is restarted on the same conversation and sent once more; repeated failures back off and get logged under Footprints → problems. If Gemini starts without the reader's tools (it happens now and then when Google is slow to respond), the companion notices, restarts it and sends the message again; if Gemini still doesn't reply in the reader after one reminder, the log says so instead of "done" and it is logged as a problem. Long conversations (over the "auto-compact" size) and book switches start a fresh conversation that first catches up on the book.
- **Which model wrote it.** Notes, note replies, side-panel messages and reading notes written by the companion now record the model id (`model`), for both Claude and Gemini. Annotation cards, replies, and companion chat messages show the model in small grey text (for example "Claude Opus 5.5", "Gemini Hydrogen (Medium)"), following the existing "show the model" switch. Older items without a recorded model look exactly as before.
- **Names follow the backend.** With the Gemini backend, everywhere the interface means the companion ("Ask Claude", "Claude online", the annotation filter, reply boxes, toasts, the Settings text about the companion) says "Gemini" instead. With Claude Code it is unchanged, word for word. Not renamed: Claude Code itself, the `和Claude一起读.bat` file and shortcut names, and reading styles. All five languages are covered.
- **Small jobs follow the default backend too.** With Gemini chosen in Settings, the one-off jobs that run without the companion (library tidy-up of tags and folders, the scanned-page reading order, the "haven't read in a while" line) also go to Gemini, run headless like the Claude Code versions, so one subscription is enough. They use the companion's Gemini model unless `config.local.json` sets `agyModel` for that feature, cannot use any tools (the reading-order job can only read the page image), and their conversations are deleted from `agy` afterwards. If `agy` is missing, not signed in, or the folder isn't trusted, the message says what to do. With Claude Code they work exactly as before.
- **Settings → Companion.** New "Companion backend" (Claude Code / Gemini (Antigravity)) and, for Gemini, a model menu (falls back to a built-in list if `agy` can't list models). Notes: Gemini can only be chatted with inside the reader, trust the CC Reader folder in `agy` on first use, install `agy` and run `agy login` if missing. Reading style, companion role, auto-compact and switch-book handling work with both backends. Like Claude, Gemini can look things up on the web (keeping what the book says apart from what it found online, with sources) and look at pictures in the book.
- **Start button follows the default, with a one-time switch.** The "Read with Claude" button reads "Read with Gemini" when Gemini is the default backend (all five languages; the `.bat` file and shortcut names are unchanged). A small caret on the button lets you start with the other backend just this once, without touching Settings (Gemini is greyed out if `agy` isn't installed; the button hides while a companion is running). Settings sets the *default*.
- **Names follow the live companion, without reloading.** The companion's name now follows whichever backend is actually online (e.g. default Gemini but you quick-started Claude). It updates in place: the reader never reloads mid-reading; static text, the status line, input placeholder and side panels refresh, everything else uses the new name the next time it's drawn.
- Server: `companion.backend`, `companion.agyModel` (default `gemini-4-hydrogen-medium`), `GET /api/agy/models`; `/api/status` has `backend` (the companion that is online), `ai` (the online backend, or the default when offline) and `defaultBackend`; `POST /api/companion/launch` takes an optional `{ backend }` for this one start only (refused with `reason: 'online'` while the other backend is online), passed to `scripts/companion.mjs --backend`. One-off headless calls live in `server/oneshot.js`.

---

和 Gemini 一起读：伴读除了 Claude Code，也可以用 Google 的 Antigravity CLI（`agy`）。

- **Gemini 伴读**：在设置里把伴读换成 Gemini（默认还是 Claude，Claude 用户什么都不变）。`和Claude一起读.bat` 和阅读器里的启动按钮会开一个显示日志的小窗口，不是聊天终端：每件事一行人话，比如「收到留言《书名》第 28 页 → 已回复（36 秒）」。关掉窗口就停止伴读。和 Gemini 只在阅读器里聊。
- **第一次用**：Gemini 只在你信任过的文件夹里加载 CC伴读 的伴读设置。还没信任时，日志窗口会说明怎么做、替你在这个文件夹里打开 agy 让你点信任，然后自动重新开始；没登录时帮你运行 `agy login`。
- **稳**：一次只交一条消息，交到 Gemini 手里才标记已读；一轮卡住或意外退出就重启、接着同一个对话再交一次，反复失败会逐步放慢重试，并记进足迹页的「陪读问题」。Gemini 偶尔启动时没连上阅读器的工具（多半是 Google 那边一时响应慢），伴读会发现、重启后再交一次；提醒过一次仍没回到阅读器时，日志如实写「没回到阅读器」而不是「完成」，并记进「陪读问题」。对话太长（超过「自动压缩」的大小）或换书时开一个新对话，先接上这本书的前情。
- **记下是哪个模型写的**：伴读写的批注、批注回复、侧栏消息和笔记都会记下模型 id（`model` 字段），Claude 和 Gemini 都记。：批注卡片、批注回复、伴读对话消息上用小号灰字显示模型（如「Claude Opus 5.5」「Gemini Hydrogen (Medium)」），跟随原有的「显示伴读使用的模型」开关。没有记录模型的旧内容和以前一样。
- **称呼跟着后端换**：用 Gemini 后端时，界面里指伴读的地方（「问 Claude」「Claude 在线」、批注筛选、回复框、提示、设置页里关于伴读的说明）都改称「Gemini」；用 Claude Code 时和以前一字不差。不换的：Claude Code 程序本身、`和Claude一起读.bat` 文件名和快捷方式名、阅读风格。五种界面语言都已覆盖。
- **小功能也跟着默认后端走**：设置里选了 Gemini，不需要伴读的一次性小功能（整理书库的标签和文件夹、扫描页阅读顺序、久未读时的一句话）也交给 Gemini，和 Claude Code 版一样无头调用，只有一个套餐也够用。模型用伴读的 Gemini 模型（`config.local.json` 里各功能可单独写 `agyModel`），不给任何工具（整理阅读顺序只能读那一页的图），用完从 agy 里删掉这次对话。没装 agy、没登录、文件夹没信任时提示说清楚怎么办。用 Claude Code 时和以前完全一样。
- **设置 → 伴读**：新增「伴读后端」（Claude Code / Gemini（Antigravity）），选 Gemini 时多一个模型下拉（`agy` 列不出模型时用内置列表）。说明：Gemini 伴读只能在阅读器里聊，第一次用要在 agy 里信任「CC伴读」文件夹，没装 `agy` 要先安装并运行 `agy login`。阅读风格、伴读角色、自动压缩、换书处理两种后端都支持。Gemini 和 Claude 一样能上网查资料（分清书里说的和网上查到的，附来源）、看书里的图。
- **启动按钮跟着默认项换名，可临时换一次**：默认后端是 Gemini 时，「和Claude一起读」按钮显示「和Gemini一起读」（五种语言；`.bat` 文件名和快捷方式名不变）。按钮旁多了个小角标，点开可以「这一次」改用另一个后端开始，不改设置（没装 agy 时 Gemini 那项灰掉；伴读在线时按钮本来就不显示）。设置里选的是「默认项」。
- **称呼跟着在线的伴读走，且不重载页面**：界面里的名字跟随真正在线的伴读（比如默认 Gemini，这次快捷用了 Claude），就地更新：阅读页不会因此重载，静态文字、顶栏状态、提问框提示、侧栏即时刷新，其余文字下次渲染时用新名字。
- 服务端：设置 `companion.backend`、`companion.agyModel`（默认 `gemini-4-hydrogen-medium`），接口 `GET /api/agy/models`；`/api/status` 有 `backend`（在线的是哪种伴读）、`ai`（在线时是在线的后端，离线时是默认后端）和 `defaultBackend`；`POST /api/companion/launch` 可带 `{ backend }` 只这一次用指定后端（另一种伴读在线时拒绝，`reason: 'online'`），传给 `scripts/companion.mjs --backend`。一次性无头调用在 `server/oneshot.js`。

## 1.6.0 · 2026-12-23

See which memories are actually used, and go back to an earlier reading summary.

- **Memory usage.** Settings → What Claude remembers now shows when each memory was last used (Claude recalling it, a note search, or a cross-book link). Memories unused for over 60 days and trigger words that never matched are marked, with a one-click filter to see just those. Nothing is deleted automatically. Core memories, which are loaded every session, aren't marked as unused. Usage is only recorded from this version on, so older memories get 60 days before they can be marked.
- **Reading summary history.** The "Learning progress" card in the reader's Notes tab has a "History" button: see earlier versions (time, how far each covered, length) and restore one. Restoring saves it as a new version, so nothing is lost.
- Idea borrowed from nocturne_memory's memory audit, in a lighter form.

---

看得到哪些记忆真的用上了，也能回到以前的学习摘要。

- **记忆用上了没有**：设置 →「Claude 记住的事」里，每条记忆显示最近一次被用到的时间（Claude 回想、搜笔记、跨书联想）。超过 60 天没用到的记忆、从没命中过的触发词会标出来，一键只看这些。不会自动删除任何东西。核心记忆每次伴读都会载入，不标「很久没用」。使用记录从这一版才开始记，之前的记忆从现在起满 60 天才可能被标出。
- **学习摘要的历史版本**：阅读器「笔记」页签里的学习进度摘要卡片多了「历史」：看以前的各版（时间、覆盖到哪、字数），可以恢复某一版。恢复会存成新的一版，什么都不会丢。
- 思路参考 nocturne_memory 的记忆审计，做了轻量版。

## 1.5.1 · 2026-12-23

Small fixes from a review of the whole memory system.

- When the reading companion catches up on a book, recent conversations from places you haven't reached yet (e.g. while re-reading) are no longer included, the same as highlights.
- In note search, a book's reading summary only shows up once you've read as far as it covers.
- Loading core memories at the start of a reading session waits at most half a second, so a slow reader never holds up the companion.

---

整体审查记忆系统后的几处小修：

- 伴读接上前情时，最近的对话也只给你读到过的地方的（和批注一样），重读时不会提前看到后面。
- 搜笔记时，一本书的学习摘要要读到它覆盖的位置才会出现。
- 伴读开始时载入核心记忆最多等半秒，阅读器反应慢也不会拖住伴读。

## 1.5.0 · 2026-12-23

Cross-book memory: what you wrote in one book now comes back when you read another.

- **Search all your notes.** Claude can search the highlights, notes, discussions, chapter notes, reading summaries, terms and memories of every book by meaning (new tool `search_notes`), e.g. when you say "I wrote about this in another book". The review page has a "Search all my notes" box too; click a result to open that place in the book. Spoiler-safe: each book only shows what you've already read.
- **Cross-book links.** When a page, your message or a chapter you've just started mentions a concept from another book's term list (or a word Claude tied to a memory), a line like "「Contrast」— *The Non-Designer's Design Book* p. 95, you annotated: …" is attached for Claude. No extra Claude calls; at most two lines per message, and the same link isn't repeated for three hours. On by default; turn it off in Settings → What Claude remembers.
- **Core memories.** Mark up to 8 memories as "core" in Settings; they're loaded every time the reading companion starts.
- **Memory history.** Claude can now update or forget a memory instead of piling up duplicates. Every change keeps the old version (last 20). In Settings you can edit memories, restore an older version, and restore or permanently delete forgotten ones. A backup `memories.pre-1.5.json` is made the first time memories are saved in the new format.
- Design ideas borrowed from [nocturne_memory](https://github.com/Dataojitori/nocturne_memory) (MIT): keyword-triggered cross-links, core memories loaded at boot, versioned memories. No code was copied, and no extra service is needed.

---

跨书记忆：在一本书里写下的东西，读另一本时会被想起来。

- **搜你所有的笔记**：Claude 能按意思搜所有书里的划线、批注、讨论、章节笔记、学习摘要、术语和记忆（新工具 `search_notes`），比如你说「我在别的书里写过」时。复习页也有「搜我所有的笔记」，点结果打开书里那一处。防剧透：每本书只给你读过的部分。
- **跨书联想**：这一页、你说的话或刚开始读的一章，提到了别的书术语表里的概念（或 Claude 给某条记忆设的触发词）时，会给 Claude 附一行「「对比」——《写给大家看的设计书》第 95 页，你批注过：……」。不多调用 Claude；每条消息最多两行，同一条联想 3 小时内不重复。默认开，可在设置 →「Claude 记住的事」里关掉。
- **核心记忆**：在设置里把最多 8 条记忆标为「核心」，每次伴读开始时自动载入。
- **记忆有版本**：Claude 现在能修改、忘掉一条记忆，而不是越记越多重复的。每次改动都留下旧版（最近 20 版）。设置里可以编辑记忆、恢复旧版本、恢复或彻底删除忘掉的记忆。第一次按新格式保存时会留一份备份 `memories.pre-1.5.json`。
- 设计上参考了 [nocturne_memory](https://github.com/Dataojitori/nocturne_memory)（MIT）：关键词触发联想、启动时载入核心记忆、记忆留版本。没有搬代码，也不需要另装服务。

## 1.4.1 · 2026-12-23

- The "spine" color mark is now a **call-number label**: a horizontal band across the lower part of the cover, like the labels libraries stick on spines, showing the class name and number ("History & Geography / 900"). On small covers it is a plain color band. Before, it was a vertical strip along the left edge.

---

- 「书脊色带」改成**书标**：像图书馆贴在书脊下部的横条，横贯封面下部，印着类名和类号（「历史与地理 / 900」）；小封面上只留一条色带。之前是封面左边的竖条。

## 1.4.0 · 2026-12-22

Reading lists that can change as you read, colored tags and class colors, Claude organizing your tags and folders, and your favorite voices at the top.

**Reading lists**
- **Optional and reference-only books.** Mark a book in a list as "optional" (read it if you need it) or "reference only". They don't count toward the list's progress and are skipped when suggesting the next book; finishing one still marks that book as read.
- **Backups.** When planning a list you can attach a different book to an item, with a note on when to switch ("if this reads too much like a textbook, read this instead"). The backup doesn't have to be in your library yet.
- **Switch with one click.** "Use this instead" puts the backup in that place and asks what to do with the original: keep it as a backup (so you can switch back), make it reference-only, make it optional, or remove it. Undo is available right away, and "Switch back" stays on the item. Reading progress of both books is untouched.
- Editions, "only part of this book", backups and the book's role can all be set when you add a book, under a collapsed "More options".
- Editing an item no longer makes the page wider.
- Claude can do all of this too, but only switches a book when you ask it to.

**Tags**
- **Tag colors** (Settings, off by default): each tag gets a stable color; pick your own per tag from ten colors, readable in all four themes.
- **Ask Claude to organize the library**: from the library, for all books, untagged books or the ones you selected. Choose your own tag style or the Chinese Library Classification (e.g. "K24 宋史"). Claude sees the title, author, book type, folder, the first table-of-contents entries and your existing tags, never the text. Suggestions are shown first; nothing is written until you accept, and existing tags are never removed.
- New books get suggestions automatically after they're added (can be turned off in Settings). This runs a separate one-off Claude call; the reading companion doesn't need to be running.
- **Folders too.** The same panel (now "Ask Claude to organize the library") can also suggest which folder each book belongs in: one of your folders, or a new one (at most two levels). Moves are suggestions you tick, like tags; the book keeps its reading progress and notes. If a book can't be moved (e.g. a file with the same name is already there), you're told which one and why, and the suggestion stays so you can retry.
- **Notes for Claude.** Write how you want things sorted ("history by dynasty", "for novels, genre only"). The note is remembered and also used for new books.
- **Dewey Decimal** as a third style, e.g. "900 History & Geography", "940 European history".
- **Class colors.** Category tags (Dewey "900 …", CLC "K24 …") are colored by their top-level class: Dewey follows the Seymour Library's ten-color scheme, the 22 CLC classes share the ten colors by subject. Change any class's color in Settings; a color you picked for a single tag still wins.
- **Color marks on books** (Settings, off by default): colored dots before the title (up to three, one per tag) or a colored spine on the cover (from the book's class tag, or its first tag).

**Read aloud**
- The voice menu now starts with "Frequently used": the voices you use most for this language.

Code review: GPT (Codex) and Claude reviewed this version; fixes include clicks in the tag suggestions opening a book, unsaved edits being lost when adding a backup, the next book skipping the book you switched to, and leftover Claude processes after a restart.

---

能边读边调整的书单、彩色标签和类目配色、请 Claude 整理标签和文件夹，以及常用的语音排在最前面。

**书单**
- **可选、只查阅。** 书单里的书可以设成「可选」（需要时再补读）或「只查阅」。它们不计入书单进度，推荐下一本时跳过；读完了照样算读完这本书。
- **备选。** 排书单时可以给某一本挂上另一本书作备选，写上什么情况下换（「若读起来太像教材，改读这本」）。备选的书可以还不在书库里。
- **一键改用。** 点「改用这本」，备选就换到这个位置，再问原来那本怎么办：留作备选（以后能换回）、改为只查阅、改为可选，或移出书单。改完马上可以撤销，条目上也一直有「换回」。两本书的阅读进度都不受影响。
- 替换版本、只读其中一部分、备选、身份，加书时就能设，放在默认折叠的「更多选项」里。
- 编辑条目时页面不再被撑宽。
- Claude 也能做这些，但只在你明确要换时才会改用。

**标签**
- **标签颜色**（设置里打开，默认关）：每个标签有固定的颜色，也可以从 10 种颜色里自己选；四种主题下都看得清。
- **请 Claude 整理书库**：在书库页，可以整理全部书、还没打标签的书，或选中的书。可选「我的标签」或「按中图法」（如「K24 宋史」）。Claude 只看书名、作者、书的类型、所在文件夹、目录前几条和你已有的标签，不读正文。先给建议，你确认了才写入，已有的标签不会被删。
- 新加的书会自动请 Claude 给建议（设置里可以关）。这是单独调用一次 Claude，不需要开着伴读。
- **也能整理文件夹。** 同一个面板（现在叫「请 Claude 整理书库」）还可以建议每本书放到哪个文件夹：你已有的，或者一个新的（最多两层）。移动和标签一样是勾选确认的建议，书的阅读进度、批注都不变。有书挪不成（比如目标里已有同名文件）会逐本告诉你原因，建议留着可以再试。
- **给 Claude 写备注。** 写下你想怎么分（「历史书按朝代分」「小说只标体裁」），会记住，新书的自动建议也照着来。
- **按杜威十大类**：第三种方式，如「900 历史与地理」「940 欧洲史」。
- **按类目上色。** 类目标签（杜威「900 …」、中图法「K24 …」）按大类上色：杜威照 Seymour 图书馆的十色方案，中图法 22 大类按学科分组用这十种颜色。每一类的颜色都能在设置里改；单个标签自己选的颜色仍然优先。
- **书上的色标**（设置里打开，默认关）：书名前的彩色圆点（每个标签一个，最多三个），或封面左边的书脊色带（取类目标签，没有就取第一个标签）。

**朗读**
- 语音菜单最上面是「常用」：这种语言里你用得最多的几个语音。

代码审查：GPT（Codex）和 Claude 审了这个版本，修掉的问题包括：在标签建议里点一下会打开书、编辑时添加备选会丢掉没保存的修改、改用后「下一本」跳过了换上来的书、重启后留下没退出的 Claude 进程。

## 1.3.1 · 2026-12-22

Fixes chapter detection in EPUB books, which made Claude's chapter annotations fire every few seconds on cover and title pages.

- **EPUBs whose table of contents is only in `toc.ncx` (most Calibre conversions) had no chapters.** The reader fell back to treating every file inside the EPUB as a chapter, so the cover, title page and preface each counted as "chapter finished" a few seconds apart. These books are re-read once after updating (about a minute for a large library; the search index is kept, so nothing has to be recomputed). Reading positions, highlights and notes are unchanged.
- **Flat tables of contents**: when "Chapter 1", "Section 1", "Section 2" (第一章 / 第一节 / 一、) sit on the same level, sections no longer count as chapters.
- **Very short chapters** (cover, title page, copyright page, a chapter title page with almost no text) no longer get annotations or a "chapter finished" entry. The chapter list is unchanged.
- If you were partway through one of these EPUBs, several old "chapters" now form one real chapter. Annotations Claude already left stay where they are; the chapter you're in may show as done or not get its annotation. Ask Claude in the side panel to annotate that chapter if you want it.

Code review: GPT (Codex) reviewed this version; fixes include a reading session being dropped while the book was being re-read after updating, comic books being skipped entirely, and the self-test writing into the data folder.

---

修好 EPUB 的章节识别。以前读 EPUB 时，封面、书名页这些也算一章，几秒钟就「读完一章」，接连派好几次段评。

- **目录只写在 `toc.ncx` 里的 EPUB（Calibre 转出来的大多是这样）读不出目录。** 读不出时只能把 EPUB 里的每个文件当成一章，封面、书名页、再版说明各算一章，读几秒就算读完。更新后这些书会自动重新读一遍目录（书多也就一分钟左右，检索索引照用，不用重算）。阅读进度、划线、批注都不变。
- **平铺的目录**：「第一章」「第一节」「第二节」或「一、」「二、」排在同一级时，小节不再算作章。
- **很短的章**（封面、书名页、版权页、几乎没字的章标题页）不再派段评，也不记「读完一章」。目录里照常显示。
- 如果你正读到这类 EPUB 的中间：以前的几个「章」现在合成了一章，Claude 已经留下的批注不受影响，但你所在的这一章可能显示为已评，或者不再派段评。想要的话，在伴读面板里请 Claude 补写这一章。

代码审查：GPT（Codex）审了这个版本，修掉的问题包括：升级后书在重新读目录时结束的那段阅读会被丢掉、漫画书整本不派段评、自检脚本写进数据目录。

## 1.3.0 · 2026-12-22

Listen to your books, and create categories without leaving the library page.

**Read aloud**
- A "Read aloud" button in the reader's top bar (shortcut R: start, pause, resume). Starts at the top of the current page, or from your selection.
- Uses the voices built into Windows and your browser: no online service, no key.
- The sentence being read is highlighted; pages turn by themselves and it carries on into the next chapter. Works for EPUB (and TXT, MOBI and other converted books) and PDF; scanned PDFs use the recognized text, and pages without text are skipped.
- A control bar at the bottom: previous / next sentence, pause, stop, speed (0.5–2.0×), voice (foreign-language books default to a voice for that language; your choice is remembered per language), and a sleep timer (15 / 30 / 60 minutes or end of chapter).
- Keeps reading when you switch to another tab or minimize the window. Media keys and the lock-screen controls can pause and skip. Starting read-aloud in one tab pauses it in the others.
- If you page away by hand, reading continues where it was; the bar offers "Read from here" and "Back to the reading position".
- Time spent listening is recorded as "open but not reading": it doesn't count toward Claude's chapter annotations, the "read long enough" check for parts of a book, or the "read today" check for reminders. Your position is still saved, and reaching the end of the book still marks it finished.
- If the voice fails several times in a row, reading pauses with a message instead of silently skipping ahead.

**New categories when adding or moving books**
- The category list in "Add books" and in "Move to category" (select mode) now ends with "New category…". Type a name (use "History/Song" for a sub-folder) and it's created and selected right away. A folder that differs only in upper/lower case reuses the existing one; unsafe names are refused, and nothing is ever created outside the library folder.

Code review: GPT (Codex) reviewed this version; fixes include read-aloud getting stuck or playing twice after quick taps, listening being counted as reading, and new categories being created through a folder link that pointed outside the library.

---

听书，以及不用离开书库页就能新建分类。

**朗读**
- 阅读器顶栏「朗读」按钮（快捷键 R：开始、暂停、继续）。从当前页开头读起，有选中文字时从选中处读起。
- 用 Windows 和浏览器自带的语音：不联网、不需要任何 Key。
- 正在读的句子会高亮，读到页末自动翻页、跨章继续。EPUB（以及 TXT、MOBI 等转换过的书）和 PDF 都能读；扫描版用识别出的文字，没有文字的页跳过。
- 底部控制条：上一句 / 下一句、暂停、停止、语速（0.5–2.0 倍）、语音（外文书默认用那种语言的语音，每种语言记住你的选择）、定时停止（15 / 30 / 60 分钟或读完本章）。
- 切到别的标签页、最小化窗口也会继续读。键盘媒体键和锁屏控件能暂停、切句。在一个标签页开始朗读，其他标签页会停下。
- 自己翻页走开后，朗读接着在原处读；控制条上有「从这里读」和「回到朗读处」。
- 听书的时间记作「开着没读」：不计入 Claude 随读段评、书单分册「读够时间」和读书提醒「今天读过」的判断。位置照常保存，读到书末照常标为读完。
- 语音连续出错几次就暂停并提示，不会无声地往后跳。

**加书、移动时直接新建分类**
- 「加书」和选择模式「移到分类」的分类下拉，最后一项是「新建分类…」：输入名字（写「历史/宋代」建子文件夹），马上建好并选中。只差大小写的沿用已有文件夹；不安全的名字会被拒绝，绝不会在书库文件夹以外建东西。

代码审查：GPT（Codex）审查了这一版，修掉了快速连点后朗读卡住或重复播放、听书被算成阅读时间、通过指向书库外的文件夹联接新建分类等问题。

## 1.2.1 · 2026-12-22

- Library page: "Select" now sits right next to the search box instead of the top-right corner, and "Rescan" moved to the same row (the top bar used to wrap after 1.2 added "Add books"). With an empty library, "Rescan" is still shown.

---

- 书库页：「选择」从右上角挪到搜索框旁边，「重新扫描」挪到同一行右侧（1.2 加了「加书」后顶栏会折行）。书库空着时也留着「重新扫描」。

## 1.2.0 · 2026-12-22

Reminders without the reader open, adding and managing books from the library page, and smarter reading lists.

**Reading reminders no longer need the reader running**
- Reminders are now sent by a Windows scheduled task (current user only, no admin rights) that checks every 15 minutes and exits right away. Nothing stays in the background. If you turned reminders on in 1.1, the task is set up automatically after updating.
- Clicking a reminder starts the reader first if it isn't running, then opens the book (via a `ccreader://` link registered for your user).
- The reader and the scheduled task never both send one: you get at most one reminder a day.
- A fixed 23:59 reminder (or one at the very end of the random window) is sent at the last check before it, up to about 16 minutes early, so it isn't missed.
- Turning reminders off removes the scheduled task and the link registration. If you delete the program folder without turning reminders off first, run `node scripts/remind-tick.mjs --uninstall` in it beforehand (or remove the "CCReader Reminders" task in Task Scheduler).
- "Start on boot" is still there for people who want the reader ready when they sit down; it's no longer needed for reminders.

**Library: add books, select many**
- "Add books" button and drag-and-drop anywhere on the library page; choose a category (sub-folder). Large files are written as they arrive; same name and size is skipped as already there, same name with a different size gets a number. Uploads are capped at 2 GB.
- "Select" mode: click or Shift-click books, or select everything in the current filter. Then add or remove tags, set the status, move to another category, or delete.
- Delete moves the file to the Windows Recycle Bin. Annotations, progress and tags are kept; put the file back and everything returns.
- Book IDs are safer: renaming a file by case only, moving a book, or deleting a book and adding another with the same name no longer mixes up or loses reading records. Moves keep a recovery journal in case the reader is closed halfway.

**Reading lists: substitute editions and parts of an omnibus**
- An entry can have substitute editions (another translation, edition or file). Any of them in your library counts; finishing any of them finishes the entry; "next" opens the one you're reading.
- An entry can be part of a bigger book: pick a book and a range of chapters from its table of contents (one story in an anthology, one volume of an omnibus). It opens at that part, and counts as finished when you reach its end after reading it for a reasonable time. Then you get the same "Next: “X” — open now" prompt as for a whole book. Several parts of the same book are tracked separately, and the whole book's status isn't affected.
- In reading-list view, the library shows each part as its own card with its own progress. Claude can set substitutes and parts through the reading-list tools.

Code review: GPT (Codex) reviewed this version over several rounds; fixes include book ID mix-ups after moves, deleting the wrong book after changing the selection, the missed 23:59 reminder, and duplicate messages.

---

不开阅读器也能收到提醒；在书库页加书、批量整理；书单更聪明。

**读书提醒不再需要开着阅读器**
- 提醒改由 Windows 计划任务发（只对当前用户，不要管理员权限）：每 15 分钟检查一次，查完马上退出，后台不常驻。1.1 里开着提醒的，更新后自动设好。
- 点提醒时阅读器没开会先启动，再打开那本书（通过给当前用户登记的 `ccreader://` 链接）。
- 阅读器和计划任务不会各发一条：每天最多一条。
- 固定 23:59（或随机时段最末尾）的提醒会在它之前最后一次检查时发出，最多提前约 16 分钟，不会漏掉。
- 关掉提醒会删掉计划任务和链接登记。如果不关提醒就直接删程序文件夹，请先在文件夹里运行 `node scripts/remind-tick.mjs --uninstall`（或在「任务计划程序」里删掉「CCReader Reminders」）。
- 「开机启动」还在，想一坐下阅读器就开着可以用；收提醒已经不需要它了。

**书库：加书、批量整理**
- 书库页「加书」按钮，或把文件拖到书库页任意位置；可选放进哪个分类（子文件夹）。大文件边收边写；同名同大小算已有、跳过，同名不同大小自动加序号；单个文件上限 2GB。
- 「选择」模式：点选或 Shift 连选，也可以全选当前筛选结果；然后加 / 去标签、设状态、移到分类、删除。
- 删除是把文件放进 Windows 回收站：批注、进度、标签都保留，文件放回来一切照旧。
- 书的编号更稳：只改文件名大小写、移动书、删掉一本再放进同名的另一本，都不会再串记录或丢记录。移动时记一份恢复日志，中途关掉也能补完。

**书单：替换版本、合集里的一部分**
- 书单里的一本可以挂「替换版本」（别的译本、版本或文件）：任一本在书库就算在，任一本读完就算读完，「下一本」打开你正在读的那本。
- 书单里的一本可以是某本书里的一部分：选一本书，再从目录里选起止章节（选集里的一篇、合集里的一册）。打开时跳到那一部分；读到结尾、而且确实读了一段时间才算读完，然后和整本书一样提示「下一本：《X》，现在打开」。同一本书的几个部分各算各的，整本书的状态不受影响。
- 书库的书单视图里，每个部分是一张单独的卡片，显示自己的进度。Claude 也能通过书单工具设置替换版本和部分。

代码审查：GPT（Codex）分几轮审查了这一版，修掉了移动后书的编号串用、改选择后删错书、23:59 提醒漏发、消息重复等问题。

## 1.1.0 · 2026-12-22

Getting back to reading: so finishing one book doesn't turn into a few days off.

**Reading reminders** (Settings → Reading reminders; on by default, can be turned off)
- One Windows notification a day; click it to open the book. No reminder if you've already read today (at least 1 minute in total).
- By default the time is picked at random within a window (more fun when you can't predict it); you can also set a fixed time. If the computer was asleep, you get one before the window closes.
- Several sets of messages for different situations: the book you're reading (where you are, how much is left), the next book on your reading list right after you finish one, a reading streak, a few days without reading… The same line won't come up twice in a row.
- If you keep ignoring them, reminders back off: every other day after 3 days, weekly after 7, and after about two more weeks a "I'll stop bugging you" note and silence. Reading anything turns them back on. Inspired by Duolingo.
- "Ask Claude to write when I haven't read for a few days" (off by default, number of days adjustable): on that day, your Claude Code subscription writes one or two lines instead of the usual reminder, also saved in that book's companion chat. Skipped while the companion is online; falls back to a normal reminder if Claude isn't signed in or fails.
- A "Try one now" button shows a reminder right away.
- Reminders only work while the reader runs in the background; turn on "Start on boot" below to get them on days you don't open the reader.

**Start on boot** (off by default)
- Starts the reader quietly in the background after you sign in (no window, no browser). Sub-option: also open the reader.
- The shortcuts row now explains Windows 10 Start tiles: right-click the shortcut in the Start menu and choose "Pin to Start" (Windows doesn't let programs pin for you).

**Finished one, on to the next**
- When you finish a book (including "Mark as finished"), if it's on a reading list the toast adds "Next: “X” — open now"; if the next book isn't in your library yet, it takes you to that entry in the list. The library's finished-today card says the same.

**Start the companion from the reader**
- When Claude is offline, a "Read with Claude" button appears in the reader's top bar and the library header; it starts the companion in a new window. Clicking twice won't open two.

**Other**
- Each page now shares one server event connection (it used to open three, which could stall progress saving with several books open).

Code review: three rounds of cross-model review by GPT (Codex) fixed notifications breaking on titles with curly apostrophes, duplicate reminders, reminders not resuming after they stopped, and more.

---

回来读书：读完一本之后，别隔好几天才想起来。

**读书提醒**（设置页「读书提醒」，默认开，可关）
- 每天一条 Windows 通知，点一下直接打开那本书。今天读过（当天累计满 1 分钟）就不提醒。
- 时间默认在一个时段里随机挑（猜不到才有意思），也可以设成固定时刻。电脑睡着错过了，时段结束前补一条。
- 文案按情境准备了好几组：在读的书（读到哪、还剩多少）、刚读完一本时书单里的下一本、连着读了几天、好几天没读……同一组最近用过的不会连着出现。
- 一直没理会，提醒会自己变少：连着 3 天改隔天，7 天改每周，再过约两周说一声「先不吵你了」就停下；你一读书就恢复。参考了多邻国的做法。
- 「好几天没读时请 Claude 写一句」（默认关，天数可设）：到时候用你的 Claude Code 订阅一次性写一两句话，代替那天的普通提醒，也会留在那本书的伴读对话里。伴读在线时不调用；没登录或失败就照常发普通提醒。
- 「现在试一条」按钮：马上弹一条看看效果。
- 只有阅读器在后台运行时才会提醒；想在没打开阅读器的日子也收到，打开下面的「开机启动」。

**开机启动**（默认关）
- 开机后在后台静默启动阅读器（没有窗口，不开浏览器）。子选项「开机时也打开阅读器」。
- 设置页的快捷方式说明补上了：Win10 开始屏幕磁贴要在开始菜单里右键「固定到"开始"屏幕」，Windows 不允许程序替你固定。

**读完一本，接着下一本**
- 读完整本书（包括手动「标记读完」）时，如果它在书单里，提示多一个动作：「下一本：《X》，现在打开」；还不在书库里的，带你去书单里那一项。书库首页的读完小结里也有这一句。

**从阅读器启动伴读**
- Claude 不在线时，阅读器顶栏和书库页头有「和Claude一起读」按钮，点一下在新窗口里启动伴读，不用再去找快捷方式。连点不会开两个。

**其他**
- 阅读器各部分共用一条服务端推送连接（以前每页三条，同时开几本书时可能卡住保存进度）。

代码审查：GPT（Codex）做了三轮异源审查，修掉了通知在书名含弯撇号时出错、重复提醒、停发后不恢复等问题。

## 1.0.0 · 2026-12-03

第一个正式版，内容和 0.21.0 相同。从 0.6.5 到这里的全部改动见下面各版本。

**从 0.6.x 升级**：一键更新是 0.17.0 才加的，旧版本要手动更新一次：在程序文件夹里运行 `git pull`，然后双击 `启动阅读器.bat`（第一次会自动补装新的依赖）。之后的版本在设置页一键更新即可。

**Upgrading from 0.6.x**: one-click update arrived in 0.17.0, so update once by hand: run `git pull` in the program folder, then double-click `启动阅读器.bat` (it installs the new dependencies on first run). Later versions update from the Settings page.

## 0.21.0 · 2026-12-03

正式版之前的文档和收尾：新截图、英文 README，安装和更新的黑窗口也说英文了。

**README**
- 中文 README 补上 0.7 以来的功能（收藏、纪念页、再读一遍、发图、自己写语气、扫描页文字顺序、伴读上下文控制、一键更新、一键安装、多语言），「数据与隐私」写清楚阅读器什么时候会联网。
- 新增英文 README（`README.en.md`），附中文文件名对照表（`启动阅读器.bat` 等）。
- 全部截图重拍，中英文各一套：阅读页与伴读、批注讨论、书库（真实封面）、足迹、纪念页、语言设置。演示书库是公版书（《论语》《道德经》《古文观止》《呐喊》选篇；Pride and Prejudice、Alice in Wonderland、The Art of War、Meditations 选章），批注和对话是演示数据。
- 新增 `scripts/make-demo.mjs`、`scripts/shoot-readme.mjs`：一条命令生成演示数据、重拍截图，以后发版照着重拍。

**安装、更新、自动装依赖：中英双语**
- 一行安装、`更新.bat`、启动时自动装依赖、没有 Node.js 的提示，按系统语言说中文或英文（`scripts/cli-lang.mjs`）。

**修正**
- 「本章还剩约 不到 1 分钟」改成「本章快读完了」（全书同理）。
- 英文界面：书名不再套中文书名号（显示为 “Title”）；时间统一 24 小时制，不再「12:02 PM」折行；设置页标题不再是「Language · Language」；冒号、顿号按各语言写法。原因是检查脚本漏收了只有中文标点的原文，已修。
- 纪念页的阅读状态标签把图标代码当文字显示；阅读器伴读输入框的提示文字没跟着界面语言。

## 0.20.0 · 2026-12-03

界面打磨：真实封面、统一的图标、更好看的字体、更整洁的书库。主色调不变。

**真实封面**
- 书库、「继续阅读」卡片和纪念页显示书的真实封面：PDF 取第 1 页，EPUB（包括 TXT、MOBI 等转换来的）取书里自带的封面图。没有封面的仍用原来的色块竖排书名。
- 封面第一次打开书库时在后台生成（同时最多两本），缓存在每本书的数据目录里（`cover.jpg` / `cover.json`），书文件换了会重新生成。

**图标**
- 界面上用字符凑的图标（A− A+ ⤢ ⌕ ☆ ☀ ☰ ↻ × 💬 ⋯ 📁 等）全部换成一套风格统一的线性图标（[Lucide](https://lucide.dev)，ISC 许可），粗细、大小一致，深浅主题都跟着文字颜色。

**字体**
- 标题、书名、引文里的拉丁字母和数字改用 Cambria / Georgia，不再落到宋体里的等宽字母（以前「CC伴读」「Claude」「30」看起来像打字机）。汉字字体不变。

**书库卡片**
- 每本书：书名、作者各一行（过长省略），一条主题色的细进度条（读完的满格），一行状态（读到 37% / 读完 / 未开始 / 搁置，重读进度并在同一行）。
- 「扫描版」「本机识别」改成封面角上的小标签，「识别文字」按钮只在需要时出现。原来的完整说明在鼠标悬停提示里。

**其他语言**
- 统计卡片的单位按数字分单复数（英文「1 day」「2 days」）。

## 0.19.0 · 2026-12-02

界面支持多种语言：简体中文、繁體中文、English、日本語、한국어。

**选语言**
- 设置页最上面新增「语言 · Language」：界面语言默认跟随浏览器（不支持的语言用英文），也可以手动选。
- 「Claude 和你说话用的语言」默认和界面语言一样：伴读时 Claude 的回答、批注、笔记都用这种语言写，书里的原文照原样引用。可以单独指定，改了下一条消息就生效。界面是简体中文时和以前完全一样。
- 各语言用各自合适的系统字体（繁體用正黑 / 明體，日文用游ゴシック / 游明朝，韩文用맑은 고딕，英文用 Segoe UI / Georgia），不额外下载字体。

**翻译范围**
- 所有页面：书库、阅读器（顶栏、侧栏、划线工具、快捷键说明、Aa 排版、扫描页文字顺序、外语、人物）、书单、回顾、生词本、收藏、足迹、纪念页、设置、角色与世界书、语气。
- 服务端返回的提示和报错、一键更新的说明、导出的 Markdown 标题也跟着界面语言。
- 不翻译的：书的内容、你和 Claude 写的字，以及发给 Claude 的任务说明（Claude 读中文说明没有问题，只是用你选的语言回答）。
- 桌面和开始菜单快捷方式的名字也跟语言走（英文叫「CC Reader」「Read with Claude」）。在设置页「版本与更新」里点「重新创建」，会换成当前语言的名字并删掉旧的。

**给开发者**
- 写法见 `docs/i18n.md`：简体中文原文作键，`T('…')` 包起来，`{占位符}` 代替拼接；`node scripts/i18n-check.mjs` 检查漏包、漏译、占位符。
- 已知不足：统计卡片上「1 days」这类单独的单位词还不分单复数，下一版调整卡片时一起改。

## 0.18.0 · 2026-12-02

安装尽量省事：一行命令装好，或者让 Claude Code 帮你装；以后双击就能用，缺什么自动补。

**一行命令安装**
- 在 PowerShell 里粘贴 `irm https://raw.githubusercontent.com/liangsheng-sys/moread-claude-reader/main/scripts/install.ps1 | iex`：缺 git / Node.js 时用 winget 装上 → 问装在哪、书放在哪（回车用默认）→ 下载、装依赖 → 建快捷方式 → 打开阅读器。中途断网就再粘贴一次，会接着装；已经装过的会改为检查更新。
- 也可以在 Claude Code 里说「按 …/docs/install-with-claude.md 帮我安装 CC伴读」，Claude 先问清楚再替你跑安装脚本。

**双击就能用，缺什么自动补**
- 三个 `.bat` 启动前先检查：没有 Node.js 时说明原因，可以一键用 winget 安装；依赖没装、或更新后依赖变了，自动 `npm install`。下载压缩包、clone 完忘了 `npm install`、手动 `git pull` 之后，都不用再自己开终端。
- 依赖装好后在 `node_modules/.moread-deps` 记下指纹（只看依赖，版本号变了不算）；以前装好的不会被逼着重装一遍。

**桌面和开始菜单快捷方式**
- 「CC伴读」（打开阅读器）、「和Claude一起读」（开始伴读），开始菜单里另有「更新 CC伴读」。图标是阅读器的紫色「墨」字。
- 一行安装会自动建；手动装的到设置页「版本与更新」点「创建」。程序文件夹挪了位置后点「重新创建」即可。

**扫描版 PDF：文字识别组件一键安装**
- 打开扫描版 PDF、本机还没有识别组件时，顶栏「识别文字」变成「安装文字识别组件」。点开说明会装什么、大概多大；没有 Python 时先用 winget 装 Python，再 `pip install rapidocr onnxruntime pypdfium2`，进度显示在卡片里，可以关掉卡片接着读。装好后自动开始识别这本书。
- 新装的 Python 当前进程找不到时，会自己去找 python.exe 并记在 `data/ocr-python.json`。`config.local.json` 里写了 `ocr.python` 的，仍以你写的为准。
- 已经装好的（比如原来就能识别的）不受影响，不会出现安装按钮。

**第一次伴读少问几次**
- 项目设置里预先允许 `moread` MCP 服务器和监听命令 `node scripts/watch.mjs`。第一次只需在 Claude Code 问「是否信任这个文件夹」时选信任（这一步 Claude Code 不允许跳过）。

## 0.17.0 · 2026-12-02

一键更新。以前更新要自己开终端 `git pull`、看依赖变没变、再重启阅读器；现在点一下就好。只支持 `git clone` 装的。

**设置页「版本与更新」**
- 最下面新增一节：当前版本、GitHub 上的最新版本，「检查更新」后列出新版本的更新日志，点「更新」即可。阅读器会断开几秒到一分钟，更新完页面自动刷新，显示「已从 0.16.0 更新到 0.17.0」。
- 默认每天在后台检查一次，有新版本时各页面顶栏「设置」旁出现小圆点。只提示，不会自己更新；可以在这一节关掉自动检查。

**`更新.bat`**
- 双击：检查、列出更新内容、按回车更新。阅读器服务起不来时也能用（只用 Node 自带的功能，不依赖装好的依赖包）。

**更新怎么做、出错怎么办**
- 先停阅读器服务，再快进到新版本；`package.json` 的依赖或 `package-lock.json` 的包列表真的变了才 `npm install`（只改了版本号不算）。然后用新代码启动服务。
- 任何一步失败，或新版本的服务启动不了，自动退回更新前的版本（依赖也装回去），用旧版本照常启动。结果显示在设置页，过程记在 `data/update.log`。
- 你改过仓库里被跟踪的文件、在本地做过提交、或不在分支上时不更新，说明原因（`npm install` 自动改写的 `package-lock.json` 不算改过）。`data/`、书库、`config.local.json` 本来就不入库，不受影响。
- 更新期间，伴读监听和 MCP 通道不会再急着用旧代码把服务拉起来，等更新做完再连上。
- 三个 `.bat` 的命令改成放在一个括号块里：cmd 会先读完整块再执行，以后更新途中 `.bat` 自己被换掉也不会执行错乱。

伴读开着时更新：服务重启后伴读监听会自动重连，但 Claude 要关掉伴读窗口、重新双击「和Claude一起读」才会用上新版本的说明和工具。

## 0.16.0 · 2026-12-02

伴读会话不再无限变长。以前伴读会话从不清空，读一下午能攒下几十万 token：每条消息都带着全部历史，费额度，还会把上一本书的批注、对话带进这本书里。

**对话太长时自动压缩**
- 设置页「伴读」里新增「对话多长时自动压缩」：10 万 / 15 万 / **20 万（默认）** / 30 万 / 不限。超过这个长度，Claude Code 会把前面的对话压缩成摘要再接着聊。
- 只对伴读会话生效，你自己在终端里开的 Claude 不受影响。选「不限」就是以前的样子。改了要重新启动伴读才生效。

**换到另一本书时整理上下文**
- 同一处新增「换到另一本书时」：**不处理（默认，和以前一样）** / 压缩之前的对话 / 开一个新会话。
- 在另一本书上认真读满 2 分钟才算换书，点开看一眼又回来不算。等 Claude 空闲了才动手：终端里先打印一行说明，几秒后伴读自动重启。
  - 压缩：把之前的对话压成摘要，上一本书只留两三句概括，你的阅读习惯和约定都保留。
  - 开新会话：新会话会先看一眼这本书的学习摘要、最近的批注和对话，接上前情。
- 重启期间阅读器顶栏显示「正在为新书整理上下文」，这时发的消息等它回来就送到，不会丢。终端里打了字还没回车的话，重启会把它清掉，提示出现时先别在终端里打字。
- 新增 MCP 工具 `get_recent_context`：一次拿到这本书的学习摘要、最近的批注和伴读对话（只到读过的地方）。

## 0.15.0 · 2026-12-02

这一版来自 12-02 的反馈，是正式版之前最后一批功能：扫描书的文字顺序可以自己修，语气可以自己写，回顾页好找好看，划线下的讨论能放图。

**扫描书：自己调整这一页的文字顺序**
- 扫描版 PDF 的页面上，顶栏「本机识别文字」旁边多了「本页文字顺序」。打开后每个文字块标着序号：按想读的顺序依次点一遍，或在右边列表里上下挪；图上的装饰字、页眉之类可以标成「不是正文」，Claude 读书、搜索时就不会把它们串进句子里（页面上仍能选中复制）。一块里混了别的字，可以「拆开」。随时能「恢复自动顺序」。
- 也可以点「让 Claude 整理」：另开一个一次性的 Claude 会话看这一页的图，给出建议顺序，你点保存才生效。它和伴读会话完全分开，不会打断伴读，也不留会话记录。
- 这一页已有的划线会自动重新对位；对不上的原样保留，卡片上会说明。改之前自动备份批注。
- 普通 PDF（自带文字的）不出现这个入口。

**自己写 Claude 的语气**
- 设置页「阅读风格」旁边的「管理语气」：新建、编辑、删除自己的语气提示词，设为当前。自带的几种不能直接改，可以「复制一份来改」，以后升级不会冲掉你的改动。
- 改了语气要重新启动伴读才生效。选了伴读角色时，角色会用你写的语气。

**随读段评：一眼看出每一批从哪开始**
- 侧栏「批注」里，Claude 每一批随读段评的第一条上方有一条分隔线，写着「随读段评（读完一章）· 12/2 14:30」。
- 也可以在书页上给每批第一条划线顶上加一条细线，默认关，设置页「批注与收藏」里打开。

**回顾页**
- 选书改成可以搜索：输入书名、作者或拼音首字母，上下键挑、回车选中。
- 划线下的讨论可以点开看全文，右上角「全部展开 / 全部折叠」。

**划线下的讨论可以放图**
- 批注的回复框里也能 Ctrl+V 粘贴或拖入图片了，Claude 会先看图再回。阅读器、收藏页、回顾页、纪念页里讨论带的图都显示缩略图，点开放大。
- 11-28 那张玻璃壶照片和 Claude 的回答，从伴读对话挪到了「各大家族委托定制的餐具上通常会有自己家族的盾形徽章」那条划线的讨论下面，接在原来的对话后（迁移前自动备份）。

## 0.14.0 · 2026-11-29

这一版接着 11-29 的反馈：给 Claude 看图不用切到终端；读完的书可以正式再读一遍；纪念页能看清每一段是怎么读的。

**在阅读器里给 Claude 看图**
- 伴读输入框、选中文字后「问 Claude」的输入框里，可以直接 Ctrl+V 粘贴图片，或把图拖进去。发送前上方显示缩略图，点 × 去掉；一条最多 4 张，只发图不写字也行。太大的图会自动缩小再发。
- Claude 收到后先看图再回答（新增 `get_attachment` 工具）。对话里的图显示成缩略图，点一下放大，Esc 关闭；收藏页、纪念页里收藏的带图消息也有缩略图。
- 11-28 在终端里发的那张玻璃壶照片和 Claude 的回答，已经搬进《现代设计史》的伴读对话里（11/28 18:40，第 29 页）。
- 暂不支持：批注回复框、书单页留言里贴图。

**正式「再读一遍」**
- 书库每本书的「⋯」菜单、纪念页、读完时的 🎉 提示里可以开启「第 n 遍」。开启后回到书的开头，目录打勾、随读段评、读完判断都按这一遍重新算。没开启时，读完后随手翻翻和以前一样，不算新的一遍。没读完的书也能「从头再读」，上一遍读到哪记在纪念页。
- 刚开启、还没认真读几分钟（30 分钟内、读了不到 10 分钟）可以撤销：提示条、书库菜单、纪念页都有入口，误点不会弄乱读完记录。
- 以前的批注都还在，侧栏和弹出面板上带一个小小的「第 1 遍」标签。
- 重读时 Claude 每章照常写段评，会看到自己上一遍在这章写过什么，尽量写新的体会；以前读过的内容不算剧透。
- 书库卡片显示「第 2 遍 · 读到 x%」；纪念页按遍列出每一遍从哪天读到哪天、读了多久；足迹里多了「开始读第 n 遍」。重读时「剩余时间」不会被算得特别长。

**纪念页「每一段阅读」**
- 按天列出每一段从几点读到几点、读了多久、中间开着没读多久、读了哪几页、划了几处、聊了几轮，两段之间离开了多久。默认最近 3 天，可以展开全部。
- 这一版之前的日子只记了按小时的时长，只能给个大概，会写明。

## 0.13.0 · 2026-11-29

这一版来自 11-29 的反馈：Claude 新写的东西会自己冒出来，批注不用一条条点开看，扫描书的文字对得上原文。

**Claude 新写的，一眼看得到**
- Claude 新留的批注、在任何批注下新写的回复，书页上那条线带一圈柔光，侧栏卡片标「新」。
- 什么时候不再标「新」，设置页「批注与收藏」里可以叠加着选：点开看过之后（默认开）、下一批随读段评来了之后（默认开）、过一段时间之后（默认关，30 分钟）。也可以整个关掉。
- 这一版之前的批注都算看过，不会一下子全亮。

**批注看起来更省事**
- 侧栏「批注」页右上角「全部展开 / 全部折叠」，一次看完所有讨论。
- 设置里可以改成点有讨论的卡片时在卡片里原地展开，能直接回复；改颜色、删除在「更多…」里。默认仍是弹出面板。书页上点划线照旧弹面板。
- 没收藏的 ☆ 只在鼠标移到那条消息或卡片上时出现，已收藏的 ★ 一直在；设置里可改回常驻。
- 修复：收藏、改颜色之类的操作有时会误弹「Claude 回复了你」。

**扫描书文字对齐**
- 修复：屏幕较宽时（比如 1920×1080 缩放 125%），PDF 页面被站点的页宽上限挤窄了，叠在上面的识别文字没跟着缩，越往右偏得越多，划线和选区会多出一个字。普通 PDF 的文字层也受影响，一并修好。和 0.11.0 的文字重排无关。
- 识别文字的框四周有留白，现在收进来，选区和划线贴住字。

**书单**
- 编辑书单时把书名换成书库里的另一本书，作者跟着换；换成书库里没有的书，之前自动填的作者会清掉。

## 0.12.1 · 2026-11-28

- 修复：双击「和Claude一起读.bat」用 Windows 终端打开伴读时，新窗口是隐藏的，看不到伴读终端（0.11.0 引入：启动时带了「隐藏窗口」参数，Windows 终端照着把整个新窗口藏了起来）。

## 0.12.0 · 2026-11-28

这一版接着 11-28 的反馈，让读过的东西收得住、看得见：收藏常用的批注和对话，每本书有自己的纪念页，合上书时看到这一段读了多少。全部是本机数据，不新增任何对 Claude 的调用。

**收藏**
- 批注（你的和 Claude 的）、伴读面板里的消息上都有一颗 ☆，点一下收藏，再点取消。
- 阅读器侧栏新增「收藏」页：只看这本书的收藏，可按书中位置或收藏时间排，点一条跳回原文（批注会直接打开）。
- 顶部导航新增「收藏」页：所有书的收藏放在一起，按书分组或按时间排，可以搜索、按书筛选，点「跳回原文」打开那本书。
- Claude 查你的批注时能看到哪些是你收藏的。

**每本书的纪念页**
- 回答「这本书我花了多久读完」：从哪天读到哪天、跨了几天、其中几天翻开过、总共读了多久、平均每天、最长的一天；每天读了多久的小柱图，常在什么时段读。
- 你划的线、写的批注、Claude 的批注、和 Claude 聊了几轮；外文书的生词数、小说的人物数；这本书的收藏和陪读摘要。
- 入口：书库每本书的「⋯」菜单、足迹页「每本书花的时间」（点一本进纪念页，纪念页上有「再翻翻这本书」）、读完时的 🎉 提示（多了「看看纪念页」）、阅读器目录页底部的小链接。在读的书也能看。足迹页还是原来的时间线，两页可以互相跳。

**合上书的小结**
- 从阅读器回到书库，顶部出现一张小卡片：「刚才在《X》读了 23 分钟 · 第 40–52 页 · 划了 3 处」，加上今天一共读了多久；连着几天在读才提连续天数，断了不提。今天读完了会写出来并链到纪念页。直接关掉标签页，下次打开书库时也会出现。点 × 关掉后，同一段不再出现。
- 离开阅读器时补报最后不到 30 秒的阅读时长，小结里的分钟数更准。

## 0.11.0 · 2026-11-28

这一版来自 11-28 的反馈：读扫描书更顺，伴读在做什么看得见，深色模式和启动方式可以自己选。

**扫描书的文字顺序**
- 本机识别的扫描版 PDF，图文混排、多栏的页不再把图上的字插进正文句子里（比如右栏正文中间夹着左边图上的英文标签）：先分出栏和块，整栏读完再读下一栏，图上的标签、图注各自成段。普通单栏页一个字都不变。
- 老书启动时自动按新顺序重排，不用重新识别；第一次启动要重建这几本书的检索索引，期间会慢一两分钟。原来划在串行文字上的线会换成连贯的原文，原引文另存，改之前的批注文件也备份了一份（`annotations.pre-layout2.json`）。

**伴读看得见**
- 顶栏显示伴读用的模型（「Claude 在线 · Opus 5.5」），设置页可以关掉；中途用 /model 换模型也会跟着变。
- Claude 在忙时顶栏显示在做什么（「正在写段评…」「正在回答你的问题…」）；这时你发的问题下面会提示「Claude 正在忙别的，写完就来」。消息本来就不会丢，现在能看到它在排队。
- 写段评时 Claude 能看到你这一章自己划的线，想就某一处说话就回在那条划线下面，弹出「Claude 回复了你在第 N 页的划线」，点「看看」跳过去。设置页「对你划的线有话说时」可改回在伴读面板里说（0.10 的做法）。

**可以自己选**
- 深色主题下的 PDF 页面：反色（默认，原来的样子）/ 原样 / 调暗，在「Aa」和设置页里选。带图的书适合原样或调暗。
- 双击「和Claude一起读.bat」时，装了 Windows 终端就在 Windows 终端里打开伴读（Windows 10 不能把它设成默认终端，所以由启动脚本来做）；`config.local.json` 里写 `"terminal": "console"` 改回当前窗口。

## 0.10.0 · 2026-11-27

接着 0.9 的 Kindle 对照审查，做完剩下的两组：日常操作更顺手，书库更好找书，读书时可以更专注。

**操作更顺手**
- 选中文字的工具条加了「笔记」：一步划线并打开批注框直接写。关掉时写了字就自动保存，没写就不留这条划线（参考 Kindle）。顺带修了 Claude 回复或改颜色时，写了一半的批注被冲掉的问题。
- 删除划线 / 批注后，提示条上有「撤销」，8 秒内点它原样恢复（批注、颜色、讨论回复都在）。服务重启后不能撤销。
- 书内查找：右下角出现「‹ 3/17 ›」，Enter / Shift+Enter / F3 或点箭头逐处跳，同一页的第 2、3 处也能准确定位，Esc 关闭。Ctrl+F 默认打开书内查找（浏览器自带的查找在这里只搜得到已载入的几页）；在查找框里再按一次 Ctrl+F 交给浏览器，也可以在快捷键表里改回浏览器查找。
- 单键快捷键：T 目录、B 书签、[ 侧栏、F 收起 / 展开顶栏和侧栏、? 快捷键表。在输入框里或按着 Ctrl / Alt 时不触发。

**专注与书库**
- 侧栏开关会记住（全局记，窄屏除外）。「Aa」最下面新增「专注模式」（默认关）：进书时收起顶栏和侧栏，鼠标碰窗口顶边出顶栏，按 F 全部展开。
- 书库搜索框：书名、作者、拼音首字母（如 xgdjk 找《写给大家看的设计书》）即时过滤，和状态、标签、书单筛选叠加；Esc 清空。拼音用浏览器自带的中文排序算出，不加依赖，多音字取常见读音。
- 书库顶部「继续阅读」最多显示 3 本最近在读的书（读完、搁置的不放），设置页「书库」里可以关掉。
- 「读外文书」设置新增「查过的词自动进生词本」（默认关）：本地词典或 Claude 查到的词带着出处原句自动加入，不重复加，手动移除过的不再自动加。生词本页显示「自动」小标，可以按来源筛选。

## 0.9.0 · 2026-11-27

这一版来自 11-27 的反馈：参考 Kindle、Apple Books、Readest、KOReader，把「读书本身」的手感打磨一遍，再修两处设置和书库的小问题。

**翻页与跳转**
- PDF：PageDown、↓、空格改为先滚一屏（留一点重叠），这一页底部露出来才到下一页，不会再悄悄跳过半页；往回翻落在上一页底部。「Aa」里可改回「翻页键：按页」（0.8 的行为）。适合整页、双页时 ← → 仍整页翻。
- EPUB 翻页模式：滚轮、空格、↓ / ↑ 也能翻页，触控板惯性只翻一页；两侧翻页箭头淡淡常显。
- 跳转后可以「返回原处」：从目录、查找、批注、书签、术语、生词本等跳走后，左下角出现「← 回到 …」，点它或按 Alt+← 回去（参考 Kindle / Apple Books 的返回条）。
- 点顶栏页码直接输入跳页（PDF 填页码，EPUB 填百分比）。Claude 消息、笔记、批注里的「第 N 页」「75、80、102页」「p.45」可以点。
- PDF 重新打开回到上次那一屏，而不是那一页页首。顺带修了重开 PDF 时屏幕上的页和顶栏页码对不上（差几页）的问题。

**进度与排版**
- 顶栏显示「本章还剩约 N 分钟」，按你读这本书的速度算，点一下切换全书剩余 / 隐藏；书库「继续阅读」卡片上也有。参考 Kindle 的剩余时间。EPUB 的「位置」改为从 1 数起。
- 「Aa」扩成完整的排版面板：字号；EPUB 另有字体（宋体 / 楷体 / 黑体 / 衬线等）、行距、正文宽度、两端对齐，中文书和外文书各记一套；默认值就是原来的样子。
- 新增米黄、豆沙绿两档护眼主题，阅读器、书库、设置页都跟着变；在「Aa」、顶栏 ◐ 和设置页切换。

**书库与设置**
- 书库页的书单：最近在读的书所在的书单排前面，全部读完的排后面；设置页新增「书库」一节，可改回「和书单页一样」，或隐藏读完的书单。
- 词典目录：词典可以拖动排序（↑↓ 按钮仍在）。修复第二次点「保存」会跳回默认目录。

## 0.8.0 · 2026-11-25

这一版让 CC伴读不只陪你读学习类的书：读小说有了追书的朋友，读外文书有了词典和生词本，伴读可以换语气、换成你喜欢的角色。

**小说**
- 每本书可以设为「学习类」或「小说」：书库「⋯」菜单或阅读器「Aa」里切换。看起来像小说的书（TXT 导入、目录里有好几个「第N回」）会问你一句，不会自动改。
- 小说里 Claude 像一起追书的朋友：读完一章时批注聊人物动机、伏笔、文笔和情绪，不出自测题、不整理术语；一段读完时记下你对人物和剧情的看法、在追的悬念。学习类书的做法不变。
- 阅读器新增「人物」页（只有小说才有）：人物档案、伏笔（已回收 / 未回收）、滚动剧情摘要，都只显示到你读到的地方。每条信息都记了出处，身份揭晓、配角变主角、两人原来是同一个人，都要读到那一处才显示。人物可以导出成 SillyTavern 角色卡，或一键「设为伴读角色」。
- 防剧透更严：小说里 Claude 要读你没读到的部分必须先问你，你同意的原话会被记下。每本书可以单独打开「我不怕剧透」。小说默认不用「进入章节时」批注，设置里可以打开（写明了风险）。
- 参考 MoRead 的人物档案（CharacterDossier / ExtractedCharacterCard 的字段映射）。改动：从「整份提取、记提取范围」改成「每条信息记出处」，合并人物也记揭晓位置，这样才能做到逐段防剧透。

**读外文书**
- 双击或选中外文单词弹出词典卡片（EPUB、PDF 都行）：先查你自己的 MDX 词典（放进 `词典/` 文件夹，设置页可排序、启用；也可以改成别的目录），自动还原复数、过去式等词形；查不到可以请 Claude 写一条，存下来下次直接用。
- 词下注释：Claude 挑出这一节对你偏难的词，EPUB 里在词下方标一行小字释义（画在叠加层上，不影响划线），PDF 在侧栏「外语」里列出。
- 段落翻译：选中一段点「翻译」，Claude 翻好显示在侧栏，翻过的会缓存。
- 生词本页：按语言分开，记出处原句和位置，可以标记已掌握、点一下跳回原文。Claude 能读生词本，说「考考我」就陪你复习。
- 每本书一个学习语言（自动检测，可改），全局一个译文语言（默认简体中文，可选其他，方便母语不是中文的人）。读母语书时这些功能都不出现。
- 参考 MoRead 的 `core/dictionary`（本地词典优先、AI 词条兜底、词下注释、段落翻译、学习语言）。MDX 解析没有用 js-mdict（AGPL，与 MIT 不兼容），按 writemdict 公开的文件格式说明（MIT）自己实现，支持 v1.2 / v2.0、加密索引、GBK / Big5 / UTF-16 词典；LZO 压缩的老词典暂不支持。

**伴读风格、角色卡、世界书**
- 阅读风格：朋友 / 苏格拉底式追问 / 简洁 / 一起追书的书友 / 外语老师，在设置页选。用 Claude Code 的 output style 实现，只在「和Claude一起读」启动伴读时生效，不影响开发会话和其他项目。默认「不使用」，升级后伴读的语气和以前一样。
- 伴读角色：导入 SillyTavern 角色卡（PNG / JSON，V1 / V2 / V3），Claude 用角色的口吻陪读、开场打招呼，侧栏显示角色头像和名字；陪读规则和防剧透照旧。解析参考 MoRead 的 SillyTavernCardParser，补上了 iTXt / zTXt 块和 V3 的 nickname。
- 世界书：角色卡自带的世界书和单独导入的 SillyTavern 世界书，按关键词把设定附在消息后面（终端和阅读器都有效），有字数上限，可以「试一试」。匹配规则参照 SillyTavern / TauriTavern（主次关键词逻辑、常驻、大小写、整词、扫描深度、概率、order 与预算），代码自己写；预算不够时跳过放不下的长条目、继续放后面的，而不是直接停。
- 「和Claude一起读.bat」改为调 `scripts/companion.mjs`，按设置生成启动参数。

**修复**
- 从 git worktree 或另一份拷贝里启动伴读时，不会再把正在用的阅读器服务（8848）停掉。
- TXT 导入的分章、编码识别、书名作者识别改为自己重新实现：原先的分章规则取自 GPL-3.0 的 Legado，与本项目的 MIT 许可不兼容，已移除。顺带改进：只有 3 章的短篇也能分章；前后文和编号不对的「第三章说过……」之类正文不再被当成章名；目录页不会被当成章；卷名并进下一章标题；无 BOM 的 UTF-16、Big5、Shift_JIS、西欧单字节编码能识别；古腾堡公版书的版权说明自动去掉；文件名里的「全本」「精校」等噪声会清掉。

**新增 MCP 工具**：`set_book_type`、`list_characters`、`save_character`、`merge_characters`、`list_foreshadows`、`save_foreshadow`、`save_plot_summary`、`lookup_word`、`save_dict_entry`、`save_glosses`、`save_translation`、`list_vocabulary`、`save_vocabulary`。

## 0.7.0 · 2026-11-25

这一版来自 11-25 的一批反馈：让伴读出了状况时你能看到，让书单真正用起来，再补上更多格式和网页。

**看得到伴读做了什么、没做什么**
- 阅读器目录里，Claude 评过的段落标题后有个小点；没派出去的段落（读得快跳过了、当时 Claude 不在线、当天次数用完了）单独标出来，点「补发」就能请 Claude 补写。Claude 不在线时点了也行，等它上线会自动补上；不想补点 × 。
- 读的时候某一段没派出段评，屏幕下方会轻轻提示一句，可以直接补发。
- 以前漏掉的段落也从旧记录里推断出来了，拿不准的不报。
- 「足迹」页顶部新增一块，汇总所有书里没派出去的段评、在等 Claude 上线的学习摘要和最近的报错；一切正常时不显示。
- 程序出错会自动记下来（`data/errors.jsonl`）。「复制报错信息」生成一段可以直接贴进 GitHub issue 的文字：书名换成编号，不含书的内容、批注和对话，路径和用户名也隐去了。

**书单进了书库，多种排序**
- 书库里可以直接选一个书单：书按书单顺序排，最上面是「下一本」，点一下就接着读；读完的变淡，还不在书库的书显示成虚线占位。书单页每个书单有「在书库里看」。
- 书库排序：最近阅读、加入书库时间、书名、作者、阅读进度、阅读时长，选书单时还有「书单顺序」。书名作者按拼音排，选择会记住。

**设置页**
- 开关、子项、子项的子项逐级缩进；大部分说明文字删掉了，靠布局说明从属关系。
- 「怎么分段」的两组参数都直接摆在各自选项下面，不用先切换才出现。
- 没有目录的书，现在按你设的「每段页数」「每段条数」分段（以前固定每 10 页、条数按密度算），章节大纲和阅读器里的章节也用同一个划分。改了分段方式后，Claude 已经评过的页不会重复派。
- 读到一章最后一页停着的时候，不会再提前说你「读得快」。

**阅读器显示**
- 顶栏新增「Aa」：PDF 单页 / 双页 / 双页（封面单独），适合宽度 / 适合整页 / 实际大小；EPUB 翻页 / 滚动、单栏 / 双栏。原来的「翻页 / 滚动」按钮收进了这里。参考 Apple Books 的显示面板。

**更多格式**
- 现在能读 TXT、Markdown、MOBI、AZW3 / AZW、FB2 和 CBZ（漫画）。放进书库时自动转成 EPUB（缓存在 `data/books/<id>/converted.epub`），阅读、搜索、批注、Claude 伴读都和 EPUB 一样。转换中打开会提示稍等，转换失败会说明原因。
- TXT 自动识别编码（UTF-8、GBK、Big5、UTF-16 等），按「第X章 / 第X回 / 卷 / Chapter N / 序章 / 番外」等标题分章，分不出章就每约 1 万字一节；从文件名或开头的「作者：」识别书名作者。分章规则参考 MoRead（与 Legado 同源）。
- MOBI / AZW3 解析借用 foliate-js；FB2 支持图片、脚注、多层目录；Markdown 按标题分章，只收同一文件夹里的图片。
- 书库里原来被忽略的 TXT 等文件，升级后会出现在书库里。

**导入网页**
- 书库页「导入网页」：粘贴网址（可以一次贴好几个，夹在别的文字里也行），或打开浏览器导出的收藏夹文件按文件夹勾选。每个网页存成书库「网页」分类里的一本 EPUB，正文图片一起存下，同一个网址不重复导入，PDF 链接直接存。
- 打不开、要登录、被网站拦截、不是文章的网页会逐条说明原因。为安全起见，不导入本机和局域网地址。
- Claude 伴读时也能帮你把网页存进书库（`import_web_pages`）。
- 用到 Mozilla Readability（Apache-2.0）、linkedom（ISC）、iconv-lite（MIT）。

**找东西、查资料**
- 查找面板底部「没找到？让 Claude 找」：记不清原话时，Claude 按意思在书里找，找到后在伴读面板告诉你页码和原文。
- 伴读约定里加上：书里没讲清的背景，Claude 可以上网查（会注明来源，不剧透），伴读模式下不再为此弹权限确认。

**其他**
- 「加入书库时间」改为第一次在书库里看到这本书的时间，记在 `data/paths.json`。

## 0.6.6 · 2026-11-25

- 修复：随读段评会漏掉读得不算慢的段落。以前一段不管多长，都要认真读满 3 分钟才算读完。配图多的书 10 页读 2 分半很正常，却被当成快速翻过，悄悄跳过了。现在按篇幅算，默认每 10 页至少 1 分钟（EPUB 每 6000 字算 10 页）。设置里可以换回原来的「固定时长」。
- 没派出去的段评会留下记录：读得太快、当时 Claude 不在线、当天次数用完，这三种情况以前都不留痕迹。现在服务日志里会写一行，并记进 `proactive.json` 的 `missed`，下一版会在阅读器里显示出来，还能补发。
- 修复：往书单里加书库里已有的书，作者栏留空时，作者没有自动填上。现在会用书库里这本书的作者，按书名对上的书也一样。

## 0.6.5 · 2026-11-21

- 修复：书库「继续阅读」里的小封面，书名较长时最后一个字会压到右下角的格式角标上。现在给角标留出位置，书名放不下就换列。
- 示例 EPUB 的作者从「墨知示例」改为「CC伴读示例」，README 里的书库截图同步更新。

## 0.6.4 · 2026-11-21

- README 加上截图（示例书 + 演示数据）：阅读页与伴读对话、批注讨论、书库、足迹。
- 调试：新增 `MOREAD_LIBRARY_DIR` 环境变量，临时换一个书库而不改配置文件（截图、测试用）。

## 0.6.3 · 2026-11-21

准备公开发布：项目定名「CC伴读」，仓库名 `moread-claude-reader`。

- 改名：页面标题、书库标题、导出的 Markdown、启动提示里的「墨知 / 墨知桌面」改为「CC伴读」。阅读器发给 Claude 的内部标记（`[墨知 kind=...]`、`[墨知伴读]`）不变。
- 采用 MIT 许可证（`LICENSE`），package.json 补上名称、简介、许可、Node 版本要求和关键词。
- README 换成公开版：功能与原理、安装步骤、致谢与参考、同类项目。本机专用的说明在 `CLAUDE.local.md`。

## 0.6.2 · 2026-11-21

为公开发布做准备，本机的使用方式不变。

- **本机配置单独存放**：新增 `config.local.json`（不入库），只写想改的项，会覆盖 `config.json` 里的默认值。所有读配置的地方（服务、启动器、hook、模型下载脚本）统一走 `server/config.js`。本机的书库路径 `../书库` 移到了这里；公开的默认书库改为仓库里的 `./书库`。
- **示例书随仓库发布**：`书库/示例/`（《Git 图解入门》PDF + EPUB，由 `scripts/make-samples.mjs` 生成的原创内容）。书库里的其他书不会被提交。
- **伴读约定拆成两份**：`CLAUDE.md` 只留通用的约定；本机路径、真实数据提醒、版本管理习惯移到 `CLAUDE.local.md`（不入库，Claude Code 会一起加载）。
- 调试脚本里的 Chrome 路径可用 `CHROME_PATH` 环境变量覆盖。

## 0.6.1 · 2026-11-19

- 修复：更新代码后点「启动阅读器」仍然打开旧版。阅读器服务在后台常驻，关掉浏览器并不会停，启动器看到它在跑就直接用了。现在服务会报告自己的代码版本，启动器发现不一致就请它把数据写完后退出，再启动新版。伴读监听拉起服务时也一样。

## 0.6.0 · 2026-11-19

这一版整理书库：书多了以后能按状态、分类找书，能按顺序一步步读完一个领域。

- **阅读状态筛选**：书库顶部按「在读 / 未读 / 读完 / 搁置」筛选，带数量，下次打开还记得。「搁置」是手动标的（暂时不读了），再翻页会自动回到「在读」。参考 MoRead 的 `BookReadState`（手动标记优先，其余由进度推出）。
- **分类和标签**：书库里的子文件夹就是分类，不用手动打；另外一本书可以有多个标签。每本书右上角的「⋯」菜单里加减标签（已有的标签一点就加）、搁置、标记读完、加入书单。Claude 可以用 `set_book_tags` 帮你分类。参考 MoRead 的 `ShelfEntities`，简化为字符串标签 + 文件夹分类，没有做多级分组。
- **挪文件不丢记录**：以前书的身份由文件路径算出，把书挪进文件夹就变成「新书」，进度和批注都对不上了。现在记下每个路径对应的书（`data/paths.json`），新出现的文件和某个刚消失的文件同名同大小，就认作同一本书。
- **书单**（新页面，顶部导航「书单」）：
  - 有顺序，可以建多个；标出读完几本、下一本该读哪本。
  - 可以列书库里还没有的书，放进书库后按书名自动对上（「设计心理学1：日常的设计」和「设计心理学1 日常的设计」算同一本）。
  - 每本可以写一句为什么读、读到哪一步读它；上移、下移调整顺序。
  - 「发给 Claude」：请 Claude 推荐或调整，它会直接改书单，回话显示在书单顶部。伴读时也可以直接说「给我排一个 UI/UX 入门书单」。新工具 `list_reading_lists` / `save_reading_list`。MoRead 的书架整理要用户在界面确认方案，这里书单只是清单，不动书和正文，所以让 Claude 直接加，加错了删掉就行。
  - 读完一本书时，Claude 会知道它在哪个书单里、下一本是什么，祝贺时顺带把两本书联系起来。`get_reading_progress` 也会带上这一项。

## 0.5.0 · 2026-11-19

这一版修的是「阅读记录不可信」和「章节划分错了」两类问题，来自读《设计心理学》时的反馈和阅读记录。

- **读完状态**：读到正文结尾自动标记「已读完」（书末的参考文献、索引、致谢不用翻完），重翻时显示「已读完 · 重读到 74%」，进度条保持满格；顶栏可以手动标记 / 取消。读完那一刻会请 Claude 写一版读完时的学习摘要。之前读完的书启动时自动补记。参考 MoRead 的 `BookReadState`（读完由进度推出、可手动覆盖）。
- **重建目录**：有的 PDF 自带书签是每页一个页码（《设计心理学》有 350 条「1」「2」「3」），阅读器认不出章节，只能每 10 页当一章。新工具 `save_toc`：Claude 读书里印的目录页，算出页码偏移后重建目录，原目录保留、可在目录面板恢复。目录不可用时目录面板会提示，一键请 Claude 重建。（MoRead 只支持 TXT 重新分章，PDF / EPUB 没有可借鉴的做法；pdf.tocgen 这类按字号找标题的工具对扫描版无效，所以交给 Claude 读目录页。）
- **随读段评两种分段**（设置页「怎么分段」）：
  - 按章节：一章一次，条数按篇幅算（默认每 10 页最多 4 条，EPUB 按 6000 字折 10 页），任务里会写明「这一章 40 页，大约 X–Y 条」。以前只给一个固定范围，Claude 每次基本都写 5 条左右，跟章节长短无关。
  - 按页数分段：长章每读 N 页（默认 10）来一次，每次条数固定，就是之前目录坏掉时那种更密的效果。
  - 读完整本书之后的重翻不再派段评。
- **学习摘要不再丢**：
  - 修复：一段阅读要在离开 10 分钟后才算结束，这时 Claude 如果不在线（比如说完晚安就关了终端），这次总结会被直接丢弃。现在先排队，Claude 下次上线时补做，并注明是补做。
  - 修复：进行中的阅读只存在内存里，服务重启就没了。现在存进阅读状态，重启后接着算。
  - 不满 15 分钟的几段会攒起来，攒够再总结；每天只读几分钟的话，攒了两天以上、满 5 分钟也会总结一次。以前短于 15 分钟的阅读永远不会触发。
  - 「覆盖更新」改为「在旧版基础上增补」：任务里附上旧版摘要，工具说明要求保留仍然成立的兴趣、困惑和话头；新版比旧版短很多时，工具会把旧版发回去请 Claude 核对。
- **后台不算在读**：以前只要窗口没最小化、鼠标从上面划过，就算一次操作。现在要求阅读器在前台且窗口有焦点；切走的时间另记为「开着没读」，足迹页会显示，不算阅读时长。
- **自选荧光笔颜色**：设置 → 阅读，最多加 8 个，可以写上用途；出现在选区工具条四种颜色后面。
- 调试：`scripts/ui-check.mjs` 支持 `MOREAD_PORT`（以前固定截 8848 的真实数据）。

## 0.4.1 · 2026-11-10

- 修复：《现代艺术150年》显示成「ssreader」。这本 PDF 由超星阅读器制作，自带的书名和作者都被写成了软件名。现在遇到这类无效信息（ssreader、untitled、Word 文件名、纯数字等）就改用文件名。
- z-library 式文件名「书名 (作者) (z-library.sk, …)」会拆成书名和作者，书库里不再显示那串后缀。不需要重新解析，启动时直接修正。

## 0.4.0 · 2026-11-10

- **扫描版 PDF 本机文字识别**：书库和阅读器里的「识别文字」按钮，用 RapidOCR 在本机识别（`scripts/ocr.py`、`server/ocr.js`），排队、暂停、断点续识别；从当前阅读位置往后先做。
- 识别出的文字并入正文：查找、混合检索、Claude 读原文和随读批注都能用；阅读器在扫描页上叠透明文字层，可以选中、划线、问 Claude。界面上标注「本机识别文字」，Claude 读到时也会被告知可能有错字。
- OCR 分段：按本页常见行距和正文边界判断换行与分段，不被页眉页码干扰。

## 0.3.2 · 2026-10-31

- 修复：Claude 对答案时看不到用户之前写的批注。回复批注时发给 Claude 的消息只有原文和这一句回复，没有批注上写的内容（常常就是练习答案）和之前的讨论，还把用户自己的批注说成「你的批注」。现在消息里带上：是谁的批注、批注内容、最近的讨论；提问和留言会附上用户在这一页写过的批注。伴读监听和 `get_questions` 共用同一套格式（`server/inbox.js`）。
- `list_annotations` 新增 `query` 关键词筛选；伴读约定里要求对答案、复习时先查用户自己的批注。
- 调试脚本 `mcp-call.mjs` 支持 `MOREAD_PORT`。

## 0.3.1 · 2026-10-26

- 修复：读完一章没有触发随读段评。有的 PDF 把所有章节书签都挂在「目录」下面，旧逻辑只取目录最上层，整本书被当成一章。现在优先按「第N章 / Chapter N」标题找章，不论它在目录第几层；没有这类标题时找一层能把书分得合理的目录；每页一个页码书签的扫描版按 10 页一块。
- 修复：每章的阅读时长只存在内存里，服务重启就清零，导致「至少读 3 分钟」永远不满足。现在存进阅读状态。
- 调试：新增 `MOREAD_PORT`，测试服务必须换端口。

## 0.3.0 · 2026-10-26

- 新增 `view_page` 工具：服务端用 pdf.js 把 PDF 页面渲染成图片交给 Claude，可用 `region` 只看页面一块（放大小图、公式、代码截图）。不需要安装 poppler，也遵守防剧透范围。此前 Claude 用自带 Read 工具看 PDF 页面，但它依赖 poppler 的 pdftoppm，本机没有，所以看不到图。（MoRead 本身不支持 PDF，没有可借鉴的做法。）
- `read_book_section`、`get_reading_progress` 的看图提示改为 `view_page`；伴读约定里要求被问到图时先看图再回答。

## 0.2.1 · 2026-10-26

- 修复：伴读模式下「问 Claude」没有任何反应。原因是 Claude Code 的 channels 功能在本账号尚未开放，消息被静默丢弃，而桥接程序仍把它们标成了已读。改为由 Claude 用 Monitor 工具运行 `scripts/watch.mjs` 监听阅读器（`/companion`），不再依赖 channels。被吞掉的那条提问已恢复为未读。

## 0.2.0 · 2026-10-26

从 MoRead 迁移陪伴类功能。

- **主动陪读**（伴读模式下）：读完一章自动随读段评（可改为进入章节时）、整理术语、写大纲；卡住时问一句、回来时打招呼、读完一段静默记录学习进度、休息提醒。每日额度与总上限可调。
- **陪伴足迹**：认识天数、有效交流轮数（口径同 MoRead）、一起读的书、常聊时段、按天时间线、里程碑。终端里的对话也通过 hook 计入。
- **阅读统计**：时长、连续天数、近半年热力图、24 小时分布、每本书用时。
- **长期记忆与学习摘要**：Claude 记住你的理解、困惑、兴趣和习惯，跨书可检索；每本书一份学习进度摘要。设置页可查看和删除。
- **知识整理**：章节大纲（要点带原文依据，可点击跳转）、术语表、书签。
- **查找面板**：精确匹配 + 按意思找相关段落。
- **回顾页**：跨书浏览划线与笔记、筛选、导出 Markdown、勾选后发给 Claude。
- **设置页**、**深色模式**、单本书导出 Markdown、Claude 在线状态显示。
- 新增 MCP 工具：`save_chapter_outline`、`list_outlines`、`save_term`、`list_terms`、`save_book_summary`、`save_memory`、`recall_memory`；`add_annotation` 增加重复检查与未读范围检查。

## 0.1.0 · 2026-10-25

第一个可用版本。

- 本地 PDF（pdf.js）/ EPUB（foliate-js）阅读器：书库、目录、进度、阅读时长
- 划线（四色 / 波浪线）、批注讨论、读书笔记、伴读对话面板
- `moread` MCP：进度、读原文、混合检索（向量 + BM25）、精确查找、看图、批注、笔记、侧栏说话
- 防剧透：默认只读已读范围
- `UserPromptSubmit` hook 自动附上阅读状态；channel 桥接实时推送阅读器里的提问
