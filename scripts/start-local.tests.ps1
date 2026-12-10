$ErrorActionPreference = 'Stop'

$startPath = Join-Path $PSScriptRoot 'start-local.ps1'
$helperModulePath = Join-Path $PSScriptRoot 'setup-local-mysql.helpers.psm1'
$failures = New-Object System.Collections.Generic.List[string]

function Invoke-Check {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Name,

        [Parameter(Mandatory = $true)]
        [scriptblock]$Test
    )

    try {
        & $Test
        Write-Host "[PASS] $Name"
    }
    catch {
        $failures.Add("${Name}: $($_.Exception.Message)")
        Write-Host "[FAIL] $Name"
        Write-Host "       $($_.Exception.Message)"
    }
}

function New-TestDirectory {
    $path = Join-Path `
        ([System.IO.Path]::GetTempPath()) `
        ("start-local-test-$([guid]::NewGuid().ToString('N'))")
    [void][System.IO.Directory]::CreateDirectory($path)
    return $path
}

function Write-Utf8BomFile {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Path,

        [Parameter(Mandatory = $true)]
        [AllowEmptyString()]
        [string[]]$Lines
    )

    $encoding = New-Object System.Text.UTF8Encoding -ArgumentList @($true)
    [System.IO.File]::WriteAllText(
        $Path,
        ($Lines -join "`r`n"),
        $encoding
    )
}

