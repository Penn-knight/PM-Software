[CmdletBinding()]
param(
    [string]$EnvFile,
    [string]$PythonPath = 'D:\Python\python.exe'
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
if (-not $EnvFile) { $EnvFile = Join-Path $projectRoot '.env' }
Import-Module (Join-Path $PSScriptRoot 'setup-local-mysql.helpers.psm1') -Force
$config = Read-LocalEnvironmentFile -Path $EnvFile
$serviceURL = 'http://127.0.0.1:8090'
if ($config.ContainsKey('AI_SERVICE_URL')) { $serviceURL = [string]$config['AI_SERVICE_URL'] }
$address = [Uri]$serviceURL
# Remote/container services are managed by their own deployment.
if (-not $address.IsLoopback) { return }
if ($address.Scheme -ne 'http' -or $address.AbsolutePath -ne '/' -or
    $address.UserInfo -or $address.Query -or $address.Fragment) {
    throw 'The local AI service requires an HTTP URL without credentials, a path prefix, query, or fragment.'
}
$expectedVersion = $null
$serviceScriptPath = Join-Path $projectRoot 'ai-service\app\service.py'
if (Test-Path -LiteralPath $serviceScriptPath -PathType Leaf) {
    $serviceContent = Get-Content -LiteralPath $serviceScriptPath -Raw -ErrorAction SilentlyContinue
    if ($serviceContent -match 'FastAPI\([^)]*version="([^"]+)"') {
        $expectedVersion = $Matches[1]
    }
}
function Get-LocalAIServiceState {
    try {
        $health = Invoke-RestMethod -Uri "$($serviceURL.TrimEnd('/'))/health" -TimeoutSec 2
        if ($health.status -ne 'ok' -or $health.service -ne 'ai-service') { return 'Unavailable' }
    } catch { return 'Unavailable' }
    $spec = Invoke-RestMethod -Uri "$($serviceURL.TrimEnd('/'))/openapi.json" -TimeoutSec 3
    $fields = $spec.components.schemas.TestCaseGenerateRequest.properties
    if ($null -eq $fields.PSObject.Properties['feature_name'] -or
        $null -eq $fields.PSObject.Properties['source_modules'] -or
        $null -eq $fields.PSObject.Properties['ai_config'] -or
        $null -eq $fields.PSObject.Properties['source_content']) {
        return 'Outdated'
    }
    if ($expectedVersion) {
        $runningVersion = $null
        if ($spec.PSObject.Properties['info'] -and $spec.info -and $spec.info.PSObject.Properties['version']) {
            $runningVersion = [string]$spec.info.version
        }
        if ($runningVersion -ne $expectedVersion) {
            Write-Verbose "Local AI service version '$runningVersion'; checkout version '$expectedVersion'."
            return 'Outdated'
        }
    }
    return 'Ready'
}

function Stop-OutdatedLocalAIService {
    $owners = @(Get-NetTCPConnection -LocalPort $address.Port -State Listen -ErrorAction SilentlyContinue |
        ForEach-Object { $_.OwningProcess } | Sort-Object -Unique)
    if ($owners.Count -ne 1) { throw "The outdated AI listener on port $($address.Port) has no unique process owner." }
    $listener = Get-Process -Id $owners[0] -ErrorAction Stop
    try {
        # Pin the handle before checking ownership so a recycled PID cannot be stopped.
        $null = $listener.Handle
        $command = Get-CimInstance Win32_Process -Filter "ProcessId = $($listener.Id)"
        $unverified = "The outdated listener (PID $($listener.Id), port $($address.Port)) could not be verified as this checkout's AI service. Stop it in its own launcher and retry."
        if ($listener.ProcessName -notin @('python', 'pythonw') -or $command.CommandLine -notmatch '\s-m\s+"?app\.service"?\s*$') { throw $unverified }
        $startupBanner = "^INFO:\s+Started server process \[$($listener.Id)\]\s*$"
        if (-not ((Get-Content -LiteralPath $stderr -TotalCount 64 -ErrorAction SilentlyContinue) -match $startupBanner)) { throw $unverified }

        # Older launchers wrote no PID file. A fresh access-log entry connects
        # this specific listener to the checkout, even after PID reuse.
        $probe = 'startup_probe=' + [Guid]::NewGuid().ToString('N')
        $null = Invoke-RestMethod -Uri "$($serviceURL.TrimEnd('/'))/health?$probe" -TimeoutSec 3
        for ($attempt = 0; $attempt -lt 20; $attempt++) {
            if ((Get-Content -LiteralPath $stdout -Tail 128 -ErrorAction SilentlyContinue) -match $probe) { break }
            Start-Sleep -Milliseconds 100
        }
        if ($attempt -eq 20) { throw $unverified }
        Write-Host "Upgrading the local AI service on port $($address.Port) to $expectedVersion (old PID $($listener.Id))."
        if (-not $listener.HasExited) {
            $listener.Kill()
            if (-not $listener.WaitForExit(5000)) { throw "The old AI service has not yet exited." }
        }
    } finally { $listener.Dispose() }
}
$packages = Join-Path $projectRoot '.cache\ai-python-packages'
$requirements = Join-Path $projectRoot 'ai-service\requirements.txt'
$previous = @{}
$overrides = @{ PYTHONPATH = $packages; AI_SERVICE_HOST = $address.DnsSafeHost; AI_SERVICE_PORT = [string]$address.Port }
if ($env:PYTHONPATH) { $overrides.PYTHONPATH += ";$env:PYTHONPATH" }
foreach ($name in @('AI_PROVIDER','AI_API_KEY','AI_MODEL','AI_BASE_URL','AI_TIMEOUT_SECONDS','AI_MAX_CASES','AI_MAX_ROUNDS')) {
    if ($config.ContainsKey($name)) { $overrides[$name] = [string]$config[$name] }
}
$process = $null
$ready = $false
$stdout = Join-Path $projectRoot '.cache\ai-service.stdout.log'
$stderr = Join-Path $projectRoot '.cache\ai-service.stderr.log'
$startupLock = [Threading.Mutex]::new($false, "Local\PM-Software-AI-start-$($address.Port)")
$lockHeld = $false
try {
    try { $lockHeld = $startupLock.WaitOne(30000) }
    catch [Threading.AbandonedMutexException] { $lockHeld = $true }
    if (-not $lockHeld) { throw "Another local AI startup is still in progress on port $($address.Port)." }
    $state = Get-LocalAIServiceState
    if ($state -eq 'Ready') { Write-Host 'Local AI service is already ready.'; return }
    if ($state -eq 'Unavailable' -and (Get-NetTCPConnection -LocalPort $address.Port -State Listen -ErrorAction SilentlyContinue)) {
        throw "Port $($address.Port) is occupied by another service; the AI service was not started."
    }
    if (-not (Test-Path -LiteralPath $PythonPath -PathType Leaf)) {
        $PythonPath = (Get-Command python -ErrorAction Stop).Source
    }
    # Dependencies may already exist globally, so pip need not create this directory.
    [void][System.IO.Directory]::CreateDirectory((Join-Path $projectRoot '.cache'))
    foreach ($name in $overrides.Keys) {
        $previous[$name] = Get-EnvironmentVariableState -Name $name
        [Environment]::SetEnvironmentVariable($name, $overrides[$name], 'Process')
    }
    & $PythonPath (Join-Path $projectRoot 'ai-service\check_dependencies.py')
    if ($LASTEXITCODE -ne 0) {
        Write-Host 'Installing local AI service dependencies into the project cache...'
        & $PythonPath -m pip install --upgrade --target $packages -r $requirements
        if ($LASTEXITCODE -ne 0) { throw 'Unable to install AI service dependencies.' }
    }
    if ($state -eq 'Outdated') { Stop-OutdatedLocalAIService }
    $process = Start-Process -FilePath $PythonPath -ArgumentList @('-m','app.service') `
        -WorkingDirectory (Join-Path $projectRoot 'ai-service') -WindowStyle Hidden `
        -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        if ((Get-LocalAIServiceState) -eq 'Ready') {
            $ready = $true
            Write-Host "Local AI service is ready at $serviceURL (PID $($process.Id))."
            return
        }
        $process.Refresh()
        if ($process.HasExited) { throw "AI service exited. See $stderr" }
        Start-Sleep -Milliseconds 500
    }
    throw "AI service did not become ready. See $stderr"
} finally {
    if ($null -ne $process) {
        try {
            if (-not $ready) {
                $process.Refresh()
                if (-not $process.HasExited) {
                    # Only this invocation's process handle may be stopped.
                    $process.Kill()
                    [void]$process.WaitForExit(5000)
                }
            }
        } catch {
            Write-Warning "Unable to clean up the AI process started by this invocation: $_"
        } finally {
            try { $process.Dispose() } catch { Write-Warning "Unable to dispose the AI process handle: $_" }
        }
    }
    foreach ($name in $previous.Keys) {
        Restore-EnvironmentVariableState -State $previous[$name]
    }
    if ($lockHeld) { $startupLock.ReleaseMutex() }
    $startupLock.Dispose()
}
