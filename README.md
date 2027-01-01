# CC伴读 · 和 AI 一起读书

**简体中文** · [English](README.en.md)

> 本地桌面阅读器，支持 PDF、EPUB、TXT、MOBI、CBZ、CBR 和 ZIP 漫画等格式。你可以单独阅读，也可以请一位伴读看原文、讨论选段、回复批注，读完一章后整理笔记。

## 选择伴读

Windows 用「启动阅读器.bat」打开书库。Mac 请先看 [Mac 本地试用指南](docs/macos.md)。打开「设置 → 伴读」，勾选想显示的后端，选择默认项。只想临时换一次，用启动按钮旁的箭头。手机在「电脑」面板选择。阅读器单独使用时无需安装任何伴读。

- **Codex** 使用本机的 [Codex CLI](https://developers.openai.com/codex/app-server)。先确认终端里能运行并登录 `codex`。需要支持隔离动态工具的 App Server，本次验证版本为 0.179.0。
- **Pi** 使用 [Pi 的 RPC 模式](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/rpc.md)。先在 `pi` 里配置并验证模型。本次验证版本为 1.5.2。所用服务和计费取决于所选提供商。
- **Claude Code 或 Gemini** 仍可单独使用，也能开启「两位一起陪读」。这个开关用于同时启动 Claude 和 Gemini。要自由组合，可在书内点「加入伴读」。下文的 Monitor、终端对话和钩子说明针对 Claude Code。

Codex 和 Pi 的模型栏留空时使用命令行默认模型。也可填写 Codex 模型 ID 或 Pi 的 `provider/model`，下次启动生效。通过阅读器提问和追问，窗口用于查看运行状态。模型会收到处理问题所需的选段、阅读记录和工具返回内容。两种新后端使用临时会话，书里的记录仍由阅读器保存。上下文压缩沿用各自客户端的机制。需要在换书时隔离内容，选择「开一个新会话」。

在书库或阅读页点「关闭伴读」会退出受阅读器管理的伴读窗口，阅读器继续运行。忙碌时请等当前回复完成。整理书库的按钮旁也能单独选后端，勾选“设为整理书库的默认后端”后，自动建议也会跟随这个选择。

### 让更多伴读持续加入

点书内对话框上方的「＋ 加入伴读」，也可在批注的「邀请伴读」里选「加入伴读」。可以从空桌、单人或双人开始，混合使用 Claude、Gemini、Codex 和 Pi。每次加入一位。点成员栏可让其中一位离开，其他人继续。自行在终端启动的伴读需在原终端关闭。

- 从下一问开始，新成员参与各本书的对话、选段提问和批注回复。输入 `@` 可以点名一位或多位。不点名时，原伴读先答，新成员依次补充。点名只决定谁回答，讨论记录仍是共享的。每位分别使用所选服务的额度。
- 电脑上新建名片，给每位取不同名字。比如为 Pi 建「考据」和「读者」两张名片，模型栏分别填 `provider/model`。若两个套餐需要独立登录目录，可将 `"piProfiles": {"套餐甲": "E:/Pi/one", "套餐乙": "E:/Pi/two"}` 合并到 `config.local.json`，换成已经配置好的 Pi 目录，重启后在名片中选择「Pi 套餐」。目录会作为对应进程的 `PI_CODING_AGENT_DIR`，留空沿用本机默认。手机联网可选用已有名片。
- **补看与接替**。加入时默认从下一问开始。也可以预览本书最近 4 条或 12 条发言的摘录（不足时按实际条数），包括书内聊天和批注回复，跳过「临时问一句」。选中另一张 Pi 名片，在「保留现有成员」处选「接替…」，检查要带的摘录后确认。接替默认选中最近 12 条，可改少或不带。新套餐从下次发言开始使用，原套餐离开，其余成员继续。
- **讨论按书共享，会话彼此独立**。例如给两位 Pi 分别取名「小白」和「小青」。你点名小白后，小青下次发言时会收到这段问答。新增 Pi 和 Codex 在原会话里只补看未读讨论。换书、重启或断线重建后，按成员在这本书的参与记录恢复。新增 Claude 和 Gemini 每次从这份记录接续。补看此前讨论最多取最近 8 轮、约 1.2 万字符，长发言会截短。离开再加入会重置身份，是否补看由你重新选择。
- 新成员接收文字、选段和讨论回复，不接收图片，不直接读整本书或承担主动章节任务。名单保留到离开为止。离开不会删除历史，也无法撤回已发出的调用。

### 在批注里临时问一句

打开一条划线或批注，点「＋ 邀请伴读 → 临时问一句」。选 Codex 或 Pi 加入讨论，再点名字、写问题、检查预览，最后点「只问…」。例如，先请一位找信里的矛盾，再请另一位独立判断。想让第二位评论第一位的答案，就选「再带上一条文字回复」。点「离开」可以腾出位置。手机联网时可使用电脑上的名片。

- 每条批注最多两席。电脑上可新建或复制名片，给同一个模型设置不同名字和口吻。可以从阅读风格或角色卡填入文字，保存前可改，最多 800 字符。角色卡只取名字、简介和性格，世界书不参与。内置名片沿用伴读设置，自建名片的模型留空时使用 CLI 默认值。
- 每次点名都会打开独立临时会话，占用所选服务的额度。发送名片名字、口吻、预览中的选段和本次问题，另可附最近一条或四条文字回复。预览最多取选段前 8000 字符，每条回复前 4000 字符。客座没有阅读工具，不会自动读取整本书、记忆、图片或其他讨论。停止可以取消写回，已发给服务的内容和用量无法撤回。
- 问答成功后一起保存在批注下。常驻伴读之后查看这条批注时，也能读到这些问答。普通回复框发给持续参与的伴读。需要继续问客座时，重新点「邀请伴读」。改名或删除名片后，已保存的回复保留当时的名字、模型和口吻。书籍 Markdown 导出保留署名，不附口吻说明。

![阅读页：书页上有 Claude 留的波浪线和高亮批注，右侧是伴读对话](docs/images/reader-chat.png)

<table>
  <tr>
    <td width="33%"><img src="docs/images/annotation.png" alt="点开一条批注，下面是你和 Claude 的讨论" /><br /><b>批注讨论</b> · 在书边和 Claude 你来我往</td>
    <td width="33%"><img src="docs/images/library.png" alt="书库：真实封面、继续阅读、阅读状态与分类" /><br /><b>书库</b> · 真实封面，按状态、分类、书单找书</td>
    <td width="33%"><img src="docs/images/stats.png" alt="足迹：交流轮数、一起读的书、时间线" /><br /><b>足迹</b> · 一起读了什么、聊了多少</td>
  </tr>
  <tr>
    <td width="33%"><img src="docs/images/book.png" alt="一本书的纪念页：读了多久、每一段阅读、收藏" /><br /><b>纪念页</b> · 每本书读完留一页</td>
    <td width="33%"><img src="docs/images/settings-lang.png" alt="设置页的语言：界面语言与 Claude 回复的语言" /><br /><b>五种界面语言</b> · Claude 也用你的语言回答</td>
    <td width="33%"></td>
  </tr>
</table>

<sub>截图用的是演示书库（公版书 + 仓库自带的示例书），批注和对话是演示数据，用 `scripts/make-demo.mjs` 和 `scripts/shoot-readme.mjs` 生成。</sub>

## 和"AI 问答式阅读"有什么不一样

- **Claude 会主动开口**。伴读模式下，阅读器在合适的时机给 Claude 派任务：读完一章留几条段评、整理术语，同一页停太久问一句卡在哪，隔了几天回来打个招呼。每天有额度，可以逐项关掉。
- **Claude 在书上留痕**。批注直接画在书页上（金句高亮 / 知识点下划线 / 值得追问的波浪线），你可以回复，形成一段围绕原文的讨论。
- **Claude 记得你**。每本书一份学习进度摘要，外加跨书的长期记忆：你在哪卡过、对什么感兴趣、喜欢什么类比。
- **跟着你的节奏，不剧透**。默认只让 Claude 读你读过的最远位置。
- **用你自己的 Claude Code 订阅**，不需要 API Key，不经过任何第三方服务。书、进度、批注全在本机。

## 工作原理

```
 浏览器里的阅读器  ──HTTP──  本地服务 (127.0.0.1:8848)  ──MCP──  Claude Code
   选中 / 提问 / 翻页            存进度、批注、消息              读原文、看图、写批注、say
        ▲                            │
        └──── 侧栏实时显示回答 ◄──────┘
                                     │ 有新消息 / 主动陪读任务
                                     ▼
                       scripts/watch.mjs（Claude 用 Monitor 工具挂着）
                                     │ 输出一行通知 → 唤醒 Claude
```

- **Claude → 阅读器**：Claude 通过 `moread` MCP 工具读书、留批注、往侧栏发话。
- **阅读器 → Claude**：你在阅读器里点「问 Claude」、在侧栏留言、回复批注时，消息存进本地服务；Claude 用 Claude Code 的 Monitor 工具运行一个监听脚本，有新消息就被唤醒处理，回答再发回侧栏。**你不用切回终端**。
- 在终端里直接和 Claude 说话也可以：`UserPromptSubmit` hook 会自动附上你正在读哪本书、第几页、选中了什么。

## 界面语言

简体中文、繁體中文、English、日本語、한국어，设置页最上面切换（默认跟随浏览器）。Claude 伴读时也用你选的语言回答。

## 环境要求

- **Windows 10/11** 或 [macOS 试用版](docs/macos.md)（Mac 用 Node.js 24 和 `.command` 启动）
- 使用 Claude 后端时请登录 [Claude Code](https://docs.claude.com/claude-code)，确认支持 Monitor 工具。
- 一个现代浏览器（Chrome、Edge 或 Mac 上的 Safari）
- Windows 需要 git 和 [Node.js](https://nodejs.org/) 18 或更高版本，下面的一键安装会用 winget 补齐缺少的程序
- 可选：扫描版 PDF 文字识别要 Python 3 和几个组件。Windows 可在阅读器内安装，Mac 需手动配置

## 安装

**Mac** 请先看 [macOS 安装和故障处理](docs/macos.md)。以下三种安装方法适用于 **Windows**。

**① 一行命令（推荐）**：打开 PowerShell（开始菜单搜「PowerShell」），粘贴回车：

```powershell
irm https://raw.githubusercontent.com/liangsheng-sys/moread-claude-reader/main/scripts/install.ps1 | iex
```

它会：缺 git / Node.js 时用 winget 装上 → 问你装在哪、书放在哪（都可以直接回车用默认）→ 下载程序、安装依赖 → 在桌面和开始菜单建「CC伴读」「和Claude一起读」两个快捷方式 → 打开阅读器。中途断了（多半是网络）就再粘贴一次，会接着装。

**② 让 Claude Code 帮你装**：在 Claude Code 里说：

> 按 https://raw.githubusercontent.com/liangsheng-sys/moread-claude-reader/main/docs/install-with-claude.md 帮我安装 CC伴读

Claude 会先问你装在哪、书放在哪，讲清楚要做什么，再替你跑上面那个安装脚本。

**③ 手动**：

```bash
git clone https://github.com/liangsheng-sys/moread-claude-reader.git
cd moread-claude-reader
```

然后双击 `启动阅读器.bat`：第一次会自动 `npm install`（没装 Node.js 会提示并可用 winget 装）。想要桌面快捷方式，到阅读器「设置」页最下面点「创建」，或运行 `node scripts/shortcuts.mjs`。下载压缩包解压也一样能用，只是不能一键更新。

第一次打开书时会在后台下载语义检索模型（约 118MB，存到 `%USERPROFILE%\.cache\moread-desk`），下载完之前「按意思找」不可用，其他功能照常。下载中断可运行 `npm run fetch-model` 续传；国内网络可先设 `HF_ENDPOINT=https://hf-mirror.com`。

## 使用

下面以 Windows 和 Claude 为例。Mac 的两个启动文件以 `.command` 结尾，首次运行请按 [Mac 指南](docs/macos.md) 操作。

1. 把书（PDF、EPUB、TXT、Markdown、MOBI、AZW3、FB2、CBZ、CBR）放进仓库里的 `书库` 文件夹（可以有子文件夹，子文件夹就是分类）。里面自带一本示例书《Git 图解入门》（PDF 和 EPUB 各一份，内容是生成的示例文字），可以先拿它试试。想把书库放在别处，见[配置](#配置)。
2. 双击桌面上的 **「CC伴读」**（或程序文件夹里的 `启动阅读器.bat`），浏览器会打开书库。第一次会在后台解析书、建索引。
3. 打开 Claude：
   - **伴读模式（推荐）**：双击桌面上的 **「和Claude一起读」**（即 `和Claude一起读.bat`）。它会以 `/companion` 启动 Claude Code，Claude 挂上监听后，阅读器里的提问和主动陪读任务都会实时到达，回答显示在阅读器侧栏。
     装了 Windows Terminal（`wt`）时会自动在它的新窗口里打开；想留在原来的黑窗口，在 `config.local.json` 写 `"terminal": "console"`。
   - **普通模式**：在本目录运行 `claude`。Claude 只在你在终端说话时响应，但同样知道你读到哪。
   - 第一次 Claude Code 会问是否信任这个文件夹，选信任。项目设置里已预先允许 `moread` MCP 服务器和监听命令 `node scripts/watch.mjs`，一般不用再一个个确认。
4. 监听意外停了，在终端输入 `/companion` 即可恢复，期间的消息不会丢。

也可以用 Claude App 的 Remote Control 连上这个会话，在手机上看 Claude 的回复。

## 功能

### 阅读器

- **划线与批注**：四色划线（可加自选颜色）/ 波浪线；点划线查看批注和讨论，回复会发给 Claude。Claude 新写的批注和回复会标「新」
- **收藏**：批注和伴读消息都能收藏，侧栏「收藏」页签和单独的收藏页跨书浏览
- **发图**：在提问框、伴读面板、批注回复里粘贴或拖入图片，Claude 会先看图再回答
- **再读一遍**：读完的书可以开始「第 2 遍」，随读段评按这一遍重新来，以前的批注都在；防剧透仍按你读到过的最远处算
- **侧栏**：目录（标出已读和 Claude 评过的段落，另有大纲 / 术语 / 书签）、批注（我的 / Claude 的）、笔记、伴读对话、查找（精确 + 按意思，找不到可以让 Claude 帮你找）
- **在同一章夹多个书签**。点顶栏的星星（电脑也可按 B），手机先点书页中间再点书签。点提示里的「编辑」可以起名字。打开「目录 → 书签」，按名称、位置或 EPUB 摘录查找，也能按最近添加排序。PDF 和长条漫画会记住页内高度。旧版只记页码的书签仍可从列表打开。
- **跳回刚才读的地方**。点顶栏的时钟图标打开「跳转记录」，直接选要回去的那一行。手机先点书页中间。电脑也可按 Alt+← 回退、Alt+→ 前进。读脚注或看完批注后，即使「返回原处」已消失，也能回去。每本书每一遍在当前标签页最多保留 50 个位置，刷新后仍可查看。清空记录不会改动进度或书签。
- **找回书页上的讨论**。打开「批注」，输入划线原文、批注或回复里的几个字，点结果对照原文。点「书中顺序」可切换到「最近回复」或「回复草稿」。手机点「批注列表」返回刚才的搜索结果。未发送的回复文字按每条批注暂存在当前标签页，刷新后仍可续写。关闭标签页前请另存重要内容，图片不随草稿保存。
- **回看伴读对话**：电脑和手机都能查找本书的消息和引文。用上下箭头在结果间切换，点章节或页码看原文，点「继续追问」把原段带回输入框。回看时收到新回复，点「新消息 ↓」再过去。伴读面板里未发送的文字和引文会在当前标签页按书暂存，刷新后可以接着写。关闭标签页前请先保存重要内容，图片不随草稿保存。
- **格式**：PDF、EPUB，以及 TXT、Markdown、MOBI / AZW3、FB2、CBZ / CBR（漫画）。后几种放进书库时自动生成 EPUB 阅读副本；TXT 自动识别编码、按「第X章」等标题分章
- **显示**：PDF 单页 / 双页、适合宽度 / 整页 / 实际大小；EPUB 翻页 / 滚动、单栏 / 双栏、字体 / 字号 / 行距 / 页宽（顶栏「Aa」）；浅色、米黄、豆沙绿、深色主题，深色下 PDF 可反色或调暗
- **本章还剩几分钟**：按你的阅读速度估算
- **阅读时长**：只在窗口有焦点、3 分钟内有操作时计时
- **读完判定**：读到正文结尾（不用翻完参考文献、索引）自动标记读完，也可以手动标记
- **目录坏了**（比如扫描版 PDF 每页一个页码书签）：一键请 Claude 根据书里印的目录页重建，原目录保留
- **导出**：单本书的摘要、大纲、术语、划线、笔记、对话导出为一个 Markdown 文件。在桌面的「导出讨论」还可按轮次或批注讨论选择内容，预览 Markdown 或 JSON。图片只记数量，选段引文默认不带。支持文件选择的浏览器可以手动选本地 Markdown（如 Obsidian 笔记），单向更新其中的标记区，区外手写内容不动
- **手机上读**。在 Windows 电脑「设置 → 手机阅读」里允许手机连接，手机和电脑登录同一 Tailscale 账号。用 [iPhone Safari](docs/macos.md#iphone-safari) 打开书库网址，或在安卓手机上扫码安装应用。进度、批注和对话与电脑同步。安卓应用还支持音量键翻页和离线存书。

### 漫画

- **导入**：CBZ、CBR 可直接添加，普通 RAR 在「加书 → 导入漫画」中确认后导入。CBR / RAR 需要本机可用的 `7z` 命令。保留原文件，以阅读副本打开。
- 点电脑顶栏的书本图标或手机的「显示」选择单页、连续滚动和翻页方向。桌面双页可让封面独占一页，横向跨页图自动单独显示。目录里点页码可跳转，小圆点表示有批注，角标表示书签。
- 读长图可选「适合宽度」。按空格往下一屏，按住 Shift 再按空格往回看。手机点两侧按屏移动，横滑整页翻。长图读到一半，重新打开会回到页内位置。
- 电脑双击画面放大或还原，Ctrl 加滚轮可对准细节缩放，放大后拖动画面。点顶栏百分比恢复缩放，按 F 切换专注模式，按 ? 查看快捷键。
- 漫画默认沿用小说的人物、伏笔和防剧透设置，保留专门的看图批注。漫画教材可在书库「⋯ → 类型」切到学习类。之前手动选过的类型会保留。
- 电脑按 `N` 或点顶栏「写批注」（窄窗口显示铅笔），手机轻点画面中央再选「写批注」。点中细节后，对着圈出位置的局部图保存想法，或直接问伴读。点编号可预览，再点气泡进入讨论。「本页」列表里的编号和图上一致，双页时包含左右两页。按 `H` 可临时隐藏或恢复标记。
- 局部预览只在本机生成。提问会带上页码和落点，支持看图和工具的伴读能用 `locate_comic` 放大核对。想附上指定分镜，在电脑点「问这一页」框选，确认附图后再发送。点聊天中的页码可返回原图。
- **本机文字识别**：每本漫画的显示菜单可设 OCR 关闭（默认）、按需或全书，使用 RapidOCR。启用本地 MDX 词典后可查词。开启伴读时，模型可能收到图片和识别文本，耗用对应服务的额度。
- **字体与布局**：书库及阅读页可按电脑、手机分别保存字体、字号、布局；手机可以调整翻页热区。

### 小说

每本书可以设为「学习类」或「小说」（书库「⋯」或阅读器「Aa」；像小说的书会问你一句）。小说里 Claude 像一起追书的朋友：聊人物、伏笔、文笔，不出题、不整理术语；读完一章时整理**人物档案、伏笔、滚动剧情摘要**，显示在阅读器「人物」页。每条信息都记了出处，身份揭晓、两人原来是同一个人、伏笔回收，都要你读到那里才显示。防剧透更严：Claude 要读你没读到的部分必须先问你；每本书可以单独打开「我不怕剧透」。人物可以导出成 SillyTavern 角色卡，或直接设为伴读角色。

### 读外文书

- **查词**：双击或选中单词弹出词典卡片，优先查你自己的 MDX 词典（放进 `词典/` 文件夹，设置页可排序、启用），自动还原词形；查不到请 Claude 写一条，存下来下次直接用
- **词下注释**：Claude 挑出这一节偏难的词，EPUB 里在词下方标小字释义，PDF 在侧栏列出
- **段落翻译**、**生词本**（按语言分开，记出处原句，可跳回原文、标记掌握，Claude 能陪你复习）
- 每本书一个学习语言（自动检测），全局一个译文语言（默认简体中文）。读母语书时这些都不出现

### 伴读风格、角色卡与世界书

- **阅读风格**：朋友 / 苏格拉底式追问 / 简洁 / 书友 / 外语老师，也可以在「管理语气」里自己写。用 Claude Code 的 output style 实现，只在「和Claude一起读」启动伴读时生效，不影响开发会话；默认「不使用」
- **伴读角色**：导入 SillyTavern 角色卡（PNG / JSON，V1~V3），Claude 用这个角色的口吻陪读，侧栏显示头像；陪读规则和防剧透照旧
- **世界书**：角色卡自带的和单独导入的世界书，按关键词把设定附在消息后面，有字数上限

### 扫描版 PDF：本机文字识别

用 [RapidOCR](https://github.com/RapidAI/RapidOCR) 在本机识别，**不联网、不上传**。从你读到的那页往后先识别，识别完的页马上能选中、划线、检索；在后台低优先级运行，可以暂停，下次接着识别。结果单独存放，不改原 PDF。多栏、图文混排的页面会按阅读顺序排；排错了可以在「本页文字顺序」里自己点一遍，或请 Claude 看图整理。识别组件没装时，打开扫描书顶栏会出现「安装文字识别组件」，点一下就装好（没有 Python 会先装 Python）。

### 书库与其他页面

- **书库**：按阅读状态（在读 / 未读 / 读完 / 搁置）、分类、标签、书单筛选，多种排序；选中书单时按书单顺序排，最上面是「下一本」
- **导入网页**：粘贴网址（一次可以好几个），或打开浏览器导出的收藏夹文件挑选；每个网页存成书库里的一本书
- **书单**：有顺序的读书计划，可以列还没下载的书；可以请 Claude 推荐、排序。每本可以设为主读 / 可选 / 只查阅（后两种不计进度），挂上「读着不合适就换」的备选书，一键改用、随时换回
- **回顾**：跨书浏览所有划线和笔记，勾选几条发给 Claude 串讲或出题
- **纪念页**：每本书一页：从哪天读到哪天、一共读了多久、常在什么时段读、每一段阅读、收藏的句子
- **足迹**：认识 Claude 第几天、交流轮数、一起读的书、常聊时段，以及时长、连续天数、热力图等阅读统计；有没派出去的段评或程序报错时，顶部会列出来，可以补发、复制报错信息去提 issue
- **设置**：界面语言、主动陪读的开关与额度、伴读的对话长度与换书时的处理、防剧透、主题、查看和删除 Claude 的长期记忆、快捷方式、版本与更新

### 主动陪读

只在伴读模式下生效。默认设置：

| 行为 | 默认 | 说明 |
| --- | --- | --- |
| 随读段评 | 开，读完一章后 | Claude 读这一章、在书页上留批注。可按章节或按页数分段，每天有上限；也可改成进入章节时 |
| 整理术语 | 开 | 读完一章时把新概念记进术语表 |
| 章节大纲 | 关 | 读完一章时写要点大纲，每个要点附原文依据 |
| 卡住时问一句 | 开，8 分钟 | 同一页停留太久 |
| 回来时打招呼 | 开，隔 6 小时 | 简短回顾上次读到哪 |
| 记录学习进度 | 开，读满 15 分钟 | 一段阅读结束后静默更新学习摘要与长期记忆 |
| 休息提醒 | 关 | |

**伴读不会越聊越长**：对话超过设定长度（默认 20 万 token）自动压缩；换到另一本书时还可以选择压缩之前的对话或开一个新会话（默认不处理）。阅读器顶栏显示伴读用的模型和 Claude 是否正忙。

「读完一章」= 翻到下一章，且这一章认真读的时间够了（默认每 10 页 1 分钟）。没派出去的段评会在目录里标出来，可以补发。默认每日最多 300 条主动批注、200 次主动事件，所有书共用两项额度。漫画每读完 5 页为一组，设 0 可关闭漫画随读触发。已保存的设置不被覆盖。上限不是目标，这些都会占用所选伴读服务的用量；觉得打扰或用量紧张，可以在「设置 → 主动陪读」调低额度或关闭。

### Claude 的工具（`moread` MCP）

| 工具 | 作用 |
| --- | --- |
| `get_reading_progress` | 当前书、页码、章节、选中文字、今日阅读时长、所在书单 |
| `get_recent_context` | 一次拿到这本书的学习摘要、最近的批注和伴读对话（新会话接上前情） |
| `list_books` / `set_book_tags` | 书库（按状态、标签筛选）/ 打标签 |
| `list_reading_lists` / `save_reading_list` | 书单 |
| `list_chapters` / `read_book_section` | 目录（标已读）、读原文 |
| `search_book` | 语义向量 + BM25 混合检索（RRF 融合） |
| `grep_book` | 字面 / 正则精确查找 |
| `view_page` | 把 PDF 某页渲染成图片给 Claude 看，可只看一块（放大小图、公式） |
| `get_image` / `get_attachment` | 看 EPUB / 漫画里的图 / 看你在阅读器里贴的图 |
| `locate_comic` | 看漫画整页、用格号或相对坐标放大核对批注位置 |
| `list_annotations` / `add_annotation` / `reply_annotation` | 批注与讨论 |
| `list_notes` / `write_note` | 读书笔记 |
| `say` / `get_questions` | 在阅读器侧栏说话 / 取阅读器发来的消息 |
| `save_chapter_outline` / `list_outlines` | 章节大纲 |
| `save_term` / `list_terms` | 术语表 |
| `save_book_summary` | 每本书的学习进度摘要 |
| `save_toc` | 根据书里印的目录页重建目录 |
| `save_memory` / `recall_memory` / `update_memory` / `forget_memory` | 跨书的长期记忆（核心记忆、触发词、版本可回退） |
| `search_notes` | 按意思搜所有书里的批注、讨论、笔记、摘要、术语和记忆 |
| `set_book_type` | 设为学习类 / 小说 |
| `list_characters` / `save_character` / `merge_characters` | 小说人物档案（每条记出处） |
| `list_foreshadows` / `save_foreshadow` / `save_plot_summary` | 伏笔与滚动剧情摘要 |
| `lookup_word` / `save_dict_entry` / `save_glosses` / `save_translation` | 查本地词典、写词条 / 词下注释 / 翻译 |
| `list_vocabulary` / `save_vocabulary` | 生词本 |

Claude 怎么用这些工具（什么时候看图、批注写什么、语气），写在 [`CLAUDE.md`](CLAUDE.md) 和 [`.claude/skills/companion`](.claude/skills/companion) 里。想加自己的要求又不想改动仓库文件，可以新建 `CLAUDE.local.md`（不会被提交），Claude Code 会和 CLAUDE.md 一起读。

## 更新

用 `git clone` 装的，可以一键更新：

- **设置页最下面「版本与更新」**：点「检查更新」看 GitHub 上有没有新版本、新版本改了什么，再点「更新」。大约一分钟，阅读器会短暂断开，好了页面自动刷新。默认每天在后台检查一次，有新版本时顶栏「设置」旁出现一个小圆点（只提示，不会自己更新；设置里可以关掉）。
- **阅读器打不开时**，Windows 可双击 `更新.bat`，Mac 可在程序目录运行 `node scripts/update.mjs`。

更新只做快进（相当于 `git pull --ff-only`），依赖有变化时才运行 `npm install`。出了问题（取代码失败、装依赖失败、新版本启动不了）会自动退回更新前的版本。书、批注、设置在 `data/`、`书库/` 和 `config.local.json` 里，不入库，更新不会动它们。你改过仓库里的文件、或在本地提交过时不会自动更新，会告诉你原因。伴读开着的话，更新后关掉伴读窗口、重新双击「和Claude一起读」，Claude 才会用上新版本。

不是用 git 装的（下载的压缩包），到 GitHub 下载新版本解压覆盖即可。

## 配置

`config.json` 是默认配置。想改哪项，就在同一目录新建 `config.local.json`，只写要改的那几项，它不会被提交，`git pull` 更新时也不会冲突。例如把书库放到别处：

```json
{ "libraryDir": "D:/我的书" }
```

| 项 | 默认 | 说明 |
| --- | --- | --- |
| `port` | 8848 | 改了要同步改 `.mcp.json` |
| `libraryDir` | `./书库` | 书库目录，相对路径以仓库根目录为准 |
| `spoilerGuard` | true | 防剧透的初始值（之后以设置页为准） |
| `terminal` | `auto` | 伴读在哪个窗口打开：`auto` 装了 Windows Terminal 就用它，`console` 总在原来的黑窗口 |
| `embedding.enabled` | true | 关掉则只用词法检索，不下载模型 |
| `embedding.modelDir` | 用户目录 `.cache` | **必须是纯英文路径**（onnxruntime 在 Windows 上读不了中文路径） |
| `ocr.python` | 自动 | 找不到 Python 时填完整路径（一键安装的会自动记住） |

## 数据与隐私

- 所有数据在 `data/`（已被 `.gitignore` 忽略）：每本书一个文件夹（进度、批注、笔记、对话、大纲、术语、书签），以及全局的足迹、长期记忆和设置。**备份就复制这个文件夹。**
- 本地服务只监听 `127.0.0.1`。打开「手机阅读」后（默认关），会另外通过 Tailscale 连接你自己账号下的设备，这个入口只能读书、写批注、聊天，以及开关电脑上的阅读器和伴读。阅读器自己联网的只有：第一次下载检索模型；每天一次检查 GitHub 上有没有新版本（`git fetch`，设置里可以关）；你点了才会做的安装文字识别组件、下载手机阅读的连接程序、导入网页、更新。和 Claude 的对话走你自己的 Claude Code。
- 封面、识别结果等缓存也在 `data/` 里，删掉会自动重新生成。
- 防剧透默认开启：工具只返回你读过的范围，除非你同意。

## 已知限制

- **Mac 本地试用**。Mac 暂不能连接手机。系统提醒、开机启动、快捷方式和从书库移到废纸篓暂不支持，详见 [平台说明](docs/macos.md)。
- 伴读模式下 Claude 每 30 分钟重启一次监听（Monitor 的时长上限），会占用极少量用量。
- 扫描版 PDF 识别之前不能检索、划线，但 Claude 仍可以用 `view_page` 看页面图片。
- 只支持无 DRM 的书。
- 网页导入不执行网页里的脚本，要登录或靠脚本加载正文的网页抓不到；不导入本机和局域网地址。
- `server/channel.js` 是基于 Claude Code channels（研究预览）的旧方案，目前不使用。

## 致谢与参考

### 设计参考

- **[MoRead · 墨知](https://github.com/ovo066/MoRead)**（Android，GPL-3.0）：本项目的前身与灵感来源，仓库名 `moread-claude-reader` 也来自它（已征得原作者同意）。陪伴类功能的设计都参考了它，包括主动陪读（随读段评、卡住时问一句、回来时打招呼）、三种批注样式、陪伴足迹与"有效交流轮数"的统计口径、长期记忆、章节大纲与术语、回顾页、阅读状态（`BookReadState`：读完由进度推出、可手动覆盖）、标签与分组（`ShelfEntities`，这里简化为文件夹分类 + 字符串标签）。本项目没有复制 MoRead 的代码，是参考设计后用 JavaScript 重新实现，并针对 PDF 和 Claude Code 做了调整。

- **MoRead 的外语学习部分**（`core/dictionary`：本地 MDX 词典、AI 词条 `AiDictionaryEntry`、词下注释 `WordGlossExtraction`、段落翻译、`LearningLanguage`）：读外文书的设计参照它。MDX 解析没有用 npm 上的 js-mdict（AGPL-3.0，与本项目的 MIT 不兼容），按 writemdict 公开的文件格式说明（MIT）自己实现，没有参考其它实现的代码（`server/mdict.js`，含 RIPEMD-128）；词下注释改用 foliate 叠加层画在词的下方，不改书的 DOM。

- **[SillyTavern](https://github.com/SillyTavern/SillyTavern) / [TauriTavern](https://github.com/Darkatse/TauriTavern)**（AGPL-3.0）：角色卡字段语义、世界书的关键词匹配规则（主次关键词逻辑、常驻、整词、扫描深度、order 与预算）参照它们，代码自己写，没有拷贝。角色卡解析的做法参考 MoRead 的 `SillyTavernCardParser`，补上了 iTXt / zTXt 块和 V3 的 nickname。

### 使用的开源代码与模型

| 项目 | 用途 | 许可 |
| --- | --- | --- |
| [Tailscale](https://github.com/tailscale/tailscale)（tsnet） | 手机阅读的连接程序（打开开关时才下载，许可证全文随 Release 附上） | BSD-3-Clause |
| [uqr](https://github.com/unjs/uqr) | 设置页的二维码（随附在 `vendor/`） | MIT |
| [foliate-js](https://github.com/johnfactotum/foliate-js) | EPUB 渲染（以源码形式随附在 `vendor/`） | MIT |
| [PDF.js](https://github.com/mozilla/pdf.js) | PDF 渲染、文字提取、页面截图 | Apache-2.0 |
| [Transformers.js](https://github.com/huggingface/transformers.js) | 本机运行向量模型 | Apache-2.0 |
| [multilingual-e5-small](https://huggingface.co/intfloat/multilingual-e5-small)（[Xenova 转换版](https://huggingface.co/Xenova/multilingual-e5-small)） | 语义检索 | MIT |
| [RapidOCR](https://github.com/RapidAI/RapidOCR) · [ONNX Runtime](https://github.com/microsoft/onnxruntime) · [pypdfium2](https://github.com/pypdfium2-team/pypdfium2) | 扫描版 PDF 本机文字识别（可选） | Apache-2.0 / MIT / Apache-2.0 或 BSD-3 |
| [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) | `moread` MCP 服务器 | MIT |
| [Readability](https://github.com/mozilla/readability) · [linkedom](https://github.com/WebReflection/linkedom) · [iconv-lite](https://github.com/ashtuchkin/iconv-lite) | 网页导入：提取网页正文、解析 HTML、解码 GBK 等编码 | Apache-2.0 / ISC / MIT |
| [Lucide](https://lucide.dev) | 界面图标（精选的几十个，内联在 `web/icons.js`） | ISC |
| [Express](https://expressjs.com/) · [marked](https://github.com/markedjs/marked) · [fflate](https://github.com/101arrowz/fflate) · [node-html-parser](https://github.com/taoqf/node-html-parser) · [Zod](https://github.com/colinhacks/zod) | 本地服务、Markdown、解压、HTML 解析、参数校验 | MIT |

各 npm 依赖的完整许可见 `node_modules/<包名>/LICENSE`。

### 同类项目

如果这个项目不合你的需要，下面这些也许合适：

- [Albert-ycc/reading-companion](https://github.com/Albert-ycc/reading-companion)：macOS 上边读 PDF 边问 Claude Code 的桌面应用
- [JasonBates/claude-reader](https://github.com/JasonBates/claude-reader)：EPUB / PDF 阅读器 + MCP，Claude 可以在书页上实时高亮（Claude Desktop）
- [idleprocesscc/co-reading-mcp](https://github.com/idleprocesscc/co-reading-mcp)：共读 MCP，带阅读进度和页边批注
- [cynicalight/NeoRead](https://github.com/cynicalight/NeoRead)：本地 EPUB / PDF 阅读器，支持 Claude Code / Codex / Kimi CLI 助读

## 友情链接

- [LINUX DO](https://linux.do)：真诚、友善、团结、专业的中文技术社区

## 许可证

[MIT](LICENSE) © 2026 mangosagocreamwithpomelo

随附的第三方代码和依赖保留各自的许可，见上方[致谢](#致谢与参考)。
