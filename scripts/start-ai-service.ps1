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
function Test-AIServiceReady {
    try {
        $health = Invoke-RestMethod -Uri "$($serviceURL.TrimEnd('/'))/health" -TimeoutSec 2
        if ($health.status -ne 'ok' -or $health.service -ne 'ai-service') { return $false }
    } catch { return $false }
    $spec = Invoke-RestMethod -Uri "$($serviceURL.TrimEnd('/'))/openapi.json" -TimeoutSec 3
    $fields = $spec.components.schemas.TestCaseGenerateRequest.properties
    if ($null -eq $fields.PSObject.Properties['feature_name'] -or
        $null -eq $fields.PSObject.Properties['source_modules'] -or
        $null -eq $fields.PSObject.Properties['ai_config'] -or
        $null -eq $fields.PSObject.Properties['source_content']) {
        throw "The AI service on port $($address.Port) is outdated (missing feature_name, source_modules, ai_config, or source_content). Stop that AI service and run scripts\start-ai-service.ps1 again."
    }
    if ($expectedVersion) {
        $runningVersion = $null
        if ($spec.PSObject.Properties['info'] -and $spec.info -and $spec.info.PSObject.Properties['version']) {
            $runningVersion = [string]$spec.info.version
        }
        if ($runningVersion -ne $expectedVersion) {
            throw "The AI service on port $($address.Port) is outdated (running version '$runningVersion', expected '$expectedVersion'). Stop that AI service (taskkill /F /PID <pid> or Stop-Process) and run scripts\start-local.ps1 again."
        }
    }
    return $true
}
if (Test-AIServiceReady) { Write-Host 'Local AI service is already ready.'; return }
if (Get-NetTCPConnection -LocalPort $address.Port -State Listen -ErrorAction SilentlyContinue) {
    throw "Port $($address.Port) is occupied by another service; the AI service was not started."
}
if (-not (Test-Path -LiteralPath $PythonPath -PathType Leaf)) {
    $PythonPath = (Get-Command python -ErrorAction Stop).Source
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
try {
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
    $stdout = Join-Path $projectRoot '.cache\ai-service.stdout.log'
    $stderr = Join-Path $projectRoot '.cache\ai-service.stderr.log'
    $process = Start-Process -FilePath $PythonPath -ArgumentList @('-m','app.service') `
        -WorkingDirectory (Join-Path $projectRoot 'ai-service') -WindowStyle Hidden `
        -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        if (Test-AIServiceReady) {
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
}
