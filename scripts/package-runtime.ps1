#requires -Version 7.0
# Build an offline Windows x64 distribution using the official Node.js runtime.
# No downloads. Run from pwsh: & .\scripts\package-runtime.ps1 -Verify
param(
    [string]$NodeExecutable,
    [string]$NodeMsi,
    [switch]$Verify
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = Split-Path -Parent $PSScriptRoot
$prefix = 'Narrative-Kernel'
$utf8 = [Text.UTF8Encoding]::new($false)

# These are the hashes of the OpenJS Foundation signed win-x64 24.15.0 files.
# The RTF is the full license shown by that installer, including third parties.
# The byte range was checked against the MSI Control.ScrollableText field.
$nodeHash = '3331E1FFE19874215472217C5E94F5A0C6D8E18C4AC7111D3937AA0AD5E9B4A5'
$msiHash = 'FEFFB8E5CB5AC47F793666636D496EF3E975BE82C84C4DA5D20E6AA8FA4EB806'
$licenseHash = 'CF9DAFFC2F47EC83C5216EF505D2942A19149B10A69DCFA0919B512EF383D362'
function Get-LabDigest([byte[]]$bytes) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { [BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-', '') } finally { $sha.Dispose() }
}
if (!$NodeExecutable) {
    $NodeExecutable = Join-Path $root '../runtime/node.exe'
    if (!(Test-Path -LiteralPath $NodeExecutable)) {
        $NodeExecutable = Join-Path $env:ProgramFiles 'nodejs/node.exe'
    }
}
$engine = [IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $NodeExecutable).Path)
if ((Get-LabDigest $engine) -ne $nodeHash) { throw 'Use the official Node.js v24.15.0 Windows x64 executable.' }
$existingLicense = Join-Path (Split-Path -Parent $NodeExecutable) 'LICENSE.rtf'
if (!$NodeMsi -and (Test-Path -LiteralPath $existingLicense)) {
    $license = [IO.File]::ReadAllBytes($existingLicense)
} else {
    if (!$NodeMsi) {
        $NodeMsi = Get-ChildItem -LiteralPath (Join-Path $env:windir 'Installer') -Filter '*.msi' -File |
            Where-Object { $_.Length -eq 32497664 -and (Get-FileHash -LiteralPath $_.FullName).Hash -eq $msiHash } |
            Select-Object -First 1 -ExpandProperty FullName
    }
    if (!$NodeMsi) { throw 'Provide -NodeMsi with the official Node.js v24.15.0 Windows x64 MSI.' }
    $installer = [IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $NodeMsi).Path)
    if ((Get-LabDigest $installer) -ne $msiHash) { throw 'Unexpected Node.js installer. Check the version and architecture.' }
    $license = [byte[]]::new(170287)
    [Array]::Copy($installer, 32261340, $license, 0, $license.Length)
    $installer = $null
}
if ((Get-LabDigest $license) -ne $licenseHash) { throw 'The Node.js license did not match the verified copy.' }

$launcher = @'
@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Narrative Kernel
pushd "%~dp0" || exit /b 1
if not exist "runtime\node.exe" goto missing
if not exist "app\scripts\launch-lab.mjs" goto missing
set "NODE_OPTIONS="
set "NODE_PATH="
set "NARRATIVE_MODEL_KEY="
set "NARRATIVE_LAB_DATA=%CD%\private\lab"
if /i "%~1"=="--no-browser" set "NARRATIVE_LAB_NO_BROWSER=1"
"runtime\node.exe" "app\scripts\launch-lab.mjs"
if errorlevel 1 goto failed
popd
exit /b 0
:missing
echo Extract the whole ZIP before starting Narrative Kernel.
:failed
echo Narrative Kernel could not start. See the message above.
popd
pause
exit /b 1
'@
$instructions = @'
Narrative Kernel  ·  AI 游戏运行时
Windows x64 便携版

1. 将整个 ZIP 解压到一个可写文件夹，双击 Start.cmd。无需安装 Node.js 或 npm。
2. 保持启动窗口打开。浏览器没有自动打开时，复制窗口中显示的本机网址到浏览器。
3. 用「本地预设」离线运行。点「分支试演」可在同一存档上比较两项提案，试演不会改变当前对局。
4. 如果要使用 AI 自由输入，请自行配置模型与密钥。调用外部模型需要联网，并会将游戏上下文发送给所选服务。
5. 结束时在启动窗口按 Ctrl+C，或关闭该窗口。下次从同一文件夹启动可继续使用本地存档。

