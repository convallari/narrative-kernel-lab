param(
    [switch]$NoBrowser,
    [switch]$Restart
)

$ErrorActionPreference = 'Stop'
$projectPath = Split-Path -Parent $PSScriptRoot
$portNumber = 4317
if ($env:NARRATIVE_LAB_PORT) {
    $portNumber = [int]$env:NARRATIVE_LAB_PORT
}
$labUrl = "http://127.0.0.1:$portNumber/"
$launchMutex = New-Object System.Threading.Mutex($false, "Local\NarrativeKernelLab-$portNumber")
$ownsMutex = $false

function Test-LabCurrent {
    try {
        $reply = Invoke-RestMethod -Uri ($labUrl + 'api/bootstrap') -TimeoutSec 2
        if (-not ($reply.token -and $reply.specId)) { return $false }
        $worldPage = Invoke-WebRequest -Uri ($labUrl + 'world') -UseBasicParsing -TimeoutSec 2
        return ($worldPage.StatusCode -eq 200)
    } catch {
        return $false
    }
}

function Stop-StaleLabOnPort {
    $listeners = Get-NetTCPConnection -LocalPort $portNumber -State Listen -ErrorAction SilentlyContinue
    foreach ($conn in $listeners) {
        $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $($conn.OwningProcess)" -ErrorAction SilentlyContinue
        if ($proc -and $proc.Name -eq 'node.exe' -and $proc.CommandLine -match 'server\.ts') {
            Stop-Process -Id $conn.OwningProcess -Force -ErrorAction SilentlyContinue
            Start-Sleep -Milliseconds 400
        }
    }
}

try {
    try { $ownsMutex = $launchMutex.WaitOne(20000) }
    catch [System.Threading.AbandonedMutexException] { $ownsMutex = $true }
    if (-not $ownsMutex) { throw 'Another launcher is starting the lab. Please try again shortly.' }

    if ($Restart -or (-not (Test-LabCurrent))) {
        Stop-StaleLabOnPort

        $listener = Get-NetTCPConnection -LocalPort $portNumber -State Listen -ErrorAction SilentlyContinue
        if ($listener) { throw "Port $portNumber is in use by another service. Please close that service or set NARRATIVE_LAB_PORT." }

        $nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
        $nodePath = if ($nodeCommand) { $nodeCommand.Source } else { 'C:\Program Files\nodejs\node.exe' }
        if (-not (Test-Path -LiteralPath $nodePath)) { throw 'Node.js 24 is required. Install it and try again.' }
        if (-not (Test-Path -LiteralPath (Join-Path $projectPath 'node_modules\typescript\package.json'))) {
            throw "Dependencies are missing. Run npm install in: $projectPath"
        }

        $logPath = Join-Path $projectPath "private\lab\launcher\$portNumber"
        New-Item -ItemType Directory -Path $logPath -Force | Out-Null
        $serverProcess = Start-Process -FilePath $nodePath -ArgumentList @('--watch', 'src/lab/server.ts') `
            -WorkingDirectory $projectPath -WindowStyle Hidden -PassThru `
            -RedirectStandardOutput (Join-Path $logPath 'stdout.log') `
            -RedirectStandardError (Join-Path $logPath 'stderr.log')

        $deadline = [DateTime]::UtcNow.AddSeconds(40)
        $ready = $false
        while ([DateTime]::UtcNow -lt $deadline) {
            if (Test-LabCurrent) { $ready = $true; break }
            $serverProcess.Refresh()
            if ($serverProcess.HasExited) { break }
            Start-Sleep -Milliseconds 350
        }
        if (-not $ready) { throw "The lab could not start. See startup logs in: $logPath" }
    }

    if ($NoBrowser) {
        Write-Output "Ready: $labUrl"
    } else {
        Start-Process -FilePath $labUrl -WindowStyle Normal
    }
} catch {
    if ($NoBrowser) { throw }
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show($_.Exception.Message, 'Narrative Kernel Lab', 'OK', 'Error') | Out-Null
    exit 1
} finally {
    if ($ownsMutex) { $launchMutex.ReleaseMutex() }
    $launchMutex.Dispose()
}
