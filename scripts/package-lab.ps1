# Run from Windows PowerShell 5.1 or PowerShell 7. No npm modules required.
# Only these reviewed paths enter the archive. New source files must be added here.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
Add-Type -AssemblyName System.IO.Compression
$root = Split-Path -Parent $PSScriptRoot
$files = @(
    '.gitignore', 'Start-Kernel-Lab.cmd', 'package.json', 'package-lock.json', 'tsconfig.json',
    'README.md', 'PRODUCT.md', 'DESIGN.md', 'NOTICE.md',
    'docs/ARCHITECTURE.md', 'docs/CANVAS_GUIDE.md', 'docs/REGRESSION_PLAN.md',
    'docs/STUDIO.md', 'docs/demo/studio.png', 'docs/demo/studio.zh-CN.srt', 'scripts/verify-studio.mjs',
    'scripts/launch-lab.mjs', 'scripts/package-lab.ps1', 'scripts/build-designer.mjs',
    'scripts/build-guide.mjs', 'scripts/verify-designer.mjs', 'scripts/verify-portable.mjs',
    'scripts/verify-stage.mjs', 'scripts/verify-guide.mjs', 'scripts/verify-defense-demo.mjs',
    'src/lab/rehearsal.ts', 'test/rehearsal.test.ts', 'scripts/verify-runtime.mjs', 'src/index.ts', 'src/memory/commitment-memory.ts', 'src/kernel/recall.js',
    'apps/lab-web/build-templates.d.ts', 'apps/lab-web/build-templates.js',
    'scripts/package-runtime.ps1', 'apps/lab-web/lantern-actions.js', 'apps/lab-web/lantern-actions.d.ts', 'test/lantern-actions.test.ts',
    'apps/lab-web/local-turn.js', 'apps/lab-web/runtime.css', 'apps/lab-web/runtime.html', 'apps/lab-web/runtime.js', 'apps/lab-web/nav.css', 'apps/lab-web/shared-nav.js', 'apps/lab-web/theme.js'
)
if (Test-Path -LiteralPath (Join-Path $root 'scripts/verify-workbench.mjs')) {
    $files += 'scripts/verify-workbench.mjs'
}
foreach ($page in 'check', 'designer', 'kernel-lab', 'regression', 'stage', 'world') {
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
    'src/lab' = 'bailian gateway regression-worker regression server store types'
    'test' = 'actor-projection build-templates commitment-memory custom-state dialogue-regression extension-sandbox five-extension-hooks four-layer-memory graph-runner hearing-demo items kernel-config kernel-contrast kernel-demo-world kernel-demo kernel-explain kernel-intent-adapter kernel-lab-mechanism kernel-red-team kernel-scripted-turn memory-check memory-design mind-effects modular-studio protocol-benchmark run-extensions scene-transition self-hosted-arch server-hot-sync world-engine world-orchestration'
}
foreach ($dir in $groups.Keys) {
    $suffix = if ($dir -eq 'test') { '.test.ts' } else { '.ts' }
    foreach ($name in $groups[$dir].Split(' ')) { $files += "$dir/$name$suffix" }
}

# Never follow a link out of the checkout. Inspect exactly the bytes written,
# retaining source text, copyright notices and line endings without conversion.
function Assert-LabPath([string]$relative) {
    $full = $root
    foreach ($part in $relative.Split('/')) {
        $full = Join-Path $full $part
        if (Test-Path -LiteralPath $full) {
            if ((Get-Item -LiteralPath $full -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
                throw "Refusing to follow a linked path: $relative"
            }
        }
    }
    return $full
}

$target = Assert-LabPath 'output/runtime-release/Narrative-Kernel-Source.zip'
$buffer = [IO.MemoryStream]::new()
try {
    $zip = [IO.Compression.ZipArchive]::new($buffer, [IO.Compression.ZipArchiveMode]::Create, $true)
    try {
        foreach ($relative in ($files | Sort-Object)) {
            $bytes = [IO.File]::ReadAllBytes((Assert-LabPath $relative))
            if ($relative -notmatch '\.(png|jpg)$') {
                $text = [Text.Encoding]::UTF8.GetString($bytes)
                if ($text -match 'sk-[\w.-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|[A-Z]:[\\/]+Users[\\/]|https?://[^/\s]+:[^/\s]+@|(?:apiKey|password)["'']?\s*[:=]\s*["''][^\s"'']{15,}') {
                    throw "Review possible private content before packaging: $relative"
                }
            }
            $entry = $zip.CreateEntry("narrative-kernel-lab/$relative", [IO.Compression.CompressionLevel]::Optimal)
            $entry.LastWriteTime = [DateTimeOffset]::new(2000, 1, 1, 0, 0, 0, [TimeSpan]::Zero)
            $stream = $entry.Open()
            try { $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }
        }
    } finally { $zip.Dispose() }
    [void][IO.Directory]::CreateDirectory((Split-Path -Parent $target))
    [IO.File]::WriteAllBytes($target, $buffer.ToArray())
    Write-Output "Created $target ($($files.Count) files, $($buffer.Length) bytes)"
} finally { $buffer.Dispose() }