游戏进度与本机配置保存在 private\lab 中，浏览器也可能保留草稿。分享时请发送原始压缩包。
应用源码与开发说明位于 app 目录。内置 Node.js v24.15.0 的许可及第三方声明见 runtime\LICENSE.rtf。
'@
$notice = @'
Node.js v24.15.0 for Windows x64. Copyright Node.js contributors. All rights reserved.
The complete Node.js and bundled third-party notices are in LICENSE.rtf.
Source: https://github.com/nodejs/node/blob/v24.15.0/LICENSE
'@

# Keep a narrow allowlist. No development dependencies, generated reports,
# existing local saves, credentials or data from a previously packaged demo.
$files = @(
    '.gitignore', 'package.json', 'package-lock.json', 'tsconfig.json', 'NOTICE.md',
    'README.md', 'PRODUCT.md', 'DESIGN.md', 'scripts/package-runtime.ps1',
    'docs/STUDIO.md', 'docs/demo/studio.png', 'docs/demo/studio.zh-CN.srt', 'scripts/verify-studio.mjs',
    'scripts/launch-lab.mjs', 'scripts/build-designer.mjs', 'scripts/build-guide.mjs',
    'scripts/verify-designer.mjs', 'scripts/verify-portable.mjs', 'scripts/verify-stage.mjs',
    'scripts/verify-workbench.mjs', 'scripts/verify-defense-demo.mjs', 'scripts/verify-guide.mjs',
    'src/index.ts', 'src/memory/commitment-memory.ts', 'src/kernel/recall.js',
    'apps/lab-web/build-templates.d.ts', 'apps/lab-web/build-templates.js',
    'apps/lab-web/nav.css', 'apps/lab-web/shared-nav.js', 'apps/lab-web/theme.js',
    'apps/lab-web/local-turn.js', 'apps/lab-web/lantern-actions.js'
)
foreach ($file in @('scripts/verify-runtime.mjs', 'apps/lab-web/lantern-actions.d.ts',
    'apps/lab-web/local-turn.d.ts', 'test/lantern-actions.test.ts', 'test/local-turn.test.ts',
    'docs/ARCHITECTURE.md', 'docs/REGRESSION_PLAN.md', 'docs/CANVAS_GUIDE.md')) {
    if (Test-Path -LiteralPath (Join-Path $root $file)) { $files += $file }
}
foreach ($page in 'runtime', 'check', 'designer', 'kernel-lab', 'regression', 'stage', 'world') {
    foreach ($ext in 'css', 'html', 'js') { $files += "apps/lab-web/$page.$ext" }
}
foreach ($name in 'alu', 'jin', 'ming', 'shen', 'ying') {
    $files += "apps/lab-web/assets/char-$name.png"
}
foreach ($name in 'bridge', 'dock', 'inn', 'lantern-altar', 'lantern-shop', 'merchant-house') {
    $files += "apps/lab-web/assets/scene-$name.jpg"
}
$groups = @{
    'examples' = 'diplomatic-scene kernel-live-turn kernel-red-team'
    'src/core' = 'canonical-json engine errors kernel-config modular-studio projection replay scenario-spec scene-transition self-hosted-arch simulation state storylets types'
    'src/experiments' = 'dialogue-regression dialogue-suite memory-design protocol-benchmark'
    'src/extensions' = 'extension-points extension-sandbox extension-store run-extensions'
    'src/kernel' = 'cinema compiler contrast demo-world explain floating-lantern-spec graph-runner hearing-demo intent-adapter intent-parse intent-prompt intent memory-check modular-runner open-runner play-turn recall.d red-team scenario scripted-turn turn'
    'src/lab' = 'bailian gateway regression-worker regression rehearsal server store types'
    'test' = 'actor-projection build-templates commitment-memory custom-state dialogue-regression extension-sandbox five-extension-hooks four-layer-memory graph-runner hearing-demo items kernel-config kernel-contrast kernel-demo-world kernel-demo kernel-explain kernel-intent-adapter kernel-lab-mechanism kernel-red-team kernel-scripted-turn memory-check memory-design mind-effects modular-studio protocol-benchmark rehearsal run-extensions scene-transition self-hosted-arch server-hot-sync world-engine world-orchestration'
}
foreach ($dir in $groups.Keys) {
    $suffix = if ($dir -eq 'test') { '.test.ts' } else { '.ts' }
    foreach ($name in $groups[$dir].Split(' ')) { $files += "$dir/$name$suffix" }
}