function Invoke-StartValidation {
    param(
        [Parameter(Mandatory = $true)]
        [string]$EnvFile
    )

    $previousPreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        $output = @(
            & powershell.exe `
                -NoProfile `
                -ExecutionPolicy Bypass `
                -File $startPath `
                -EnvFile $EnvFile `
                -ValidateOnly 2>&1
        )
        $exitCode = $LASTEXITCODE
    }
    finally {
        $ErrorActionPreference = $previousPreference
    }

    return [pscustomobject]@{
        ExitCode = $exitCode
        Output = ($output | Out-String)
    }
}

function Invoke-BackendHelperScenario {
    param(
        [Parameter(Mandatory = $true)]
        [ValidateSet('Success', 'Exit7', 'Throw')]
        [string]$Mode
    )

    $testDirectory = Join-Path `
        $PSScriptRoot `
        (".start-local-backend-test-$([guid]::NewGuid().ToString('N'))")
    [void][System.IO.Directory]::CreateDirectory($testDirectory)
    $backendPath = Join-Path $testDirectory 'backend'
    $goBinPath = Join-Path $testDirectory 'go-bin'
    $otherPath = Join-Path $testDirectory 'other-bin'
    $goPath = Join-Path $goBinPath 'go.exe'
    $cachePath = Join-Path $testDirectory 'go-cache'
    [void][System.IO.Directory]::CreateDirectory($backendPath)
    [void][System.IO.Directory]::CreateDirectory($goBinPath)
    [void][System.IO.Directory]::CreateDirectory($otherPath)
    [System.IO.File]::WriteAllText($goPath, 'test executable placeholder')
    $resolvedBackendPath = (Resolve-Path -LiteralPath $backendPath).Path

    $environmentName = "START_LOCAL_TEST_$([guid]::NewGuid().ToString('N'))"
    $beforeValue = 'before-helper'
    $duringValue = 'during-helper'
    $beforePath = "$goBinPath;$otherPath;$goBinPath"
    $beforeCache = 'before-cache'
    $callerLocation = (Get-Location).Path
    $valueState = Get-EnvironmentVariableState -Name $environmentName
    $pathState = Get-EnvironmentVariableState -Name 'Path'
    $cacheState = Get-EnvironmentVariableState -Name 'GOCACHE'

    try {
        [System.Environment]::SetEnvironmentVariable(
            $environmentName,
            $beforeValue,
            [System.EnvironmentVariableTarget]::Process
        )
        [System.Environment]::SetEnvironmentVariable(
            'Path',
            $beforePath,
            [System.EnvironmentVariableTarget]::Process
        )
        [System.Environment]::SetEnvironmentVariable(
            'GOCACHE',
            $beforeCache,
            [System.EnvironmentVariableTarget]::Process
        )

        $config = @{}
        $config[$environmentName] = $duringValue
        $runner = {
            $actualValue = [System.Environment]::GetEnvironmentVariable(
                $environmentName,
                [System.EnvironmentVariableTarget]::Process
            )
            if ($actualValue -cne $duringValue) {
                throw 'The injected config value was not visible to the runner.'
            }

            $actualCache = [System.Environment]::GetEnvironmentVariable(
                'GOCACHE',
                [System.EnvironmentVariableTarget]::Process
            )
            if ($actualCache -cne $cachePath) {
                throw 'GOCACHE was not set for the runner.'
            }

            $actualPath = [System.Environment]::GetEnvironmentVariable(
                'Path',
                [System.EnvironmentVariableTarget]::Process
            )
            $pathParts = @($actualPath.Split(';') | Where-Object {
                    -not [string]::IsNullOrWhiteSpace($_)
                })
            if (($pathParts.Count -eq 0) -or
                (-not $pathParts[0].Equals(
                        $goBinPath,
                        [System.StringComparison]::OrdinalIgnoreCase
                    ))) {
                throw 'The fixed Go bin directory was not first on Path.'
            }
            $goBinMatches = @($pathParts | Where-Object {
                    $_.Trim().Equals(
                        $goBinPath,
                        [System.StringComparison]::OrdinalIgnoreCase
                    )
                })
            if ($goBinMatches.Count -ne 1) {
                throw "The fixed Go bin directory appeared $($goBinMatches.Count) times on Path."
            }

            if (-not (Get-Location).Path.Equals(
                    $resolvedBackendPath,
                    [System.StringComparison]::OrdinalIgnoreCase
                )) {
                throw 'The runner was not invoked from the backend directory.'
            }

            if ($Mode -ceq 'Exit7') {
                return 7
            }
            if ($Mode -ceq 'Throw') {
                throw 'injected runner failure'
            }
            return 0
        }.GetNewClosure()

        $caughtMessage = ''
        try {
            Invoke-LocalBackendProcess `
                -Config $config `
                -GoPath $goPath `
                -BackendPath $backendPath `
                -CachePath $cachePath `
                -CommandRunner $runner
        }
        catch {
            $caughtMessage = $_.Exception.Message
        }

        if (($Mode -ceq 'Success') -and (-not [string]::IsNullOrEmpty($caughtMessage))) {
            throw "Successful runner unexpectedly failed: $caughtMessage"
        }
        if (($Mode -ceq 'Exit7') -and
            ($caughtMessage.IndexOf('7', [System.StringComparison]::Ordinal) -lt 0)) {
            throw "Exit code 7 was not reported: $caughtMessage"
        }
        if (($Mode -ceq 'Throw') -and
            ($caughtMessage.IndexOf(
                    'injected runner failure',
                    [System.StringComparison]::Ordinal
                ) -lt 0)) {
            throw "The runner exception was not preserved: $caughtMessage"
        }

        $restoredValue = [System.Environment]::GetEnvironmentVariable(
            $environmentName,
            [System.EnvironmentVariableTarget]::Process
        )
        $restoredPath = [System.Environment]::GetEnvironmentVariable(
            'Path',
            [System.EnvironmentVariableTarget]::Process
        )
        $restoredCache = [System.Environment]::GetEnvironmentVariable(
            'GOCACHE',
            [System.EnvironmentVariableTarget]::Process
        )
        if ($restoredValue -cne $beforeValue) {
            throw 'The config variable was not restored after the runner.'
        }
        if ($restoredPath -cne $beforePath) {
            throw 'Path was not restored exactly after the runner.'
        }
        if ($restoredCache -cne $beforeCache) {
            throw 'GOCACHE was not restored after the runner.'
        }
        if (-not (Get-Location).Path.Equals(
                $callerLocation,
                [System.StringComparison]::OrdinalIgnoreCase
            )) {
            throw 'The caller location was not restored after the runner.'
        }
    }
    finally {
        Set-Location -LiteralPath $callerLocation
        Restore-EnvironmentVariableState -State $valueState
        Restore-EnvironmentVariableState -State $pathState
        Restore-EnvironmentVariableState -State $cacheState
        if ([System.IO.Directory]::Exists($testDirectory)) {
            [System.IO.Directory]::Delete($testDirectory, $true)
        }
    }
}

