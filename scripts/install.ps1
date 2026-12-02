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

    function Say($m, $c = 'Gray') { Write-Host $m -ForegroundColor $c }
    function Fail($m, $next) {
        Write-Host ''
        Write-Host "出错了：$m" -ForegroundColor Red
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
            Fail "没有找到 winget，没法自动安装 $label。" "请手动下载安装：$url`n装好后重新粘贴那一行安装命令即可。"
            return $false
        }
        Say "即将运行：winget install --id $id -e --accept-source-agreements --accept-package-agreements"
        if ($dryWinget) { Say '（DRYWINGET 测试模式，不真的运行）' 'DarkGray'; return $false }
        & winget install --id $id -e --accept-source-agreements --accept-package-agreements
        Refresh-Path
        return $true
    }

    # 装依赖：0.18 起用 scripts\ensure-deps.mjs（缺什么补什么，记下依赖指纹），老版本直接 npm install。在安装目录里调用
    function Install-Deps {
        Say '正在安装依赖（npm install，要下载一些文件，可能要一两分钟）...'
        if (Test-Path -LiteralPath 'scripts\ensure-deps.mjs') { & node scripts\ensure-deps.mjs | Out-Host } else { & npm install --no-audit --no-fund | Out-Host }
        if ($LASTEXITCODE -ne 0) {
            Fail '安装依赖（npm install）失败，多半是网络问题。' '重新粘贴那一行安装命令即可，会接着装（已下载的部分不会重来）。'
            return $false
        }
        return $true
    }

    Write-Host ''
    Say '== CC伴读 一键安装 ==' 'Cyan'
    Say '接下来会：检查 git / Node.js -> 下载 CC伴读 -> 安装依赖 -> 建快捷方式 -> 打开阅读器。'
    Say '不会改你的 Claude Code 设置。全程大约几分钟，主要在等下载。'
    Write-Host ''

    # --- 2. git / Node ---
    if (-not (Has 'git')) {
        Say '没有找到 git（用来下载和更新 CC伴读）。' 'Yellow'
        if (-not (AskYes '现在用 winget 自动安装 git？')) { Fail '没有 git 没法继续。' '装好 git（https://git-scm.com/download/win）后重新粘贴那一行安装命令。'; return }
        if (-not (Winget-Install 'Git.Git' 'git' 'https://git-scm.com/download/win')) { return }
        if (-not (Has 'git')) { Fail 'git 装完了但当前窗口还找不到它。' '关掉这个窗口，重新打开 PowerShell，再粘贴一次安装命令。'; return }
    }
    if (-not (Node-Ok)) {
        if (Has 'node') { Say "你的 Node.js 版本太旧（需要 18 或更高）：$(& node -v)" 'Yellow' }
        else { Say '没有找到 Node.js（阅读器的运行环境）。' 'Yellow' }
        if (-not (AskYes '现在用 winget 自动安装 Node.js LTS？')) { Fail '没有 Node.js 没法继续。' '装好 Node.js（https://nodejs.org/）后重新粘贴那一行安装命令。'; return }
        if (-not (Winget-Install 'OpenJS.NodeJS.LTS' 'Node.js' 'https://nodejs.org/')) { return }
        if (-not (Node-Ok)) { Fail 'Node.js 装完了但当前窗口还找不到它。' '关掉这个窗口，重新打开 PowerShell，再粘贴一次安装命令。'; return }
    }
    Say "git、Node.js 都有了（Node $(& node -v)）。" 'Green'

    # --- 3. Claude Code ---
    if (-not (Has 'claude')) {
        Say '没有找到 claude 命令。「和Claude一起读」伴读需要 Claude Code（只看书、自己用阅读器不需要）。' 'Yellow'
        if (AskYes '现在用官方命令安装 Claude Code？') {
            try {
                Invoke-RestMethod https://claude.ai/install.ps1 | Invoke-Expression
                Refresh-Path
            } catch {
                Say "Claude Code 没装成功：$($_.Exception.Message)。先继续，之后可以到 https://claude.com/claude-code 自己装。" 'Yellow'
            }
        } else {
            Say '好的，先不装。之后想伴读时再装 Claude Code 就行。' 'DarkGray'
        }
    }

    # --- 4. 安装目录 ---
    $defaultDir = Join-Path $env:USERPROFILE 'moread-claude-reader'
    $dir = if ($env:MOREAD_INSTALL_DIR) { $env:MOREAD_INSTALL_DIR } else { Ask "装到哪个文件夹？直接回车用 $defaultDir（建议用纯英文路径）" $defaultDir }
    try { $dir = [IO.Path]::GetFullPath($dir) } catch { Fail "这个路径不对：$dir" '重新粘贴安装命令，换一个文件夹。'; return }

    $already = $false
    if (Test-Path -LiteralPath $dir) {
        $isRepo = Test-Path -LiteralPath (Join-Path $dir '.git')
        $origin = ''
        if ($isRepo) { $origin = ((& git -C $dir remote get-url origin) 2>$null | Out-String).Trim() }
        $norm = { param($s) ($s -replace '\.git$', '').TrimEnd('/', '\').ToLowerInvariant() }
        if ($origin -and (($origin -match 'moread-claude-reader') -or ((& $norm $origin) -eq (& $norm $repo)))) {
            $already = $true
        } elseif (@(Get-ChildItem -LiteralPath $dir -Force -ErrorAction SilentlyContinue).Count -gt 0) {
            Fail "文件夹 $dir 已经存在，里面有别的东西，不是 CC伴读。" '换一个空文件夹（重新粘贴安装命令时输入新路径），或者先把它清空。'
            return
        }
    }

    if ($already) {
        Say "$dir 已经装过 CC伴读了，改为检查更新。" 'Green'
        Push-Location -LiteralPath $dir
        try {
            if (Test-Path -LiteralPath 'scripts\update.mjs') {
                # 自动模式用 --apply（不问回车；已是最新时它会静默地以非 0 退出，所以自动模式不看退出码）
                if ($yes) { & node scripts\update.mjs --apply; $global:LASTEXITCODE = 0 } else { & node scripts\update.mjs }
            } else {
                & git pull --ff-only
            }
            if ($LASTEXITCODE -ne 0) { Fail '更新没成功。' "可以稍后双击 $dir 里的「更新.bat」再试，或把上面的提示发给 Claude 看看。"; return }
            # 上次 npm install 半路断了的话，这里补装（依赖齐全就什么也不做）
            if (-not (Install-Deps)) { return }
        } finally { Pop-Location }
    } else {
        # --- 5. clone + npm install ---
        Say "正在下载 CC伴读 到 $dir ..."
        & git clone $repo $dir
        if ($LASTEXITCODE -ne 0) {
            Fail '下载（git clone）失败，多半是网络连不上 GitHub。' '检查网络（或开/关代理）后，重新粘贴那一行安装命令即可。'
            return
        }
        Push-Location -LiteralPath $dir
        try {
            if (-not (Install-Deps)) { return }
        } finally { Pop-Location }
    }

    # --- 6. 书放哪 ---
    if (-not $already) {
        $lib = Ask '你的书放在哪个文件夹？直接回车就用程序里的「书库」文件夹' $env:MOREAD_INSTALL_LIBDIR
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
                Say "书库文件夹设为：$lib" 'Green'
            } catch {
                Say "没能设置书库文件夹（$($_.Exception.Message)）。先用默认的「书库」文件夹，之后可在阅读器设置里改。" 'Yellow'
            }
        }
    }

    # --- 7. 快捷方式 ---
    Push-Location -LiteralPath $dir
    try {
        if ($env:MOREAD_INSTALL_NOSHORTCUTS -eq '1') {
            Say '（NOSHORTCUTS 测试模式，不建快捷方式）' 'DarkGray'
        } elseif (Test-Path -LiteralPath 'scripts\shortcuts.mjs') {
            # 快捷方式名按系统界面语言（中文系统叫「和Claude一起读」，英文系统叫「Read with Claude」……）
            $uiCulture = try { (Get-UICulture).Name } catch { 'zh-CN' }
            & node scripts\shortcuts.mjs --desktop --startmenu --lang $uiCulture
            if ($LASTEXITCODE -ne 0) { Say '快捷方式没建成功，不影响使用，可以直接双击安装文件夹里的 .bat。' 'Yellow' }
        }

        # --- 8. 启动 ---
        if ($noLaunch) {
            Say '（NOLAUNCH 测试模式，不启动阅读器）' 'DarkGray'
        } else {
            Say '正在启动阅读器，稍后会自动打开浏览器 ...'
            & node scripts\launch.mjs
            if ($LASTEXITCODE -ne 0) { Fail '阅读器没能启动。' "可以双击 $dir 里的「启动阅读器.bat」再试。" }
        }
    } finally { Pop-Location }

    # --- 9. 下一步 ---
    Write-Host ''
    Say '== 装好了 ==' 'Green'
    Say '下一步：'
    Say '  1. 双击桌面上的「和Claude一起读」，开始伴读。'
    Say '  2. 第一次 Claude Code 会问是否信任这个文件夹，选「信任」。'
    Say "  3. 以后要更新：双击 $dir 里的「更新.bat」，或在阅读器设置页最下面点更新。"
    Write-Host ''
}

Install-MoReadClaudeReader
