Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

# All network, package-install and process operations are doubles. The fixture
# checkout deliberately begins without .cache; no real service or port is used.
$fixtureRoot = Join-Path ([IO.Path]::GetTempPath()) ('ai-startup-' + [guid]::NewGuid().ToString('N'))
$fixtureScripts = Join-Path $fixtureRoot 'scripts'
[void][IO.Directory]::CreateDirectory($fixtureScripts)
[void][IO.Directory]::CreateDirectory((Join-Path $fixtureRoot 'ai-service\app'))
[IO.File]::WriteAllText((Join-Path $fixtureRoot 'ai-service\app\service.py'), 'app = FastAPI(title="AI Service", version="1.5.0")')
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'start-ai-service.ps1') -Destination $fixtureScripts
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'setup-local-mysql.helpers.psm1') -Destination $fixtureScripts
$fakePython = Join-Path $fixtureRoot 'python.ps1'
[IO.File]::WriteAllText($fakePython, @'
if ($args[0] -eq '-m') { $global:aiStartupTest.Installs++ }
$global:LASTEXITCODE = $(if ($global:aiStartupTest.Scenario -eq 'InstallFailure') { 1 } else { 0 })
'@)
$savedEnvironment = @{}
foreach ($name in @('PYTHONPATH', 'AI_SERVICE_HOST', 'AI_SERVICE_PORT')) {
    $savedEnvironment[$name] = @{ Existed = (Test-Path -LiteralPath "Env:$name"); Value = [Environment]::GetEnvironmentVariable($name, 'Process') }
}

function Invoke-RestMethod {
    param($Uri, $TimeoutSec)
    $global:aiStartupTest.Probes++
    if ($Uri -like '*/openapi.json') {
        $fields = @{ feature_name = @{} }
        if ($global:aiStartupTest.Scenario -ne 'Outdated') {
            $fields.source_modules = @{}
            $fields.ai_config = @{}
            $fields.source_content = @{}
        }
        if ($global:aiStartupTest.Scenario -eq 'Legacy') { $fields = @{} }
        $version = '1.5.0'
        if ($global:aiStartupTest.OldListener -and $global:aiStartupTest.Starts -eq 0) { $version = '1.4.0' }
        return (@{ info = @{ version = $version }; components = @{ schemas = @{ TestCaseGenerateRequest = @{ properties = $fields } } } } | ConvertTo-Json -Depth 8 | ConvertFrom-Json)
    }
    if ($Uri -match 'startup_probe=[a-f0-9]+') {
        if ($global:aiStartupTest.Scenario -eq 'Upgrade') {
            Add-Content -LiteralPath (Join-Path $fixtureRoot '.cache\ai-service.stdout.log') -Value $Matches[0]
        }
        return @{ status = 'ok'; service = 'ai-service' }
    }
    if ($global:aiStartupTest.OldListener) { return @{ status = 'ok'; service = 'ai-service' } }
    if ($global:aiStartupTest.Scenario -in @('Existing', 'Outdated', 'Legacy') -or
        ($global:aiStartupTest.Starts -gt 0 -and $global:aiStartupTest.Scenario -in @('Ready', 'IPv6', 'AbsentEnvironment'))) {
        return @{ status = 'ok'; service = 'ai-service' }
    }
    throw 'Mock service is not ready.'
}
function Get-NetTCPConnection {
    param($LocalPort, $State, $ErrorAction)
    if ($global:aiStartupTest.Scenario -eq 'Occupied') { return @{ OwningProcess = 999 } }
    if ($global:aiStartupTest.OldListener) { return @{ OwningProcess = 42 } }
}
function Get-Process {
    param($Id, $ErrorAction)
    if ($Id -ne 42) { throw "Unexpected process lookup: $Id" }
    return $global:aiStartupTest.OldProcess
}
function Get-CimInstance {
    param($ClassName, $Filter)
    if ($ClassName -ne 'Win32_Process' -or $Filter -ne 'ProcessId = 42') { throw 'Unexpected process inspection' }
    return @{ CommandLine = 'D:\Python\python.exe -m app.service' }
}
function Start-Sleep { param($Milliseconds) }
function Start-Process {
    param($FilePath, $ArgumentList, $WorkingDirectory, $WindowStyle, $RedirectStandardOutput, $RedirectStandardError, [switch]$PassThru)
    $global:aiStartupTest.Starts++
    if (-not (Test-Path -LiteralPath (Split-Path -Parent $RedirectStandardOutput) -PathType Container)) {
        throw 'Startup did not create its log directory.'
    }
    if ($WindowStyle -ne 'Hidden') { throw 'The AI process must be hidden.' }
    $expectedHost = $(if ($global:aiStartupTest.Scenario -eq 'IPv6') { '::1' } else { '127.0.0.1' })
    if (![Net.IPAddress]::Parse($env:AI_SERVICE_HOST).Equals([Net.IPAddress]::Parse($expectedHost)) -or $env:AI_SERVICE_PORT -ne '8090') { throw 'Incorrect host or port.' }
    if ($global:aiStartupTest.Scenario -eq 'StartFailure') { throw 'Mock process could not start.' }
    return $global:aiStartupTest.Process
}

try {
    foreach ($scenario in @('Ready', 'Timeout', 'Exited', 'StartFailure', 'InstallFailure', 'Existing', 'Outdated', 'Legacy', 'Occupied', 'Remote', 'IPv6', 'Query', 'AbsentEnvironment', 'Upgrade', 'ReusedPID', 'OtherCheckout')) {
        $processDouble = [pscustomobject]@{
            Id = 12345; HasExited = ($scenario -eq 'Exited'); Kills = 0; Disposed = $false
        }
        $processDouble | Add-Member ScriptMethod Refresh { }
        $processDouble | Add-Member ScriptMethod Kill { $this.Kills++; $this.HasExited = $true }
        $processDouble | Add-Member ScriptMethod WaitForExit { param($timeout) return $true }
        $processDouble | Add-Member ScriptMethod Dispose { $this.Disposed = $true }
        $global:aiStartupTest = @{ Scenario = $scenario; Probes = 0; Starts = 0; Installs = 0; Process = $processDouble }
        $global:aiStartupTest.OldListener = $scenario -in @('Upgrade', 'ReusedPID', 'OtherCheckout')
        if ($global:aiStartupTest.OldListener) {
            $oldProcess = [pscustomobject]@{ Id = 42; Handle = 1; ProcessName = 'python'; HasExited = $false; Disposed = $false }
            $oldProcess | Add-Member ScriptMethod Kill { $this.HasExited = $true }
            $oldProcess | Add-Member ScriptMethod WaitForExit { param($timeout) return $this.HasExited }
            $oldProcess | Add-Member ScriptMethod Dispose { $this.Disposed = $true }
            $global:aiStartupTest.OldProcess = $oldProcess
            $loggedPID = if ($scenario -eq 'OtherCheckout') { 123 } else { 42 }
            Set-Content -LiteralPath (Join-Path $fixtureRoot '.cache\ai-service.stderr.log') -Value "INFO:     Started server process [$loggedPID]"
            Set-Content -LiteralPath (Join-Path $fixtureRoot '.cache\ai-service.stdout.log') -Value 'old access log'
        }
        $url = switch ($scenario) {
            'Remote' { 'http://ai-service:8090' }
            'IPv6' { 'http://[::1]:8090' }
            'Query' { 'http://127.0.0.1:8090?wrong=1' }
            default { 'http://127.0.0.1:8090' }
        }
        $fixtureEnv = Join-Path $fixtureRoot '.env'
        [IO.File]::WriteAllText($fixtureEnv, "AI_SERVICE_URL=$url`n")
        $env:PYTHONPATH = 'caller-python-path'
        $env:AI_SERVICE_HOST = 'caller-host'
        $env:AI_SERVICE_PORT = '1234'
        if ($scenario -eq 'AbsentEnvironment') {
            foreach ($name in $savedEnvironment.Keys) { Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue }
        }
        $caught = $null
        try { & (Join-Path $fixtureScripts 'start-ai-service.ps1') -EnvFile $fixtureEnv -PythonPath $fakePython }
        catch { $caught = $_ }
        $mustFail = $scenario -in @('Timeout', 'Exited', 'StartFailure', 'InstallFailure', 'Outdated', 'Legacy', 'Occupied', 'Query', 'ReusedPID', 'OtherCheckout')
        if ($scenario -in @('Outdated', 'Legacy') -and "$caught" -notmatch 'outdated') { throw "An old generation API must report the required restart. Got: $caught" }
        if (($null -ne $caught) -ne $mustFail) { throw "Unexpected result for ${scenario}: $caught" }
        if ($scenario -eq 'AbsentEnvironment') {
            foreach ($name in $savedEnvironment.Keys) {
                if (Test-Path -LiteralPath "Env:$name") { throw "An absent caller variable was not removed: $name" }
            }
        } elseif ($env:PYTHONPATH -ne 'caller-python-path' -or $env:AI_SERVICE_HOST -ne 'caller-host' -or $env:AI_SERVICE_PORT -ne '1234') {
            throw "Caller environment was changed: $scenario"
        }
        $expectedStarts = $(if ($scenario -in @('Ready', 'Timeout', 'Exited', 'StartFailure', 'IPv6', 'AbsentEnvironment', 'Upgrade')) { 1 } else { 0 })
        if ($global:aiStartupTest.Starts -ne $expectedStarts) { throw "Wrong process launch count: $scenario" }
        if ($processDouble.Kills -ne $(if ($scenario -eq 'Timeout') { 1 } else { 0 })) { throw "Wrong owned-process cleanup: $scenario" }
        if ($processDouble.Disposed -ne ($scenario -in @('Ready', 'Timeout', 'Exited', 'IPv6', 'AbsentEnvironment', 'Upgrade'))) { throw "Wrong process disposal: $scenario" }
        if ($global:aiStartupTest.OldListener -and (-not $oldProcess.Disposed -or $oldProcess.HasExited -ne ($scenario -eq 'Upgrade'))) { throw "Incorrect old process handling: $scenario" }
        if ($scenario -in @('Remote', 'Query') -and $global:aiStartupTest.Probes -ne 0) { throw "Unexpected health probe: $scenario" }
        if ($scenario -eq 'Ready' -and $global:aiStartupTest.Installs -ne 0) { throw 'Existing dependencies must not be installed again.' }
        Write-Host "[PASS] AI startup: $scenario"
    }
} finally {
    foreach ($name in $savedEnvironment.Keys) {
        if ($savedEnvironment[$name].Existed) {
            [Environment]::SetEnvironmentVariable($name, $savedEnvironment[$name].Value, 'Process')
        } else {
            Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue
        }
    }
    Remove-Variable aiStartupTest -Scope Global -ErrorAction SilentlyContinue
    $resolvedFixture = [IO.Path]::GetFullPath($fixtureRoot)
    $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
    if (-not $resolvedFixture.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid fixture cleanup path.' }
    Remove-Item -LiteralPath $resolvedFixture -Recurse -Force
}
Write-Host 'All AI startup tests passed (no service, package installer or port used).'