function Get-RuntimePath([string]$relative) {
    $full = $root
    foreach ($part in $relative.Split('/')) {
        $full = Join-Path $full $part
        if ([IO.File]::Exists($full) -or [IO.Directory]::Exists($full)) {
            if ([IO.File]::GetAttributes($full) -band [IO.FileAttributes]::ReparsePoint) {
                throw "Refusing to follow linked path: $relative"
            }
        }
    }
    return $full
}
function Write-PortableEntry([string]$name, [byte[]]$data) {
    $entry = $zip.CreateEntry("$prefix/$name", [IO.Compression.CompressionLevel]::Optimal)
    $entry.LastWriteTime = [DateTimeOffset]::new(2000, 1, 1, 0, 0, 0, [TimeSpan]::Zero)
    $stream = $entry.Open()
    try { $stream.Write($data, 0, $data.Length) } finally { $stream.Dispose() }
}

$target = Get-RuntimePath 'output/runtime-release/Narrative-Kernel-Windows.zip'
$buffer = [IO.MemoryStream]::new()
try {
    $zip = [IO.Compression.ZipArchive]::new($buffer, [IO.Compression.ZipArchiveMode]::Create, $true)
    try {
        Write-PortableEntry 'Start.cmd' ($utf8.GetBytes(($launcher -replace '\r?\n', "`r`n")))
        Write-PortableEntry '启动说明.txt' ($utf8.GetBytes(($instructions -replace '\r?\n', "`r`n")))
        foreach ($relative in ($files | Sort-Object)) {
            $bytes = [IO.File]::ReadAllBytes((Get-RuntimePath $relative))
            if ($relative -notmatch '\.(png|jpg)$') {
                $text = $utf8.GetString($bytes)
                if ($text -match 'sk-[\w.-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|[A-Z]:[\\/]+Users[\\/]|https?://[^/\s]+:[^/\s]+@|(?:apiKey|password)["'']?\s*[:=]\s*["''][^\s"'']{15,}') {
                    throw "Review possible private content before packaging: $relative"
                }
            }
            Write-PortableEntry "app/$relative" $bytes
        }
        Write-PortableEntry 'runtime/NOTICE.txt' ($utf8.GetBytes($notice))
        Write-PortableEntry 'runtime/LICENSE.rtf' $license
        Write-PortableEntry 'runtime/node.exe' $engine
    } finally { $zip.Dispose() }
    [void][IO.Directory]::CreateDirectory((Split-Path -Parent $target))
    [IO.File]::WriteAllBytes($target, $buffer.ToArray())
    Write-Output "Created $target ($($files.Count + 5) files, $($buffer.Length) bytes)"
} finally { $buffer.Dispose() }

if (!$Verify) { return }

