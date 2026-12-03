# CC伴读 一键安装（Windows PowerShell 5.1 / PowerShell 7）
# 用法：在 PowerShell 里粘贴
#   irm https://raw.githubusercontent.com/liangsheng-sys/moread-claude-reader/main/scripts/install.ps1 | iex
# 测试用环境变量：MOREAD_INSTALL_REPO / MOREAD_INSTALL_DIR / MOREAD_INSTALL_YES=1 / MOREAD_INSTALL_NOLAUNCH=1 / MOREAD_INSTALL_DRYWINGET=1 / MOREAD_INSTALL_NOSHORTCUTS=1 / MOREAD_INSTALL_LIBDIR（测试：自动模式下的书库路径）
# 整个脚本包在函数里：出错用 return 收尾，不会把用户的 PowerShell 窗口关掉。

function Install-MoReadClaudeReader {
    try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
    try { $OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
    $ErrorActionPreference = 'Continue'

    $repo     = if ($env:MOREAD_INSTALL_REPO) { $env:MOREAD_INSTALL_REPO } else { 'https://github.com/liangsheng-sys/moread-claude-reader.git' }
    $yes      = ($env:MOREAD_INSTALL_YES -eq '1')
    $noLaunch = ($env:MOREAD_INSTALL_NOLAUNCH -eq '1')
    $dryWinget = ($env:MOREAD_INSTALL_DRYWINGET -eq '1')

    # 提示语言：系统界面是中文就说中文，否则英文
    $zhUI = if ($env:MOREAD_INSTALL_LANG) { $env:MOREAD_INSTALL_LANG -like 'zh*' } else { try { (Get-UICulture).Name -like 'zh*' } catch { $true } }   # MOREAD_INSTALL_LANG：测试用
    function L($zh, $en) { if ($zhUI) { $zh } else { $en } }
    function Say($m, $c = 'Gray') { Write-Host $m -ForegroundColor $c }
    function Fail($m, $next) {
        Write-Host ''
        Write-Host ((L "出错了：" "Error: ") + $m) -ForegroundColor Red
        if ($next) { Write-Host $next -ForegroundColor Yellow }
    }
    function Ask($q, $default) {
        if ($yes) { return $default }
        $a = Read-Host $q
        if ($null -eq $a) { return $default }
        $a = $a.Trim().Trim('"').Trim()
        if ($a -eq '') { return $default }
        return $a
    }
    function AskYes($q) {   # 回车 = 是
        if ($yes) { return $true }
        $a = Read-Host "$q [Y/n]"
        if ($null -eq $a) { return $true }
        return ($a.Trim() -notmatch '^(n|no|否|不)')
    }
    function Refresh-Path {
        $m = [Environment]::GetEnvironmentVariable('Path', 'Machine')
        $u = [Environment]::GetEnvironmentVariable('Path', 'User')
        $env:Path = (@($m, $u) | Where-Object { $_ }) -join ';'
    }
    function Has($name) { return [bool](Get-Command $name -ErrorAction SilentlyContinue) }
    function Node-Ok {
        if (-not (Has 'node')) { return $false }
        $v = (& node -v) 2>$null
        if ($v -match '^v(\d+)') { return ([int]$Matches[1] -ge 18) }
        return $false
    }
    function Winget-Install($id, $label, $url) {
        if (-not (Has 'winget')) {
            Fail (L "没有找到 winget，没法自动安装 $label。" "winget not found, so $label can't be installed automatically.") (L "请手动下载安装：$url`n装好后重新粘贴那一行安装命令即可。" "Please download and install it: $url`nThen paste the install command again.")
            return $false
        }
        Say "$(L '即将运行：' 'Running: ')winget install --id $id -e --accept-source-agreements --accept-package-agreements"
        if ($dryWinget) { Say '(DRYWINGET test mode, not running it)' 'DarkGray'; return $false }
        & winget install --id $id -e --accept-source-agreements --accept-package-agreements
        Refresh-Path
        return $true
    }

    # 装依赖：0.18 起用 scripts\ensure-deps.mjs（缺什么补什么，记下依赖指纹），老版本直接 npm install。在安装目录里调用
    function Install-Deps {
        Say (L '正在安装依赖（npm install，要下载一些文件，可能要一两分钟）...' 'Installing dependencies (npm install; downloads some files, a minute or two)...')
        if (Test-Path -LiteralPath 'scripts\ensure-deps.mjs') { & node scripts\ensure-deps.mjs | Out-Host } else { & npm install --no-audit --no-fund | Out-Host }
        if ($LASTEXITCODE -ne 0) {
            Fail (L '安装依赖（npm install）失败，多半是网络问题。' 'Installing dependencies (npm install) failed, most likely a network problem.') (L '重新粘贴那一行安装命令即可，会接着装（已下载的部分不会重来）。' 'Paste the install command again to continue (finished downloads are kept).')
            return $false
        }
        return $true
    }

    Write-Host ''
    Say (L '== CC伴读 一键安装 ==' '== CC Reader installer ==') 'Cyan'
    Say (L '接下来会：检查 git / Node.js -> 下载 CC伴读 -> 安装依赖 -> 建快捷方式 -> 打开阅读器。' 'Steps: check git / Node.js -> download CC Reader -> install dependencies -> create shortcuts -> open the reader.')
    Say (L '不会改你的 Claude Code 设置。全程大约几分钟，主要在等下载。' 'Your Claude Code settings are not changed. Takes a few minutes, mostly downloading.')
    Write-Host ''

    # --- 2. git / Node ---
    if (-not (Has 'git')) {
        Say (L '没有找到 git（用来下载和更新 CC伴读）。' 'git not found (needed to download and update CC Reader).') 'Yellow'
        if (-not (AskYes (L '现在用 winget 自动安装 git？' 'Install git with winget now?'))) { Fail (L '没有 git 没法继续。' 'Can''t continue without git.') (L '装好 git（https://git-scm.com/download/win）后重新粘贴那一行安装命令。' 'Install git (https://git-scm.com/download/win), then paste the install command again.'); return }
        if (-not (Winget-Install 'Git.Git' 'git' 'https://git-scm.com/download/win')) { return }
        if (-not (Has 'git')) { Fail (L 'git 装完了但当前窗口还找不到它。' 'git is installed, but this window can''t see it yet.') (L '关掉这个窗口，重新打开 PowerShell，再粘贴一次安装命令。' 'Close this window, open PowerShell again and paste the install command once more.'); return }
    }
    if (-not (Node-Ok)) {
        if (Has 'node') { Say (L "你的 Node.js 版本太旧（需要 18 或更高）：$(& node -v)" "Your Node.js is too old (18 or newer needed): $(& node -v)") 'Yellow' }
        else { Say (L '没有找到 Node.js（阅读器的运行环境）。' 'Node.js not found (the reader runs on it).') 'Yellow' }
        if (-not (AskYes (L '现在用 winget 自动安装 Node.js LTS？' 'Install Node.js LTS with winget now?'))) { Fail (L '没有 Node.js 没法继续。' 'Can''t continue without Node.js.') (L '装好 Node.js（https://nodejs.org/）后重新粘贴那一行安装命令。' 'Install Node.js (https://nodejs.org/), then paste the install command again.'); return }
        if (-not (Winget-Install 'OpenJS.NodeJS.LTS' 'Node.js' 'https://nodejs.org/')) { return }
        if (-not (Node-Ok)) { Fail (L 'Node.js 装完了但当前窗口还找不到它。' 'Node.js is installed, but this window can''t see it yet.') (L '关掉这个窗口，重新打开 PowerShell，再粘贴一次安装命令。' 'Close this window, open PowerShell again and paste the install command once more.'); return }
    }
    Say (L "git、Node.js 都有了（Node $(& node -v)）。" "git and Node.js are ready (Node $(& node -v)).") 'Green'

    # --- 3. Claude Code ---
    if (-not (Has 'claude')) {
        Say (L '没有找到 claude 命令。「和Claude一起读」伴读需要 Claude Code（只看书、自己用阅读器不需要）。' 'The claude command was not found. Reading with Claude needs Claude Code (the reader alone works without it).') 'Yellow'
        if (AskYes (L '现在用官方命令安装 Claude Code？' 'Install Claude Code now with the official installer?')) {
            try {
                Invoke-RestMethod https://claude.ai/install.ps1 | Invoke-Expression
                Refresh-Path
            } catch {
                Say (L "Claude Code 没装成功：$($_.Exception.Message)。先继续，之后可以到 https://claude.com/claude-code 自己装。" "Claude Code was not installed: $($_.Exception.Message). Continuing; you can install it later from https://claude.com/claude-code.") 'Yellow'
            }
        } else {
            Say (L '好的，先不装。之后想伴读时再装 Claude Code 就行。' 'OK, skipping it. Install Claude Code later when you want to read with Claude.') 'DarkGray'
        }
    }

    # --- 4. 安装目录 ---
    $defaultDir = Join-Path $env:USERPROFILE 'moread-claude-reader'
    $dir = if ($env:MOREAD_INSTALL_DIR) { $env:MOREAD_INSTALL_DIR } else { Ask (L "装到哪个文件夹？直接回车用 $defaultDir（建议用纯英文路径）" "Install to which folder? Press Enter for $defaultDir") $defaultDir }
    try { $dir = [IO.Path]::GetFullPath($dir) } catch { Fail (L "这个路径不对：$dir" "Invalid path: $dir") (L '重新粘贴安装命令，换一个文件夹。' 'Paste the install command again and choose another folder.'); return }

    $already = $false
    if (Test-Path -LiteralPath $dir) {
        $isRepo = Test-Path -LiteralPath (Join-Path $dir '.git')
        $origin = ''
        if ($isRepo) { $origin = ((& git -C $dir remote get-url origin) 2>$null | Out-String).Trim() }
        $norm = { param($s) ($s -replace '\.git$', '').TrimEnd('/', '\').ToLowerInvariant() }
        if ($origin -and (($origin -match 'moread-claude-reader') -or ((& $norm $origin) -eq (& $norm $repo)))) {
            $already = $true
        } elseif (@(Get-ChildItem -LiteralPath $dir -Force -ErrorAction SilentlyContinue).Count -gt 0) {
            Fail (L "文件夹 $dir 已经存在，里面有别的东西，不是 CC伴读。" "The folder $dir already exists and contains something other than CC Reader.") (L '换一个空文件夹（重新粘贴安装命令时输入新路径），或者先把它清空。' 'Choose an empty folder (enter a new path when you paste the install command again), or empty it first.')
            return
        }
    }

    if ($already) {
        Say (L "$dir 已经装过 CC伴读了，改为检查更新。" "CC Reader is already installed in $dir; checking for updates instead.") 'Green'
        Push-Location -LiteralPath $dir
        try {
            if (Test-Path -LiteralPath 'scripts\update.mjs') {
                # 自动模式用 --apply（不问回车；已是最新时它会静默地以非 0 退出，所以自动模式不看退出码）
                if ($yes) { & node scripts\update.mjs --apply; $global:LASTEXITCODE = 0 } else { & node scripts\update.mjs }
            } else {
                & git pull --ff-only
            }
            if ($LASTEXITCODE -ne 0) { Fail (L '更新没成功。' 'The update did not succeed.') (L "可以稍后双击 $dir 里的「更新.bat」再试，或把上面的提示发给 Claude 看看。" "Try again later with 更新.bat (update) in $dir, or show the messages above to Claude."); return }
            # 上次 npm install 半路断了的话，这里补装（依赖齐全就什么也不做）
            if (-not (Install-Deps)) { return }
        } finally { Pop-Location }
    } else {
        # --- 5. clone + npm install ---
        Say (L "正在下载 CC伴读 到 $dir ..." "Downloading CC Reader to $dir ...")
        & git clone $repo $dir
        if ($LASTEXITCODE -ne 0) {
            Fail (L '下载（git clone）失败，多半是网络连不上 GitHub。' 'Download (git clone) failed, most likely GitHub is unreachable.') (L '检查网络（或开/关代理）后，重新粘贴那一行安装命令即可。' 'Check your network (or proxy), then paste the install command again.')
            return
        }
        Push-Location -LiteralPath $dir
        try {
            if (-not (Install-Deps)) { return }
        } finally { Pop-Location }
    }

    # --- 6. 书放哪 ---
    if (-not $already) {
        $lib = Ask (L '你的书放在哪个文件夹？直接回车就用程序里的「书库」文件夹' 'Which folder are your books in? Press Enter to use the program''s own library folder (书库)') $env:MOREAD_INSTALL_LIBDIR
        if ($lib) {
            try {
                $lib = [IO.Path]::GetFullPath($lib)
                if (-not (Test-Path -LiteralPath $lib)) { New-Item -ItemType Directory -Path $lib -Force | Out-Null }
                $cfgPath = Join-Path $dir 'config.local.json'
                $obj = $null
                if (Test-Path -LiteralPath $cfgPath) {
                    try { $obj = [IO.File]::ReadAllText($cfgPath, [Text.Encoding]::UTF8).TrimStart([char]0xFEFF) | ConvertFrom-Json } catch { $obj = $null }
                }
                if ($null -eq $obj) { $obj = New-Object PSObject }
                $obj | Add-Member -NotePropertyName 'libraryDir' -NotePropertyValue $lib -Force
                $json = $obj | ConvertTo-Json -Depth 10
                [IO.File]::WriteAllText($cfgPath, $json, (New-Object System.Text.UTF8Encoding($false)))
                Say (L "书库文件夹设为：$lib" "Library folder set to: $lib") 'Green'
            } catch {
                Say (L "没能设置书库文件夹（$($_.Exception.Message)）。先用默认的「书库」文件夹，之后可在阅读器设置里改。" "Could not set the library folder ($($_.Exception.Message)). Using the default 书库 folder; you can set libraryDir in config.local.json later.") 'Yellow'
            }
        }
    }

    # --- 7. 快捷方式 ---
    Push-Location -LiteralPath $dir
    try {
        if ($env:MOREAD_INSTALL_NOSHORTCUTS -eq '1') {
            Say '(NOSHORTCUTS test mode, no shortcuts)' 'DarkGray'
        } elseif (Test-Path -LiteralPath 'scripts\shortcuts.mjs') {
            # 快捷方式名按系统界面语言（中文系统叫「和Claude一起读」，英文系统叫「Read with Claude」……）
            $uiCulture = try { (Get-UICulture).Name } catch { 'zh-CN' }
            & node scripts\shortcuts.mjs --desktop --startmenu --lang $uiCulture
            if ($LASTEXITCODE -ne 0) { Say (L '快捷方式没建成功，不影响使用，可以直接双击安装文件夹里的 .bat。' 'Shortcuts could not be created. Everything still works: double-click the .bat files in the install folder.') 'Yellow' }
        }

        # --- 8. 启动 ---
        if ($noLaunch) {
            Say '(NOLAUNCH test mode, not starting the reader)' 'DarkGray'
        } else {
            Say (L '正在启动阅读器，稍后会自动打开浏览器 ...' 'Starting the reader; your browser will open shortly ...')
            & node scripts\launch.mjs
            if ($LASTEXITCODE -ne 0) { Fail (L '阅读器没能启动。' 'The reader did not start.') (L "可以双击 $dir 里的「启动阅读器.bat」再试。" "Try 启动阅读器.bat (start reader) in $dir.") }
        }
    } finally { Pop-Location }

    # --- 9. 下一步 ---
    Write-Host ''
    Say (L '== 装好了 ==' '== Done ==') 'Green'
    Say (L '下一步：' 'Next:')
    Say (L '  1. 双击桌面上的「和Claude一起读」，开始伴读。' '  1. Double-click "Read with Claude" on the desktop to start reading with Claude.')
    Say (L '  2. 第一次 Claude Code 会问是否信任这个文件夹，选「信任」。' '  2. The first time, Claude Code asks whether you trust this folder: choose trust.')
    Say (L "  3. 以后要更新：双击 $dir 里的「更新.bat」，或在阅读器设置页最下面点更新。" "  3. To update later: bottom of the Settings page in the reader, or 更新.bat in $dir.")
    Write-Host ''
}

Install-MoReadClaudeReader
