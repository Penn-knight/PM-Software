Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

function Test-MySqlExecutableImagePath {
    param(
        [Parameter(Mandatory = $true)]
        [string]$ImagePath,

        [Parameter(Mandatory = $true)]
        [string]$MysqldPath
    )

    $escapedMysqldPath = [regex]::Escape($MysqldPath)
    $executablePattern = '^\s*(?:"' + $escapedMysqldPath + '"|' +
        $escapedMysqldPath + ')(?:\s|$)'

    return [regex]::IsMatch(
        $ImagePath,
        $executablePattern,
        [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
    )
}

function Test-MySqlServiceImagePath {
    param(
        [Parameter(Mandatory = $true)]
        [string]$ImagePath,

        [Parameter(Mandatory = $true)]
        [string]$MysqldPath,

        [Parameter(Mandatory = $true)]
        [string]$MyIniPath
    )

    $options = [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
    if (-not (Test-MySqlExecutableImagePath `
                -ImagePath $ImagePath `
                -MysqldPath $MysqldPath)) {
        return $false
    }

    $defaultsFileOptionPattern = '(?:^|\s)--defaults-file(?==|\s|$)'
    $defaultsFileValuePattern = '(?:^|\s)--defaults-file(?:=|\s+)(?:"([^"]+)"|([^\s"]+))(?=\s|$)'
    $optionMatches = [regex]::Matches($ImagePath, $defaultsFileOptionPattern, $options)
    $valueMatches = [regex]::Matches($ImagePath, $defaultsFileValuePattern, $options)
    if (($optionMatches.Count -ne 1) -or ($valueMatches.Count -ne 1)) {
        return $false
    }

    $configuredPath = if ($valueMatches[0].Groups[1].Success) {
        $valueMatches[0].Groups[1].Value
    }
    else {
        $valueMatches[0].Groups[2].Value
    }

    return $configuredPath.Equals(
        $MyIniPath,
        [System.StringComparison]::OrdinalIgnoreCase
    )
}

function Select-MySqlServiceName {
    param(
        [Parameter(Mandatory = $true)]
        [AllowEmptyCollection()]
        [object[]]$Candidates,

        [Parameter(Mandatory = $true)]
        [string]$DefaultServiceName,

        [Parameter(Mandatory = $true)]
        [string]$MysqldPath,

        [Parameter(Mandatory = $true)]
        [string]$MyIniPath
    )

    $matches = New-Object System.Collections.Generic.List[object]
    $fixedNameCandidates = New-Object System.Collections.Generic.List[object]
    $fixedNameMismatches = New-Object System.Collections.Generic.List[object]
    $conflictingExecutableCandidates = New-Object System.Collections.Generic.List[object]

    foreach ($candidate in $Candidates) {
        if ($null -eq $candidate) {
            continue
        }

        $nameProperty = $candidate.PSObject.Properties['Name']
        $imagePathProperty = $candidate.PSObject.Properties['ImagePath']
        $candidateName = if ($null -ne $nameProperty) {
            [string]$nameProperty.Value
        }
        else {
            ''
        }
        $candidateImagePath = if ($null -ne $imagePathProperty) {
            [string]$imagePathProperty.Value
        }
        else {
            ''
        }
        $isFixedName = $candidateName.Equals(
            $DefaultServiceName,
            [System.StringComparison]::OrdinalIgnoreCase
        )
        if ($isFixedName) {
            $fixedNameCandidates.Add($candidate)
        }

        $usesTargetExecutable = (-not [string]::IsNullOrWhiteSpace($candidateImagePath)) -and
            (Test-MySqlExecutableImagePath `
                -ImagePath $candidateImagePath `
                -MysqldPath $MysqldPath)
        $isExactMatch = $usesTargetExecutable -and
            (Test-MySqlServiceImagePath `
                -ImagePath $candidateImagePath `
                -MysqldPath $MysqldPath `
                -MyIniPath $MyIniPath)

        if ($isFixedName -and (-not $isExactMatch)) {
            $fixedNameMismatches.Add($candidate)
        }

        if ($usesTargetExecutable -and (-not $isExactMatch)) {
            $conflictingExecutableCandidates.Add($candidate)
        }

        if ($isExactMatch) {
            $matches.Add($candidate)
        }
    }

    if ($fixedNameMismatches.Count -gt 0) {
        throw "Service '$DefaultServiceName' already exists but its ImagePath does not use the required mysqld and my.ini paths."
    }

    if ($conflictingExecutableCandidates.Count -gt 0) {
        $conflictingNames = ($conflictingExecutableCandidates | ForEach-Object {
                $nameProperty = $_.PSObject.Properties['Name']
                if ($null -ne $nameProperty) { [string]$nameProperty.Value } else { '<unnamed>' }
            }) -join ', '
        throw "Windows services use the required mysqld executable with a missing or different my.ini path: $conflictingNames"
    }

    if ($matches.Count -gt 1) {
        $matchingNames = ($matches | ForEach-Object { [string]$_.Name }) -join ', '
        throw "Multiple Windows services use the required mysqld and my.ini paths: $matchingNames"
    }

    if ($matches.Count -eq 1) {
        return [string]$matches[0].Name
    }

    return $DefaultServiceName
}

function Get-MySqlServiceCandidates {
    $servicesRegistryPath = 'Registry::HKEY_LOCAL_MACHINE\SYSTEM\CurrentControlSet\Services'
    $candidates = New-Object System.Collections.Generic.List[object]

    foreach ($serviceKey in Get-ChildItem -LiteralPath $servicesRegistryPath -ErrorAction Stop) {
        $properties = Get-ItemProperty -LiteralPath $serviceKey.PSPath -ErrorAction SilentlyContinue
        $imagePathProperty = if ($null -ne $properties) {
            $properties.PSObject.Properties['ImagePath']
        }
        else {
            $null
        }
        $imagePath = if ($null -ne $imagePathProperty) {
            [string]$imagePathProperty.Value
        }
        else {
            ''
        }
        $candidates.Add([pscustomobject]@{
                Name = [string]$serviceKey.PSChildName
                ImagePath = $imagePath
            })
    }

    return $candidates.ToArray()
}

function Read-LocalEnvironmentFile {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Path
    )

    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw "Local environment file was not found: $Path"
    }

    $lines = @([System.IO.File]::ReadAllLines(
            $Path,
            [System.Text.Encoding]::UTF8
        ))
    if ($lines.Count -gt 0) {
        $lines[0] = $lines[0].TrimStart([char]0xFEFF)
    }

    $values = @{}
    for ($lineIndex = 0; $lineIndex -lt $lines.Count; $lineIndex++) {
        $line = $lines[$lineIndex]
        if ([string]::IsNullOrWhiteSpace($line) -or
            $line.TrimStart().StartsWith('#', [System.StringComparison]::Ordinal)) {
            continue
        }

        $separatorIndex = $line.IndexOf('=')
        $lineNumber = $lineIndex + 1
        if ($separatorIndex -lt 0) {
            throw "Invalid environment file line $lineNumber; expected KEY=VALUE."
        }

        $key = $line.Substring(0, $separatorIndex).Trim()
        if (-not [regex]::IsMatch(
                $key,
                '^[A-Za-z_][A-Za-z0-9_]*$',
                [System.Text.RegularExpressions.RegexOptions]::CultureInvariant
            )) {
            throw "Invalid environment variable key on line $lineNumber."
        }
        if ($values.ContainsKey($key)) {
            throw "Duplicate environment variable key on line ${lineNumber}: $key"
        }

        $values[$key] = $line.Substring($separatorIndex + 1).Trim()
    }

    return $values
}

function Get-AppPasswordFromEnvFile {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Path
    )

    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw "The existing environment file was not found: $Path"
    }

    $dsnLines = @(
        Get-Content -LiteralPath $Path |
            Where-Object { $_.StartsWith('DATABASE_DSN=', [System.StringComparison]::Ordinal) }
    )
    if ($dsnLines.Count -ne 1) {
        throw 'The existing .env must contain exactly one DATABASE_DSN entry.'
    }

    $dsnPattern = '^DATABASE_DSN=project_app:([A-Za-z0-9]{32})@tcp\(127\.0\.0\.1:3306\)/project_management\?parseTime=true&charset=utf8mb4&loc=Local$'
    $match = [regex]::Match(
        $dsnLines[0],
        $dsnPattern,
        [System.Text.RegularExpressions.RegexOptions]::CultureInvariant
    )
    if (-not $match.Success) {
        throw 'The existing DATABASE_DSN must use project_app, the local MySQL endpoint, and a 32-character alphanumeric password.'
    }

    return $match.Groups[1].Value
}

function Get-EnvironmentVariableState {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Name
    )

    $environmentPath = "Env:$Name"
    $existed = Test-Path -LiteralPath $environmentPath
    $value = [System.Environment]::GetEnvironmentVariable(
        $Name,
        [System.EnvironmentVariableTarget]::Process
    )

    return [pscustomobject]@{
        Name = $Name
        Existed = $existed
        Value = $value
    }
}

function Restore-EnvironmentVariableState {
    param(
        [Parameter(Mandatory = $true)]
        [psobject]$State
    )

    if (-not [bool]$State.Existed) {
        # Recent PowerShell/.NET versions preserve an empty string when $null
        # is bound to this string API. Remove an absent variable explicitly.
        Remove-Item -LiteralPath "Env:$($State.Name)" -ErrorAction SilentlyContinue
        return
    }
    [System.Environment]::SetEnvironmentVariable(
        [string]$State.Name,
        [string]$State.Value,
        [System.EnvironmentVariableTarget]::Process
    )
}

function Assert-LocalBackendPortAvailable {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Address
    )

    $endpoint = $Address.Trim()
    if ($endpoint.StartsWith(':')) { $endpoint = "localhost$endpoint" }
    $uri = $null
    if (-not [uri]::TryCreate("http://$endpoint", [System.UriKind]::Absolute, [ref]$uri) -or
        $uri.Port -lt 1 -or $uri.Port -gt 65535) {
        throw 'BACKEND_ADDR must be a valid host:port or :port.'
    }
    $port = $uri.Port
    $listeners = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    if (@($listeners | Where-Object { $_.Port -eq $port }).Count -gt 0) {
        $ownerHint = ''
        try {
            $owners = @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction Stop |
                Select-Object -ExpandProperty OwningProcess -Unique)
            if ($owners.Count -gt 0) { $ownerHint = " Listener PID(s): $($owners -join ', ')." }
        } catch { }
        throw "Port $port is already in use.$ownerHint Stop the original backend in its terminal (Ctrl+C), then retry. No existing service was reused or stopped."
    }
}

function Test-LocalBackendAlreadyRunning {
    param(
        [Parameter(Mandatory = $true)][string]$Address
    )

    try {
        Assert-LocalBackendPortAvailable -Address $Address
        return $false
    }
    catch {
        $portError = $_
        if ($_.Exception.Message -notlike 'Port * is already in use.*') { throw }
    }

    $endpoint = $Address.Trim()
    if ($endpoint.StartsWith(':')) { $endpoint = "localhost$endpoint" }
    $uri = [uri]("http://$endpoint")
    $hostName = $uri.Host
    $listenerIP = $null
    if ([System.Net.IPAddress]::TryParse($hostName.Trim('[', ']'), [ref]$listenerIP) -and
        ($listenerIP.Equals([System.Net.IPAddress]::Any) -or $listenerIP.Equals([System.Net.IPAddress]::IPv6Any))) {
        $hostName = 'localhost'
    }
    $healthUri = [System.UriBuilder]::new('http', $hostName, $uri.Port, '/api/v1/health').Uri.AbsoluteUri
    $isProjectBackend = $false
    try {
        $health = Invoke-RestMethod -Uri $healthUri -Method Get -TimeoutSec 5 -ErrorAction Stop
        $isProjectBackend = $health.status -eq 'ok' -and $health.service -eq 'project-management-api'
    } catch { }
    if (-not $isProjectBackend) {
        throw "$($portError.Exception.Message) The listener could not be verified as a healthy project-management-api service."
    }

    # The authenticated folder handler rejects this anonymous GET before project lookup.
    # An older backend dispatches it to the document router's 404 instead.
    $folderUri = [System.UriBuilder]::new('http', $hostName, $uri.Port, '/api/v1/projects/1/documents/folders').Uri.AbsoluteUri
    try {
        [void](Invoke-RestMethod -Uri $folderUri -Method Get -TimeoutSec 5 -ErrorAction Stop)
    }
    catch {
        $response = $_.Exception.PSObject.Properties['Response']
        if ($response -and $response.Value -and [int]$response.Value.StatusCode -eq 404) {
            throw "The running backend on port $($uri.Port) is healthy but lacks the document folders API. To enable folder creation, stop the backend in its original terminal (Ctrl+C), then run scripts\start-local.ps1 to build and start the current version."
        }
    }
    # File routes authenticate before dispatch, so a 401 cannot distinguish
    # an old document service from one that supports Feishu imports.
    try { $feishuImport = $health.capabilities.feishu_document_import }
    catch { $feishuImport = $null } # Older health responses can omit either property.
    if ($feishuImport -isnot [bool] -or -not $feishuImport) {
        throw "The running backend on port $($uri.Port) does not advertise the Feishu document import API. To update it, stop the backend in its original terminal (Ctrl+C), then run scripts\start-local.ps1 to build and start the current version."
    }
    Write-Host "The project backend is already running and healthy at http://${hostName}:$($uri.Port). Feishu document import is available."
    return $true
}

function Invoke-OwnedBackendExecutable {
    param(
        [Parameter(Mandatory = $true)][string]$ExecutablePath,
        [Parameter(Mandatory = $true)][string]$BackendPath,
        [scriptblock]$ProcessFactory
    )

    $process = if ($null -ne $ProcessFactory) { & $ProcessFactory } else { New-Object System.Diagnostics.Process }
    $started = $false
    try {
        $process.StartInfo.FileName = $ExecutablePath
        $process.StartInfo.WorkingDirectory = $BackendPath
        $process.StartInfo.UseShellExecute = $false
        # Inherit this terminal's output and Ctrl+C; do not open a separate window.
        $process.StartInfo.CreateNoWindow = $false
        $started = $process.Start()
        if (-not $started) { throw 'Unable to start the local backend executable.' }
        # A bounded wait lets PowerShell process cancellation and run finally.
        while (-not $process.WaitForExit(250)) { }
        $exitCode = [int]$process.ExitCode
        if ($exitCode -eq -1073741510) { return 0 } # Windows STATUS_CONTROL_C_EXIT
        return $exitCode
    }
    finally {
        try {
            # Only stop the process created by this invocation, never a port owner.
            if ($started -and -not $process.HasExited) {
                $process.Kill()
                [void]$process.WaitForExit(5000)
            }
        } finally { $process.Dispose() }
    }
}

function Invoke-LocalBackendProcess {
    param(
        [Parameter(Mandatory = $true)]
        [hashtable]$Config,

        [Parameter(Mandatory = $true)]
        [string]$GoPath,

        [Parameter(Mandatory = $true)]
        [string]$BackendPath,

        [Parameter(Mandatory = $true)]
        [string]$CachePath,

        [scriptblock]$CommandRunner
    )

    $goBinPath = Split-Path -Parent $GoPath
    if ([string]::IsNullOrWhiteSpace($goBinPath)) {
        throw 'GoPath must include its executable directory.'
    }

    $effectiveRunner = $CommandRunner
    if ($null -eq $effectiveRunner) {
        $effectiveRunner = {
            $executableDirectory = Join-Path (Split-Path -Parent $CachePath) 'local-backend'
            [void][System.IO.Directory]::CreateDirectory($executableDirectory)
            $executablePath = Join-Path $executableDirectory 'pm-server.exe'
            Write-Host 'Building the local backend...'
            & $GoPath build -o $executablePath ./cmd/server | Out-Host
            $buildExitCode = [int]$LASTEXITCODE
            if ($buildExitCode -ne 0) { throw "The local backend build failed with code $buildExitCode." }
            return Invoke-OwnedBackendExecutable -ExecutablePath $executablePath -BackendPath $BackendPath
        }
    }

    $environmentStates = @{}
    foreach ($name in @($Config.Keys) + @('Path', 'GOCACHE', 'GOOS', 'GOARCH')) {
        $environmentName = [string]$name
        if (-not $environmentStates.ContainsKey($environmentName)) {
            $environmentStates[$environmentName] = Get-EnvironmentVariableState `
                -Name $environmentName
        }
    }

    $locationPushed = $false
    try {
        foreach ($name in $Config.Keys) {
            [System.Environment]::SetEnvironmentVariable(
                [string]$name,
                [string]$Config[$name],
                [System.EnvironmentVariableTarget]::Process
            )
        }

        $pathParts = New-Object System.Collections.Generic.List[string]
        $currentPath = [System.Environment]::GetEnvironmentVariable(
            'Path',
            [System.EnvironmentVariableTarget]::Process
        )
        if (-not [string]::IsNullOrWhiteSpace($currentPath)) {
            foreach ($pathPart in $currentPath.Split(';')) {
                if ((-not [string]::IsNullOrWhiteSpace($pathPart)) -and
                    (-not $pathPart.Trim().Equals(
                            $goBinPath,
                            [System.StringComparison]::OrdinalIgnoreCase
                        ))) {
                    $pathParts.Add($pathPart)
                }
            }
        }

        $effectivePath = $goBinPath
        if ($pathParts.Count -gt 0) {
            $effectivePath += ';' + ($pathParts -join ';')
        }
        [System.Environment]::SetEnvironmentVariable(
            'Path',
            $effectivePath,
            [System.EnvironmentVariableTarget]::Process
        )
        [System.Environment]::SetEnvironmentVariable(
            'GOCACHE',
            $CachePath,
            [System.EnvironmentVariableTarget]::Process
        )
        if ([System.Environment]::Is64BitOperatingSystem) {
            if (-not $Config.ContainsKey('GOOS')) {
                [System.Environment]::SetEnvironmentVariable(
                    'GOOS',
                    'windows',
                    [System.EnvironmentVariableTarget]::Process
                )
            }
            if (-not $Config.ContainsKey('GOARCH')) {
                [System.Environment]::SetEnvironmentVariable(
                    'GOARCH',
                    'amd64',
                    [System.EnvironmentVariableTarget]::Process
                )
            }
        }

        Push-Location -LiteralPath $BackendPath
        $locationPushed = $true

        $runnerResult = & $effectiveRunner
        if ($runnerResult -is [array]) {
            throw 'The backend command runner must return one explicit exit code.'
        }
        $runnerExitCode = 0
        if (-not [int]::TryParse(
                [string]$runnerResult,
                [ref]$runnerExitCode
            )) {
            throw 'The backend command runner did not return an explicit exit code.'
        }
        if ($runnerExitCode -eq -1 -and $Config['BACKEND_ADDR']) {
            # A replaced Windows process can report -1. Only accept a verified,
            # compatible replacement on the same port. Never start one here.
            for ($attempt = 0; $attempt -lt 10; $attempt++) {
                Start-Sleep -Milliseconds 500
                try {
                    if (Test-LocalBackendAlreadyRunning -Address $Config['BACKEND_ADDR']) {
                        Write-Host 'The original process exited and its replacement is ready.'
                        return
                    }
                } catch { break }
            }
        }
        if ($runnerExitCode -ne 0) {
            throw "The local backend exited with code $runnerExitCode."
        }
    }
    finally {
        try {
            if ($locationPushed) {
                Pop-Location
            }
        }
        finally {
            foreach ($state in $environmentStates.Values) {
                Restore-EnvironmentVariableState -State $state
            }
        }
    }
}

function Write-EnvironmentFileAtomically {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Path,

        [Parameter(Mandatory = $true)]
        [AllowEmptyCollection()]
        [string[]]$Content
    )

    $fullPath = [System.IO.Path]::GetFullPath($Path)
    $directoryPath = [System.IO.Path]::GetDirectoryName($fullPath)
    if (-not [System.IO.Directory]::Exists($directoryPath)) {
        throw "The environment file directory does not exist: $directoryPath"
    }

    $fileName = [System.IO.Path]::GetFileName($fullPath)
    $operationId = [guid]::NewGuid().ToString('N')
    $temporaryPath = Join-Path `
        $directoryPath `
        (".$fileName.$operationId.tmp")
    $backupPath = Join-Path $directoryPath (".$fileName.$operationId.bak")

    try {
        Set-Content -LiteralPath $temporaryPath -Value $Content -Encoding UTF8
        if ([System.IO.File]::Exists($fullPath)) {
            [System.IO.File]::Replace($temporaryPath, $fullPath, $backupPath)
        }
        else {
            [System.IO.File]::Move($temporaryPath, $fullPath)
        }
    }
    finally {
        if ([System.IO.File]::Exists($temporaryPath)) {
            [System.IO.File]::Delete($temporaryPath)
        }
        if ([System.IO.File]::Exists($backupPath)) {
            [System.IO.File]::Delete($backupPath)
        }
    }
}

Export-ModuleMember -Function @(
    'Get-AppPasswordFromEnvFile',
    'Get-EnvironmentVariableState',
    'Get-MySqlServiceCandidates',
    'Invoke-LocalBackendProcess',
    'Read-LocalEnvironmentFile',
    'Restore-EnvironmentVariableState',
    'Select-MySqlServiceName',
    'Assert-LocalBackendPortAvailable',
    'Test-LocalBackendAlreadyRunning',
    'Write-EnvironmentFileAtomically'
)