# Exercise the actual ZIP with a clean user-data directory and no Node on PATH.
$temporary = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$name = 'Kernel 便携验证 ' + [guid]::NewGuid().ToString('N')
$trial = Join-Path $temporary $name
$base = Join-Path $trial $prefix
$worker = $null
if (Test-Path -LiteralPath $trial) { throw 'The test directory already exists.' }
try {
    [IO.Compression.ZipFile]::ExtractToDirectory($target, $trial)
    foreach ($path in 'private', 'node_modules', 'app/node_modules', 'app/private', 'app/output') {
        if (Test-Path -LiteralPath (Join-Path $base $path)) { throw "Unexpected folder in ZIP: $path" }
    }
    if ((Get-FileHash -LiteralPath (Join-Path $base 'runtime/node.exe')).Hash -ne $nodeHash -or
        (Get-FileHash -LiteralPath (Join-Path $base 'runtime/LICENSE.rtf')).Hash -ne $licenseHash) {
        throw 'The extracted runtime or license does not match the source.'
    }
    $processInfo = [Diagnostics.ProcessStartInfo]::new()
    $processInfo.FileName = $env:ComSpec
    $processInfo.Arguments = '/d /c Start.cmd --no-browser'
    $processInfo.WorkingDirectory = $base
    $processInfo.CreateNoWindow = $true
    $processInfo.UseShellExecute = $false
    $processInfo.RedirectStandardOutput = $true
    $processInfo.RedirectStandardError = $true
    $processInfo.Environment['PATH'] = Join-Path $env:windir 'System32'
    $processInfo.Environment['NARRATIVE_LAB_PORT'] = '0'
    $processInfo.Environment['NARRATIVE_LAB_NO_BROWSER'] = '1'
    $processInfo.Environment['NARRATIVE_MODEL_KEY'] = 'dummy'
    $worker = [Diagnostics.Process]::Start($processInfo)
    $origin = $null
    for ($i = 0; $i -lt 15; $i++) {
        $line = $worker.StandardOutput.ReadLineAsync()
        if (!$line.Wait(15000)) { throw 'Timed out waiting for Start.cmd.' }
        if ($null -eq $line.Result) { throw ('Start.cmd exited early. ' + $worker.StandardError.ReadToEnd()) }
        if ($line.Result -match 'Kernel Lab is ready: (http://127\.0\.0\.1:\d+/)') {
            $origin = $Matches[1]
            break
        }
        if ($line.Result -match 'could not start') { break }
    }
    if (!$origin) { throw 'Start.cmd did not print the local URL.' }
    $http = @{ NoProxy = $true; TimeoutSec = 15 }
    $landing = Invoke-WebRequest -Uri $origin @http
    if (!$landing.Content.Contains('/runtime.js')) { throw 'The homepage does not load the game runtime.' }
    foreach ($path in 'runtime.css','runtime.js','local-turn.js','lantern-actions.js','designer','regression',
        'kernel-lab','world','stage','?current','?examples','assets/char-ming.png','assets/scene-inn.jpg') {
        if ((Invoke-WebRequest -Uri ($origin + $path) @http).StatusCode -ne 200) { throw "Missing: $path" }
    }
    $boot = Invoke-RestMethod -Uri ($origin + 'api/bootstrap') @http
    if (!$boot.token -or $boot.settings.hasKey) { throw 'Fresh session did not start with empty credentials.' }
    $http.Headers = @{ 'x-lab-token' = $boot.token }
    $rehearsal = $origin + 'api/kernel/rehearsal'
    $before = Invoke-RestMethod -Uri $rehearsal @http
    $example = $before.examples[0]
    $request = @{specId=$before.specId; revision=$before.revision; baseId=$before.baseId; a=$example.a; b=$example.b}
    $reply = Invoke-RestMethod -Uri $rehearsal @http -Method Post -ContentType 'application/json; charset=utf-8' -Body ($request | ConvertTo-Json -Depth 30 -Compress)
    $after = Invoke-RestMethod -Uri $rehearsal @http
    if ($reply.a.status -ne 'accepted' -or $reply.b.status -ne 'rejected' -or $before.baseId -ne $after.baseId) {
        throw 'The paired trial gave an unexpected decision or modified the original world.'
    }
    Write-Output "PASS: portable startup, runtime routes, empty credentials. A=$($reply.a.status), B=$($reply.b.status), original world unchanged."
    # The bundled engine must also run the game's core tests without npm.
    $processInfo.FileName = Join-Path $base 'runtime/node.exe'
    $processInfo.WorkingDirectory = Join-Path $base 'app'
    $processInfo.Arguments = '--test test/rehearsal.test.ts'
    if ($files -contains 'test/lantern-actions.test.ts') {
        $processInfo.Arguments += ' test/lantern-actions.test.ts'
    }
    $null = $processInfo.Environment.Remove('NARRATIVE_MODEL_KEY')
    $null = $processInfo.Environment.Remove('NODE_OPTIONS')
    $null = $processInfo.Environment.Remove('NODE_PATH')
    $processInfo.Environment['NARRATIVE_LAB_DATA'] = Join-Path $trial 'checks'
    $tests = [Diagnostics.Process]::Start($processInfo)
    try {
        $testOutput = $tests.StandardOutput.ReadToEndAsync()
        $testErrors = $tests.StandardError.ReadToEndAsync()
        if (!$tests.WaitForExit(60000)) {
            $tests.Kill($true)
            $tests.WaitForExit()
            throw 'Timed out running embedded tests.'
        }
        if ($tests.ExitCode -ne 0) { throw ($testOutput.Result + $testErrors.Result) }
        Write-Output "PASS: bundled Node.js $($processInfo.Arguments)"
    } finally { $tests.Dispose() }
} finally {
    if ($worker) {
        if (!$worker.HasExited) { $worker.Kill($true); $null = $worker.WaitForExit(5000) }
        $worker.Dispose()
    }
    if (Test-Path -LiteralPath $trial) {
        $folder = Get-Item -LiteralPath $trial
        if ($folder.FullName -eq [IO.Path]::GetFullPath((Join-Path $temporary $name)) -and
            $folder.Parent.FullName -eq [IO.Path]::TrimEndingDirectorySeparator($temporary) -and
            !($folder.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            Remove-Item -LiteralPath $folder.FullName -Recurse -Force
        }
    }
}
