[CmdletBinding()]
param(
    [switch]$ValidateOnly
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$mysqldPath = 'D:\MySQL\bin\mysqld.exe'
$mysqlPath = 'D:\MySQL\bin\mysql.exe'
$myIniPath = 'D:\MySQL\my.ini'
$dataPath = 'D:\MySQL\Data'
$defaultServiceName = 'ProjectManagementMySQL'
$serviceName = $defaultServiceName
$projectRoot = Split-Path -Parent $PSScriptRoot
$backendPath = Join-Path $projectRoot 'backend'
$migrationPath = Join-Path $backendPath 'migrations\001_initial_schema.sql'
$envPath = Join-Path $projectRoot '.env'
$helperModulePath = Join-Path $PSScriptRoot 'setup-local-mysql.helpers.psm1'

if (-not (Test-Path -LiteralPath $helperModulePath -PathType Leaf)) {
    throw "Required setup helper module was not found: $helperModulePath"
}
Import-Module -Name $helperModulePath -Force -ErrorAction Stop

$requiredPaths = @(
    @{ Label = 'mysqld executable'; Path = $mysqldPath; PathType = 'Leaf' },
    @{ Label = 'mysql executable'; Path = $mysqlPath; PathType = 'Leaf' },
    @{ Label = 'MySQL configuration'; Path = $myIniPath; PathType = 'Leaf' },
    @{ Label = 'MySQL data directory'; Path = $dataPath; PathType = 'Container' }
)

foreach ($requiredPath in $requiredPaths) {
    if (-not (Test-Path -LiteralPath $requiredPath.Path -PathType $requiredPath.PathType)) {
        throw "Required $($requiredPath.Label) was not found: $($requiredPath.Path)"
    }
}

if ($ValidateOnly) {
    Write-Host 'MySQL local setup validation succeeded.'
    Write-Host "mysqld path verified: $mysqldPath"
    Write-Host "mysql path verified: $mysqlPath"
    Write-Host "my.ini path verified: $myIniPath"
    Write-Host "Data path verified: $dataPath"
    Write-Host "Default service name: $defaultServiceName"
    return
}

if (-not (Test-Path -LiteralPath $backendPath -PathType Container)) {
    throw "Backend directory was not found: $backendPath"
}

$goCommands = @(Get-Command -Name 'go' -CommandType Application -ErrorAction SilentlyContinue)
if ($goCommands.Count -eq 0) {
    throw 'The Go executable was not found on PATH.'
}

if (-not (Test-Path -LiteralPath $migrationPath -PathType Leaf)) {
    throw "Required migration file was not found: $migrationPath"
}

function New-AlphanumericSecret {
    param(
        [Parameter(Mandatory = $true)]
        [ValidateRange(1, 4096)]
        [int]$Length
    )

    $alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
    $unbiasedLimit = [Math]::Floor(256 / $alphabet.Length) * $alphabet.Length
    $builder = New-Object System.Text.StringBuilder
    $random = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $buffer = New-Object byte[] 1

    try {
        while ($builder.Length -lt $Length) {
            $random.GetBytes($buffer)
            $value = [int]$buffer[0]
            if ($value -ge $unbiasedLimit) {
                continue
            }

            [void]$builder.Append($alphabet[$value % $alphabet.Length])
        }

        return $builder.ToString()
    }
    finally {
        $random.Dispose()
    }
}

function Wait-ForMySqlService {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Name,

        [Parameter(Mandatory = $true)]
        [string]$ErrorLogDirectory
    )

    $deadline = (Get-Date).AddSeconds(30)
    do {
        $service = Get-Service -Name $Name -ErrorAction Stop
        if ($service.Status -eq [System.ServiceProcess.ServiceControllerStatus]::Running) {
            return
        }

        Start-Sleep -Seconds 1
    } while ((Get-Date) -lt $deadline)

    throw "Service '$Name' did not reach Running state within 30 seconds. Check $ErrorLogDirectory\*.err."
}