function New-ValidEnvironmentFile {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Directory,

        [Parameter(Mandatory = $true)]
        [string]$Password
    )

    $envPath = Join-Path $Directory '.env'
    $mysqlClientPath = Join-Path $Directory 'mysql.exe'
    [System.IO.File]::WriteAllText($mysqlClientPath, 'test executable placeholder')
    $dsn = "project_app:${Password}@tcp(127.0.0.1:3306)/project_management?parseTime=true&charset=utf8mb4&loc=Local"

    Write-Utf8BomFile -Path $envPath -Lines @(
        "DATABASE_DSN=$dsn",
        '# UTF-8 BOM test configuration',
        '',
        'REQUIRE_DATABASE=  TrUe  ',
        "MYSQL_CLIENT=$mysqlClientPath",
        'TOKEN_SECRET=test-token-secret',
        'BACKEND_ADDR=:8080'
    )

    return [pscustomobject]@{
        Path = $envPath
        Dsn = $dsn
    }
}

Invoke-Check 'setup helper module exists' {
    if (-not (Test-Path -LiteralPath $helperModulePath -PathType Leaf)) {
        throw "Expected setup helper module was not found: $helperModulePath"
    }
}

if (Test-Path -LiteralPath $helperModulePath -PathType Leaf) {
    Remove-Module 'setup-local-mysql.helpers' -ErrorAction SilentlyContinue
    Import-Module -Name $helperModulePath -Force -ErrorAction Stop

    Invoke-Check 'helper exports the local environment parser' {
        $command = Get-Command `
            -Name 'Read-LocalEnvironmentFile' `
            -CommandType Function `
            -ErrorAction SilentlyContinue
        if ($null -eq $command) {
            throw 'Read-LocalEnvironmentFile was not exported.'
        }
    }

    Invoke-Check 'helper exports the local backend process runner' {
        $command = Get-Command `
            -Name 'Invoke-LocalBackendProcess' `
            -CommandType Function `
            -ErrorAction SilentlyContinue
        if ($null -eq $command) {
            throw 'Invoke-LocalBackendProcess was not exported.'
        }
    }

    if ($null -ne (Get-Command `
            -Name 'Invoke-LocalBackendProcess' `
            -CommandType Function `
            -ErrorAction SilentlyContinue)) {
        Invoke-Check 'backend helper applies config path cache and location then restores them' {
            Invoke-BackendHelperScenario -Mode Success
        }

        Invoke-Check 'backend helper reports exit code 7 and still restores process state' {
            Invoke-BackendHelperScenario -Mode Exit7
        }

        Invoke-Check 'backend helper restores process state when the runner throws' {
            Invoke-BackendHelperScenario -Mode Throw
        }

        Invoke-Check 'backend helper default runner uses the fixed GoPath' {
            $helperSource = Get-Content -Raw -LiteralPath $helperModulePath
            if ($helperSource.IndexOf(
                    '& $GoPath build -o $executablePath ./cmd/server',
                    [System.StringComparison]::Ordinal
                ) -lt 0) {
                throw 'The default backend runner did not invoke the fixed GoPath.'
            }
        }
    }

    if ($null -ne (Get-Command `
            -Name 'Read-LocalEnvironmentFile' `
            -CommandType Function `
            -ErrorAction SilentlyContinue)) {
        Invoke-Check 'environment parser handles BOM comments blanks and first equals only' {
            $testDirectory = New-TestDirectory
            $envPath = Join-Path $testDirectory '.env'
            $expectedDsn = 'project_app:secret@tcp(127.0.0.1:3306)/project_management?parseTime=true&charset=utf8mb4&loc=Local'

            try {
                Write-Utf8BomFile -Path $envPath -Lines @(
                    '# comment',
                    '   ',
                    "  DATABASE_DSN = $expectedDsn  ",
                    'TOKEN_SECRET=value=with=equals&and=ampersands'
                )

                $values = Read-LocalEnvironmentFile -Path $envPath
                if ($values.Count -ne 2) {
                    throw "Expected 2 values, received: $($values.Count)"
                }
                if ($values['DATABASE_DSN'] -cne $expectedDsn) {
                    throw 'DATABASE_DSN was not preserved after its first equals sign.'
                }
                if ($values['TOKEN_SECRET'] -cne 'value=with=equals&and=ampersands') {
                    throw 'The parser did not preserve equals signs and ampersands in a value.'
                }
            }
            finally {
                if ([System.IO.Directory]::Exists($testDirectory)) {
                    [System.IO.Directory]::Delete($testDirectory, $true)
                }
            }
        }

        Invoke-Check 'environment parser rejects a missing file clearly' {
            $missingPath = Join-Path (New-TestDirectory) 'missing.env'
            $testDirectory = Split-Path -Parent $missingPath
            $message = ''

            try {
                try {
                    [void](Read-LocalEnvironmentFile -Path $missingPath)
                }
                catch {
                    $message = $_.Exception.Message
                }

                if ($message.IndexOf(
                        'Local environment file was not found',
                        [System.StringComparison]::OrdinalIgnoreCase
                    ) -lt 0) {
                    throw "Expected a clear missing-file error, received: $message"
                }
            }
            finally {
                if ([System.IO.Directory]::Exists($testDirectory)) {
                    [System.IO.Directory]::Delete($testDirectory, $true)
                }
            }
        }

        Invoke-Check 'environment parser rejects duplicate keys' {
            $testDirectory = New-TestDirectory
            $envPath = Join-Path $testDirectory '.env'
            $message = ''

            try {
                Write-Utf8BomFile -Path $envPath -Lines @(
                    'TOKEN_SECRET=first',
                    'token_secret=second'
                )
                try {
                    [void](Read-LocalEnvironmentFile -Path $envPath)
                }
                catch {
                    $message = $_.Exception.Message
                }

                if ($message.IndexOf(
                        'Duplicate environment variable key',
                        [System.StringComparison]::OrdinalIgnoreCase
                    ) -lt 0) {
                    throw "Expected a duplicate-key error, received: $message"
                }
            }
            finally {
                if ([System.IO.Directory]::Exists($testDirectory)) {
                    [System.IO.Directory]::Delete($testDirectory, $true)
                }
            }
        }

        Invoke-Check 'environment parser rejects an invalid line' {
            $testDirectory = New-TestDirectory
            $envPath = Join-Path $testDirectory '.env'
            $message = ''

            try {
                Write-Utf8BomFile -Path $envPath -Lines @('NOT A VALID ENV LINE')
                try {
                    [void](Read-LocalEnvironmentFile -Path $envPath)
                }
                catch {
                    $message = $_.Exception.Message
                }

                if ($message.IndexOf(
                        'Invalid environment file line',
                        [System.StringComparison]::OrdinalIgnoreCase
                    ) -lt 0) {
                    throw "Expected an invalid-line error, received: $message"
                }
            }
            finally {
                if ([System.IO.Directory]::Exists($testDirectory)) {
                    [System.IO.Directory]::Delete($testDirectory, $true)
                }
            }
        }

        Invoke-Check 'environment parser rejects an invalid variable name' {
            $testDirectory = New-TestDirectory
            $envPath = Join-Path $testDirectory '.env'
            $message = ''

            try {
                Write-Utf8BomFile -Path $envPath -Lines @('9INVALID=value')
                try {
                    [void](Read-LocalEnvironmentFile -Path $envPath)
                }
                catch {
                    $message = $_.Exception.Message
                }

                if ($message.IndexOf(
                        'Invalid environment variable key',
                        [System.StringComparison]::OrdinalIgnoreCase
                    ) -lt 0) {
                    throw "Expected an invalid-key error, received: $message"
                }
            }
            finally {
                if ([System.IO.Directory]::Exists($testDirectory)) {
                    [System.IO.Directory]::Delete($testDirectory, $true)
                }
            }
        }
    }
}

