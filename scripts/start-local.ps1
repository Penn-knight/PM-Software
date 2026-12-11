[CmdletBinding()]
param(
    [string]$EnvFile,
    [switch]$ValidateOnly
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
if ([string]::IsNullOrWhiteSpace($EnvFile)) {
    $EnvFile = Join-Path $projectRoot '.env'
}
$helperModulePath = Join-Path $PSScriptRoot 'setup-local-mysql.helpers.psm1'
$backendPath = Join-Path $projectRoot 'backend'
$goBinPath = 'D:\GO\bin'
$goPath = Join-Path $goBinPath 'go.exe'
$goCachePath = Join-Path $projectRoot '.cache\go-build'
$mysqldPath = 'D:\MySQL\bin\mysqld.exe'
$myIniPath = 'D:\MySQL\my.ini'
$defaultServiceName = 'ProjectManagementMySQL'

if (-not (Test-Path -LiteralPath $helperModulePath -PathType Leaf)) {
    throw "Required setup helper module was not found: $helperModulePath"
}
Import-Module -Name $helperModulePath -Force -ErrorAction Stop

if (-not (Test-Path -LiteralPath $EnvFile -PathType Leaf)) {
    throw "Local environment file was not found: $EnvFile. Please run scripts\setup-local-mysql.ps1 first."
}
$environmentValues = Read-LocalEnvironmentFile -Path $EnvFile

$requiresDatabase = $environmentValues.ContainsKey('REQUIRE_DATABASE') -and
    ([string]$environmentValues['REQUIRE_DATABASE']).Trim().Equals(
        'true',
        [System.StringComparison]::OrdinalIgnoreCase
    )
if (-not $requiresDatabase) {
    throw 'REQUIRE_DATABASE is required and must be true. Please run scripts\setup-local-mysql.ps1 first.'
}

if ((-not $environmentValues.ContainsKey('DATABASE_DSN')) -or
    [string]::IsNullOrWhiteSpace([string]$environmentValues['DATABASE_DSN'])) {
    throw 'DATABASE_DSN is required and must not be empty. Please run scripts\setup-local-mysql.ps1 first.'
}
[void](Get-AppPasswordFromEnvFile -Path $EnvFile)

if ((-not $environmentValues.ContainsKey('MYSQL_CLIENT')) -or
    [string]::IsNullOrWhiteSpace([string]$environmentValues['MYSQL_CLIENT']) -or
    (-not (Test-Path `
            -LiteralPath ([string]$environmentValues['MYSQL_CLIENT']) `
            -PathType Leaf))) {
    throw 'MYSQL_CLIENT is required and must name an existing file.'
}

if ((-not $environmentValues.ContainsKey('TOKEN_SECRET')) -or
    [string]::IsNullOrWhiteSpace([string]$environmentValues['TOKEN_SECRET'])) {
    throw 'TOKEN_SECRET is required and must not be empty.'
}

if ((-not $environmentValues.ContainsKey('BACKEND_ADDR')) -or
    [string]::IsNullOrWhiteSpace([string]$environmentValues['BACKEND_ADDR'])) {
    throw 'BACKEND_ADDR is required and must not be empty.'
}

if ($ValidateOnly) {
    Write-Host 'Local start configuration validation succeeded.'
    return
}

if (Test-LocalBackendAlreadyRunning -Address ([string]$environmentValues['BACKEND_ADDR'])) {
    & (Join-Path $PSScriptRoot 'start-ai-service.ps1') -EnvFile $EnvFile
    return
}

if (-not (Test-Path -LiteralPath $backendPath -PathType Container)) {
    throw 'The backend directory was not found. Restore the project checkout before starting.'
}
if (-not (Test-Path -LiteralPath $goPath -PathType Leaf)) {
    throw 'The required Go executable was not found at D:\GO\bin\go.exe.'
}

$serviceCandidates = @(Get-MySqlServiceCandidates)
$serviceName = Select-MySqlServiceName `
    -Candidates $serviceCandidates `
    -DefaultServiceName $defaultServiceName `
    -MysqldPath $mysqldPath `
    -MyIniPath $myIniPath

try {
    $service = Get-Service -Name $serviceName -ErrorAction Stop
}
catch {
    throw "MySQL service '$serviceName' is unavailable. Run scripts\setup-local-mysql.ps1 first."
}
if ($service.Status -ne [System.ServiceProcess.ServiceControllerStatus]::Running) {
    Write-Host "Starting MySQL service '$serviceName'..."
    try {
        if ($service.Status -eq [System.ServiceProcess.ServiceControllerStatus]::StopPending) {
            $service.WaitForStatus([System.ServiceProcess.ServiceControllerStatus]::Stopped, [TimeSpan]::FromSeconds(30))
        }
        $service.Refresh()
        if ($service.Status -eq [System.ServiceProcess.ServiceControllerStatus]::Paused) {
            Resume-Service -Name $serviceName -ErrorAction Stop
        }
        elseif ($service.Status -eq [System.ServiceProcess.ServiceControllerStatus]::Stopped) {
            Start-Service -Name $serviceName -ErrorAction Stop
        }
        $service.WaitForStatus([System.ServiceProcess.ServiceControllerStatus]::Running, [TimeSpan]::FromSeconds(30))
    }
    catch {
        throw "Unable to start MySQL service '$serviceName': $($_.Exception.Message) Open PowerShell as Administrator and run scripts\start-local.ps1 again. Existing database files do not need to be initialized again."
    }
}

& (Join-Path $PSScriptRoot 'start-ai-service.ps1') -EnvFile $EnvFile

Write-Host 'Starting the local backend. Press Ctrl+C to stop.'
Invoke-LocalBackendProcess `
    -Config $environmentValues `
    -GoPath $goPath `
    -BackendPath $backendPath `
    -CachePath $goCachePath