$currentIdentity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
$currentPrincipal = New-Object System.Security.Principal.WindowsPrincipal($currentIdentity)
$isAdministrator = $currentPrincipal.IsInRole(
    [System.Security.Principal.WindowsBuiltInRole]::Administrator
)

if (-not $isAdministrator) {
    Write-Host 'Administrator access is required. Requesting elevation...'
    $quotedScriptPath = '"' + $PSCommandPath + '"'
    $elevatedProcess = Start-Process -FilePath 'powershell.exe' `
        -Verb RunAs `
        -ArgumentList @(
            '-NoProfile',
            '-ExecutionPolicy',
            'Bypass',
            '-File',
            $quotedScriptPath
        ) `
        -Wait `
        -PassThru
    exit $elevatedProcess.ExitCode
}

if (Test-Path -LiteralPath $envPath -PathType Leaf) {
    Write-Warning "The existing environment file will be overwritten: $envPath"
    $confirmation = Read-Host -Prompt 'Type YES to overwrite it'
    if ($confirmation -cne 'YES') {
        throw 'Setup cancelled. The existing .env file was not overwritten.'
    }

    $appPassword = Get-AppPasswordFromEnvFile -Path $envPath
}
else {
    $appPassword = New-AlphanumericSecret -Length 32
}

$serviceCandidates = @(Get-MySqlServiceCandidates)
$serviceName = Select-MySqlServiceName `
    -Candidates $serviceCandidates `
    -DefaultServiceName $defaultServiceName `
    -MysqldPath $mysqldPath `
    -MyIniPath $myIniPath

if (-not $serviceName.Equals(
        $defaultServiceName,
        [System.StringComparison]::OrdinalIgnoreCase
    )) {
    Write-Host "Reusing matching MySQL service: $serviceName"
}

$service = Get-Service -Name $serviceName -ErrorAction SilentlyContinue
if ($null -eq $service) {
    $serviceWasDiscovered = @(
        $serviceCandidates |
            Where-Object {
                ([string]$_.Name).Equals(
                    $serviceName,
                    [System.StringComparison]::OrdinalIgnoreCase
                )
            }
    ).Count -gt 0
    if ($serviceWasDiscovered) {
        throw "Service '$serviceName' was discovered in the registry but is unavailable through Get-Service."
    }

    $standaloneMySqlProcesses = @(Get-Process -Name 'mysqld' -ErrorAction SilentlyContinue)
    if ($standaloneMySqlProcesses.Count -gt 0) {
        throw "A mysqld process is already running while service '$serviceName' is not installed. Stop it before continuing to prevent opening $dataPath twice."
    }

    Write-Host "Installing MySQL service '$serviceName'..."
    & $mysqldPath --install $serviceName "--defaults-file=$myIniPath"
    if ($LASTEXITCODE -ne 0) {
        throw "mysqld service installation failed with exit code $LASTEXITCODE. Check $dataPath\*.err."
    }
}

try {
    Set-Service -Name $serviceName -StartupType Automatic
    $service = Get-Service -Name $serviceName -ErrorAction Stop
    if ($service.Status -ne [System.ServiceProcess.ServiceControllerStatus]::Running) {
        if ($service.Status -ne [System.ServiceProcess.ServiceControllerStatus]::StartPending) {
            $conflictingMySqlProcesses = @(Get-Process -Name 'mysqld' -ErrorAction SilentlyContinue)
            if ($conflictingMySqlProcesses.Count -gt 0) {
                throw "A mysqld process is already running while service '$serviceName' is not Running. Stop it before continuing to prevent opening $dataPath twice."
            }

            Start-Service -Name $serviceName
        }
    }

    Wait-ForMySqlService -Name $serviceName -ErrorLogDirectory $dataPath
}
catch {
    throw "Failed to configure or start service '$serviceName'. Check $dataPath\*.err. $($_.Exception.Message)"
}

$secureRootPassword = $null
$credential = $null
$rootPassword = ''
$provisioningSql = ''
$mysqlPwdState = Get-EnvironmentVariableState -Name 'MYSQL_PWD'