Invoke-Check 'start script exists' {
    if (-not (Test-Path -LiteralPath $startPath -PathType Leaf)) {
        throw "Expected start script was not found: $startPath"
    }
}

if (Test-Path -LiteralPath $startPath -PathType Leaf) {
    Invoke-Check 'start script has valid PowerShell syntax' {
        $tokens = $null
        $parseErrors = $null
        [void][System.Management.Automation.Language.Parser]::ParseFile(
            $startPath,
            [ref]$tokens,
            [ref]$parseErrors
        )

        if ($parseErrors.Count -gt 0) {
            $messages = ($parseErrors | ForEach-Object { $_.Message }) -join '; '
            throw "PowerShell parser errors: $messages"
        }
    }

    Invoke-Check 'default EnvFile resolves to the project-root .env on PowerShell 5.1' {
        $testDirectory = New-TestDirectory
        $testScriptsPath = Join-Path $testDirectory 'scripts'
        [void][System.IO.Directory]::CreateDirectory($testScriptsPath)
        $copiedStartPath = Join-Path $testScriptsPath 'start-local.ps1'

        try {
            Copy-Item -LiteralPath $startPath -Destination $copiedStartPath
            Copy-Item `
                -LiteralPath $helperModulePath `
                -Destination (Join-Path $testScriptsPath 'setup-local-mysql.helpers.psm1')

            $caughtMessage = ''
            try {
                & $copiedStartPath -ValidateOnly
            }
            catch {
                $caughtMessage = $_.Exception.Message
            }

            if ([string]::IsNullOrEmpty($caughtMessage)) {
                throw 'Default EnvFile unexpectedly succeeded without a project-root .env.'
            }
            if ($caughtMessage.IndexOf(
                    'Local environment file was not found',
                    [System.StringComparison]::OrdinalIgnoreCase
                ) -lt 0) {
                throw "Default EnvFile did not resolve to the project-root .env: $caughtMessage"
            }
            $expectedEnvPath = Join-Path $testDirectory '.env'
            if ($caughtMessage.IndexOf(
                    $expectedEnvPath,
                    [System.StringComparison]::OrdinalIgnoreCase
                ) -lt 0) {
                throw "Default EnvFile error did not contain the exact path ${expectedEnvPath}: $caughtMessage"
            }
        }
        finally {
            if ([System.IO.Directory]::Exists($testDirectory)) {
                [System.IO.Directory]::Delete($testDirectory, $true)
            }
        }
    }

    Invoke-Check 'ValidateOnly rejects a missing local configuration file' {
        $testDirectory = New-TestDirectory
        $missingPath = Join-Path $testDirectory 'missing.env'

        try {
            $result = Invoke-StartValidation -EnvFile $missingPath
            if ($result.ExitCode -eq 0) {
                throw 'ValidateOnly unexpectedly succeeded for a missing .env file.'
            }
            if ($result.Output.IndexOf(
                    'Local environment file was not found',
                    [System.StringComparison]::OrdinalIgnoreCase
                ) -lt 0) {
                throw "ValidateOnly did not report missing local configuration: $($result.Output)"
            }
            if ($result.Output.IndexOf(
                    'scripts\setup-local-mysql.ps1',
                    [System.StringComparison]::OrdinalIgnoreCase
                ) -lt 0) {
                throw "ValidateOnly did not direct the user to setup-local-mysql.ps1: $($result.Output)"
            }
        }
        finally {
            if ([System.IO.Directory]::Exists($testDirectory)) {
                [System.IO.Directory]::Delete($testDirectory, $true)
            }
        }
    }

    Invoke-Check 'ValidateOnly accepts a complete UTF-8 BOM configuration without leaking secrets' {
        $testDirectory = New-TestDirectory
        $password = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6'

        try {
            $environment = New-ValidEnvironmentFile `
                -Directory $testDirectory `
                -Password $password
            $result = Invoke-StartValidation -EnvFile $environment.Path

            if ($result.ExitCode -ne 0) {
                throw "ValidateOnly exited with code $($result.ExitCode): $($result.Output)"
            }
            if ($result.Output.IndexOf(
                    'validation succeeded',
                    [System.StringComparison]::OrdinalIgnoreCase
                ) -lt 0) {
                throw "ValidateOnly did not print its success summary: $($result.Output)"
            }
            if ($result.Output.IndexOf(
                    $password,
                    [System.StringComparison]::Ordinal
                ) -ge 0) {
                throw 'ValidateOnly output exposed the application password.'
            }
            if ($result.Output.IndexOf(
                    $environment.Dsn,
                    [System.StringComparison]::Ordinal
                ) -ge 0) {
                throw 'ValidateOnly output exposed the complete DATABASE_DSN.'
            }
        }
        finally {
            if ([System.IO.Directory]::Exists($testDirectory)) {
                [System.IO.Directory]::Delete($testDirectory, $true)
            }
        }
    }

    Invoke-Check 'ValidateOnly rejects a missing DATABASE_DSN with setup guidance' {
        $testDirectory = New-TestDirectory
        $password = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6'

        try {
            $environment = New-ValidEnvironmentFile `
                -Directory $testDirectory `
                -Password $password
            $lines = @(
                Get-Content -LiteralPath $environment.Path -Encoding UTF8 |
                    Where-Object { -not $_.StartsWith('DATABASE_DSN=') }
            )
            Write-Utf8BomFile -Path $environment.Path -Lines $lines

            $result = Invoke-StartValidation -EnvFile $environment.Path
            if ($result.ExitCode -eq 0) {
                throw 'ValidateOnly unexpectedly accepted a missing DATABASE_DSN.'
            }
            foreach ($expectedText in @('DATABASE_DSN', 'scripts\setup-local-mysql.ps1')) {
                if ($result.Output.IndexOf(
                        $expectedText,
                        [System.StringComparison]::OrdinalIgnoreCase
                    ) -lt 0) {
                    throw "ValidateOnly did not report '$expectedText': $($result.Output)"
                }
            }
        }
        finally {
            if ([System.IO.Directory]::Exists($testDirectory)) {
                [System.IO.Directory]::Delete($testDirectory, $true)
            }
        }
    }

    Invoke-Check 'ValidateOnly rejects a missing REQUIRE_DATABASE setting' {
        $testDirectory = New-TestDirectory
        $password = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6'

        try {
            $environment = New-ValidEnvironmentFile `
                -Directory $testDirectory `
                -Password $password
            $lines = @(
                Get-Content -LiteralPath $environment.Path -Encoding UTF8 |
                    Where-Object { -not $_.StartsWith('REQUIRE_DATABASE=') }
            )
            Write-Utf8BomFile -Path $environment.Path -Lines $lines

            $result = Invoke-StartValidation -EnvFile $environment.Path
            if ($result.ExitCode -eq 0) {
                throw 'ValidateOnly unexpectedly accepted a missing REQUIRE_DATABASE setting.'
            }
            if ($result.Output.IndexOf(
                    'REQUIRE_DATABASE is required and must be true',
                    [System.StringComparison]::OrdinalIgnoreCase
                ) -lt 0) {
                throw "ValidateOnly did not explain the REQUIRE_DATABASE failure: $($result.Output)"
            }
            if ($result.Output.IndexOf(
                    'scripts\setup-local-mysql.ps1',
                    [System.StringComparison]::OrdinalIgnoreCase
                ) -lt 0) {
                throw "ValidateOnly did not direct the user to setup-local-mysql.ps1: $($result.Output)"
            }
        }
        finally {
            if ([System.IO.Directory]::Exists($testDirectory)) {
                [System.IO.Directory]::Delete($testDirectory, $true)
            }
        }
    }

    Invoke-Check 'ValidateOnly rejects a non-true REQUIRE_DATABASE setting' {
        $testDirectory = New-TestDirectory
        $password = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6'

        try {
            $environment = New-ValidEnvironmentFile `
                -Directory $testDirectory `
                -Password $password
            $lines = @(
                Get-Content -LiteralPath $environment.Path -Encoding UTF8 |
                    ForEach-Object {
                        if ($_.StartsWith('REQUIRE_DATABASE=')) {
                            'REQUIRE_DATABASE=false'
                        }
                        else {
                            $_
                        }
                    }
            )
            Write-Utf8BomFile -Path $environment.Path -Lines $lines

            $result = Invoke-StartValidation -EnvFile $environment.Path
            if ($result.ExitCode -eq 0) {
                throw 'ValidateOnly unexpectedly accepted REQUIRE_DATABASE=false.'
            }
            if ($result.Output.IndexOf(
                    'REQUIRE_DATABASE is required and must be true',
                    [System.StringComparison]::OrdinalIgnoreCase
                ) -lt 0) {
                throw "ValidateOnly did not explain the REQUIRE_DATABASE failure: $($result.Output)"
            }
            if ($result.Output.IndexOf(
                    'scripts\setup-local-mysql.ps1',
                    [System.StringComparison]::OrdinalIgnoreCase
                ) -lt 0) {
                throw "ValidateOnly did not direct the user to setup-local-mysql.ps1: $($result.Output)"
            }
        }
        finally {
            if ([System.IO.Directory]::Exists($testDirectory)) {
                [System.IO.Directory]::Delete($testDirectory, $true)
            }
        }
    }

    Invoke-Check 'ValidateOnly rejects duplicate keys' {
        $testDirectory = New-TestDirectory
        $envPath = Join-Path $testDirectory '.env'

        try {
            Write-Utf8BomFile -Path $envPath -Lines @(
                'REQUIRE_DATABASE=true',
                'REQUIRE_DATABASE=true'
            )
            $result = Invoke-StartValidation -EnvFile $envPath

            if ($result.ExitCode -eq 0) {
                throw 'ValidateOnly unexpectedly accepted duplicate keys.'
            }
            if ($result.Output.IndexOf(
                    'Duplicate environment variable key',
                    [System.StringComparison]::OrdinalIgnoreCase
                ) -lt 0) {
                throw "ValidateOnly did not report the duplicate key: $($result.Output)"
            }
        }
        finally {
            if ([System.IO.Directory]::Exists($testDirectory)) {
                [System.IO.Directory]::Delete($testDirectory, $true)
            }
        }
    }

    Invoke-Check 'ValidateOnly rejects an invalid environment line' {
        $testDirectory = New-TestDirectory
        $envPath = Join-Path $testDirectory '.env'

        try {
            Write-Utf8BomFile -Path $envPath -Lines @('NOT A VALID ENV LINE')
            $result = Invoke-StartValidation -EnvFile $envPath

            if ($result.ExitCode -eq 0) {
                throw 'ValidateOnly unexpectedly accepted an invalid environment line.'
            }
            if ($result.Output.IndexOf(
                    'Invalid environment file line',
                    [System.StringComparison]::OrdinalIgnoreCase
                ) -lt 0) {
                throw "ValidateOnly did not report the invalid line: $($result.Output)"
            }
        }
        finally {
            if ([System.IO.Directory]::Exists($testDirectory)) {
                [System.IO.Directory]::Delete($testDirectory, $true)
            }
        }
    }

    Invoke-Check 'formal start wiring selects a running service before the backend helper' {
        $tokens = $null
        $parseErrors = $null
        $ast = [System.Management.Automation.Language.Parser]::ParseFile(
            $startPath,
            [ref]$tokens,
            [ref]$parseErrors
        )
        $commandNames = @($ast.FindAll({
                    param($node)
                    $node -is [System.Management.Automation.Language.CommandAst]
                }, $true) | ForEach-Object { $_.GetCommandName() })
        foreach ($requiredCommand in @(
                'Get-MySqlServiceCandidates',
                'Select-MySqlServiceName',
                'Get-Service',
                'Invoke-LocalBackendProcess'
            )) {
            if ($commandNames -cnotcontains $requiredCommand) {
                throw "The start script did not call $requiredCommand."
            }
        }

        $source = Get-Content -Raw -LiteralPath $startPath
        $candidateIndex = $source.IndexOf('Get-MySqlServiceCandidates', [System.StringComparison]::Ordinal)
        $selectionIndex = $source.IndexOf('Select-MySqlServiceName', [System.StringComparison]::Ordinal)
        $serviceIndex = $source.IndexOf('Get-Service', [System.StringComparison]::Ordinal)
        $backendIndex = $source.IndexOf('Invoke-LocalBackendProcess', [System.StringComparison]::Ordinal)
        if (($candidateIndex -lt 0) -or ($selectionIndex -lt 0) -or
            ($serviceIndex -lt 0) -or ($backendIndex -lt 0) -or
            ($candidateIndex -gt $selectionIndex) -or
            ($selectionIndex -gt $serviceIndex) -or
            ($serviceIndex -gt $backendIndex)) {
            throw 'Service discovery, selection, status check, and backend helper calls were out of order.'
        }
        if ($source.IndexOf(
                '-GoPath $goPath',
                [System.StringComparison]::Ordinal
            ) -lt 0) {
            throw 'The start script did not pass the fixed goPath to the backend helper.'
        }
        if ($source.IndexOf(
                '& go',
                [System.StringComparison]::OrdinalIgnoreCase
            ) -ge 0) {
            throw 'The start script still invoked go through PATH.'
        }
    }
}

if ($failures.Count -gt 0) {
    Write-Host ''
    Write-Host "$($failures.Count) test(s) failed:"
    foreach ($failure in $failures) {
        Write-Host " - $failure"
    }
    exit 1
}

Write-Host ''
Write-Host 'All start-local tests passed.'
exit 0