try {
    $secureRootPassword = Read-Host -Prompt 'Enter the MySQL root password' -AsSecureString
    $credential = New-Object System.Management.Automation.PSCredential(
        'root',
        $secureRootPassword
    )
    $rootPassword = $credential.GetNetworkCredential().Password
    $env:MYSQL_PWD = $rootPassword

    & $mysqlPath --protocol=TCP -h 127.0.0.1 -P 3306 -uroot -e 'SELECT 1;'
    if ($LASTEXITCODE -ne 0) {
        throw "MySQL root connection validation failed with exit code $LASTEXITCODE."
    }

    $provisioningSql = @"
CREATE DATABASE IF NOT EXISTS project_management CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'project_app'@'127.0.0.1' IDENTIFIED BY '$appPassword';
ALTER USER 'project_app'@'127.0.0.1' IDENTIFIED BY '$appPassword';
GRANT ALL PRIVILEGES ON project_management.* TO 'project_app'@'127.0.0.1';
FLUSH PRIVILEGES;
"@

    $provisioningSql | & $mysqlPath --protocol=TCP -h 127.0.0.1 -P 3306 -uroot
    if ($LASTEXITCODE -ne 0) {
        throw "MySQL database and application-user provisioning failed with exit code $LASTEXITCODE."
    }
}
finally {
    try {
        $provisioningSql = ''
        $rootPassword = ''
        $credential = $null
        if (($null -ne $secureRootPassword) -and
            ($secureRootPassword -is [System.IDisposable])) {
            $secureRootPassword.Dispose()
        }
        $secureRootPassword = $null
    }
    finally {
        Restore-EnvironmentVariableState -State $mysqlPwdState
    }
}

$appDsn = "project_app:${appPassword}@tcp(127.0.0.1:3306)/project_management?parseTime=true&charset=utf8mb4&loc=Local"
$databaseDsnState = Get-EnvironmentVariableState -Name 'DATABASE_DSN'
$mySqlClientState = Get-EnvironmentVariableState -Name 'MYSQL_CLIENT'
$requireDatabaseState = Get-EnvironmentVariableState -Name 'REQUIRE_DATABASE'
$locationPushed = $false

try {
    $env:DATABASE_DSN = $appDsn
    $env:MYSQL_CLIENT = $mysqlPath
    $env:REQUIRE_DATABASE = 'true'
    Push-Location -LiteralPath $backendPath
    $locationPushed = $true

    & go run ./cmd/migrate
    $migrationExitCode = $LASTEXITCODE
    if ($migrationExitCode -ne 0) {
        throw "Database migration failed with exit code $migrationExitCode. The .env file was not written."
    }
}
finally {
    try {
        if ($locationPushed) {
            Pop-Location
        }
    }
    finally {
        Restore-EnvironmentVariableState -State $databaseDsnState
        Restore-EnvironmentVariableState -State $mySqlClientState
        Restore-EnvironmentVariableState -State $requireDatabaseState
    }
}

$tokenSecret = New-AlphanumericSecret -Length 64
$envContent = @(
    'APP_ENV=development',
    'REQUIRE_DATABASE=true',
    "DATABASE_DSN=$appDsn",
    "MYSQL_CLIENT=$mysqlPath",
    "TOKEN_SECRET=$tokenSecret",
    'BACKEND_ADDR=:8080',
    'AI_SERVICE_URL=http://127.0.0.1:8090',
    'UPLOAD_DIR=.cache/uploads'
)

Write-EnvironmentFileAtomically -Path $envPath -Content $envContent

$appPassword = ''
$appDsn = ''
$tokenSecret = ''
$envContent = $null

Write-Host ''
Write-Host 'Local MySQL setup completed successfully.'
Write-Host "Service: $serviceName (Automatic, Running)"
Write-Host 'Database: project_management'
Write-Host "Application user: project_app@127.0.0.1"
Write-Host "Environment file: $envPath"
Write-Host 'No passwords were displayed.'
