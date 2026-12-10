$ErrorActionPreference = 'Stop'

$setupPath = Join-Path $PSScriptRoot 'setup-local-mysql.ps1'
$helperModulePath = Join-Path $PSScriptRoot 'setup-local-mysql.helpers.psm1'
$projectRoot = Split-Path -Parent $PSScriptRoot
$envExamplePath = Join-Path $projectRoot '.env.example'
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

Invoke-Check 'setup helper module exists' {
    if (-not (Test-Path -LiteralPath $helperModulePath -PathType Leaf)) {
        throw "Expected setup helper module was not found: $helperModulePath"
    }
}

if (Test-Path -LiteralPath $helperModulePath -PathType Leaf) {
    Remove-Module 'setup-local-mysql.helpers' -ErrorAction SilentlyContinue
    Import-Module -Name $helperModulePath -Force -ErrorAction Stop

    $defaultServiceName = 'ProjectManagementMySQL'
    $expectedMysqldPath = 'D:\MySQL\bin\mysqld.exe'
    $expectedMyIniPath = 'D:\MySQL\my.ini'
    $matchingImagePath = '"D:\MySQL\bin\mysqld.exe" --defaults-file="D:\MySQL\my.ini" MySQL80'

    Invoke-Check 'service selection reuses one matching existing service' {
        $candidates = @(
            [pscustomobject]@{ Name = 'Unrelated'; ImagePath = 'C:\Other\server.exe' },
            [pscustomobject]@{ Name = 'MySQL80'; ImagePath = $matchingImagePath }
        )

        $selected = Select-MySqlServiceName `
            -Candidates $candidates `
            -DefaultServiceName $defaultServiceName `
            -MysqldPath $expectedMysqldPath `
            -MyIniPath $expectedMyIniPath

        if ($selected -cne 'MySQL80') {
            throw "Expected MySQL80, received: $selected"
        }
    }

    Invoke-Check 'service selection returns the default when no service matches' {
        $selected = Select-MySqlServiceName `
            -Candidates @() `
            -DefaultServiceName $defaultServiceName `
            -MysqldPath $expectedMysqldPath `
            -MyIniPath $expectedMyIniPath

        if ($selected -cne $defaultServiceName) {
            throw "Expected $defaultServiceName, received: $selected"
        }
    }

    Invoke-Check 'service selection rejects multiple matching services' {
        $candidates = @(
            [pscustomobject]@{ Name = 'MySQL80'; ImagePath = $matchingImagePath },
            [pscustomobject]@{ Name = 'MySQLBackup'; ImagePath = $matchingImagePath }
        )
        $threw = $false

        try {
            [void](Select-MySqlServiceName `
                -Candidates $candidates `
                -DefaultServiceName $defaultServiceName `
                -MysqldPath $expectedMysqldPath `
                -MyIniPath $expectedMyIniPath)
        }
        catch {
            $threw = $true
        }

        if (-not $threw) {
            throw 'Expected multiple matching MySQL services to be rejected.'
        }
    }

    Invoke-Check 'service selection rejects a mismatched fixed-name service' {
        $candidates = @(
            [pscustomobject]@{
                Name = $defaultServiceName
                ImagePath = '"C:\Other\mysqld.exe" --defaults-file="C:\Other\my.ini" ProjectManagementMySQL'
            }
        )
        $threw = $false

        try {
            [void](Select-MySqlServiceName `
                -Candidates $candidates `
                -DefaultServiceName $defaultServiceName `
                -MysqldPath $expectedMysqldPath `
                -MyIniPath $expectedMyIniPath)
        }
        catch {
            $threw = $true
        }

        if (-not $threw) {
            throw 'Expected a mismatched fixed-name service to be rejected.'
        }
    }

    Invoke-Check 'service selection rejects a fixed-name mismatch beside one exact match' {
        $candidates = @(
            [pscustomobject]@{ Name = 'MySQL80'; ImagePath = $matchingImagePath },
            [pscustomobject]@{
                Name = $defaultServiceName
                ImagePath = '"C:\Other\mysqld.exe" --defaults-file="C:\Other\my.ini" ProjectManagementMySQL'
            }
        )
        $threw = $false

        try {
            [void](Select-MySqlServiceName `
                -Candidates $candidates `
                -DefaultServiceName $defaultServiceName `
                -MysqldPath $expectedMysqldPath `
                -MyIniPath $expectedMyIniPath)
        }
        catch {
            $threw = $true
        }

        if (-not $threw) {
            throw 'Expected a mismatched fixed-name service to block reuse of another exact match.'
        }
    }

    Invoke-Check 'service selection rejects the target mysqld without defaults-file' {
        $candidates = @(
            [pscustomobject]@{
                Name = 'LegacyMySQL'
                ImagePath = '"D:\MySQL\bin\mysqld.exe" LegacyMySQL'
            }
        )
        $threw = $false

        try {
            [void](Select-MySqlServiceName `
                -Candidates $candidates `
                -DefaultServiceName $defaultServiceName `
                -MysqldPath $expectedMysqldPath `
                -MyIniPath $expectedMyIniPath)
        }
        catch {
            $threw = $true
        }

        if (-not $threw) {
            throw 'Expected a service using the target mysqld without defaults-file to be rejected.'
        }
    }

    Invoke-Check 'service selection rejects one exact match beside a conflicting target mysqld' {
        $candidates = @(
            [pscustomobject]@{ Name = 'MySQL80'; ImagePath = $matchingImagePath },
            [pscustomobject]@{
                Name = 'ConflictingMySQL'
                ImagePath = '"D:\MySQL\bin\mysqld.exe" --defaults-file="D:\Other\my.ini" ConflictingMySQL'
            }
        )
        $threw = $false

        try {
            [void](Select-MySqlServiceName `
                -Candidates $candidates `
                -DefaultServiceName $defaultServiceName `
                -MysqldPath $expectedMysqldPath `
                -MyIniPath $expectedMyIniPath)
        }
        catch {
            $threw = $true
        }

        if (-not $threw) {
            throw 'Expected a conflicting target-mysqld service to block exact-match reuse.'
        }
    }

    Invoke-Check 'service selection rejects duplicate conflicting defaults-file arguments' {
        $candidates = @(
            [pscustomobject]@{
                Name = 'MySQL80'
                ImagePath = '"D:\MySQL\bin\mysqld.exe" --defaults-file="D:\MySQL\my.ini" --defaults-file="D:\Other\my.ini" MySQL80'
            }
        )
        $threw = $false

        try {
            [void](Select-MySqlServiceName `
                -Candidates $candidates `
                -DefaultServiceName $defaultServiceName `
                -MysqldPath $expectedMysqldPath `
                -MyIniPath $expectedMyIniPath)
        }
        catch {
            $threw = $true
        }

        if (-not $threw) {
            throw 'Expected duplicate conflicting defaults-file arguments to be rejected.'
        }
    }

    Invoke-Check 'service selection ignores candidates without ImagePath' {
        $selected = Select-MySqlServiceName `
            -Candidates @([pscustomobject]@{ Name = 'NoImagePath' }) `
            -DefaultServiceName $defaultServiceName `
            -MysqldPath $expectedMysqldPath `
            -MyIniPath $expectedMyIniPath

        if ($selected -cne $defaultServiceName) {
            throw "Expected $defaultServiceName, received: $selected"
        }
    }

    Invoke-Check 'registry service discovery tolerates entries without ImagePath' {
        & (Get-Module setup-local-mysql.helpers) {
            # Real registry contents do not guarantee missing properties exist.
            # These doubles cover them without querying the host's services.
            function Get-ChildItem {
                param($LiteralPath, $ErrorAction)
                foreach ($name in @('Complete', 'NoImagePath', 'Unreadable')) {
                    [pscustomobject]@{ PSPath = $name; PSChildName = $name }
                }
            }
            function Get-ItemProperty {
                param($LiteralPath, $ErrorAction)
                if ($LiteralPath -eq 'Complete') { return [pscustomobject]@{ ImagePath = 'test-server.exe' } }
                if ($LiteralPath -eq 'NoImagePath') { return [pscustomobject]@{ Other = 'value' } }
                return $null
            }
            try {
                $registryCandidates = @(Get-MySqlServiceCandidates)
                if ($registryCandidates.Count -ne 3) { throw 'Service candidates were lost.' }
                if ($registryCandidates[0].Name -ne 'Complete' -or $registryCandidates[0].ImagePath -ne 'test-server.exe') {
                    throw 'An existing ImagePath was lost.'
                }
                foreach ($candidate in $registryCandidates[1..2]) {
                    if ($null -eq $candidate.PSObject.Properties['ImagePath'] -or $candidate.ImagePath -cne '') {
                        throw 'Missing registry ImagePath must become an empty value.'
                    }
                }
            } finally {
                Remove-Item Function:Get-ChildItem
                Remove-Item Function:Get-ItemProperty
            }
        }
    }

    Invoke-Check 'existing .env parser reuses a valid 32-character app password' {
        $testDirectory = Join-Path `
            ([System.IO.Path]::GetTempPath()) `
            ("setup-mysql-env-valid-$([guid]::NewGuid().ToString('N'))")
        [void][System.IO.Directory]::CreateDirectory($testDirectory)
        $testEnvPath = Join-Path $testDirectory '.env'
        $expectedPassword = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6'

        try {
            Set-Content -LiteralPath $testEnvPath -Encoding UTF8 -Value @(
                'APP_ENV=development',
                "DATABASE_DSN=project_app:${expectedPassword}@tcp(127.0.0.1:3306)/project_management?parseTime=true&charset=utf8mb4&loc=Local"
            )
            $parsedPassword = Get-AppPasswordFromEnvFile -Path $testEnvPath

            if ($parsedPassword -cne $expectedPassword) {
                throw 'The existing application password was not reused exactly.'
            }
        }
        finally {
            if ([System.IO.Directory]::Exists($testDirectory)) {
                [System.IO.Directory]::Delete($testDirectory, $true)
            }
        }
    }

    Invoke-Check 'existing .env parser rejects an invalid application DSN' {
        $testDirectory = Join-Path `
            ([System.IO.Path]::GetTempPath()) `
            ("setup-mysql-env-invalid-$([guid]::NewGuid().ToString('N'))")
        [void][System.IO.Directory]::CreateDirectory($testDirectory)
        $testEnvPath = Join-Path $testDirectory '.env'
        $threw = $false

        try {
            Set-Content -LiteralPath $testEnvPath -Encoding UTF8 -Value `
                'DATABASE_DSN=project_app=short@tcp(127.0.0.1:3306)/project_management?parseTime=true&charset=utf8mb4&loc=Local'
            try {
                [void](Get-AppPasswordFromEnvFile -Path $testEnvPath)
            }
            catch {
                $threw = $true
            }

            if (-not $threw) {
                throw 'Expected an invalid application DSN to be rejected.'
            }
        }
        finally {
            if ([System.IO.Directory]::Exists($testDirectory)) {
                [System.IO.Directory]::Delete($testDirectory, $true)
            }
        }
    }

    Invoke-Check 'environment restoration reinstates a previous process value' {
        $variableName = "PROJECT_MANAGEMENT_MYSQL_TEST_$([guid]::NewGuid().ToString('N'))"

        try {
            [System.Environment]::SetEnvironmentVariable(
                $variableName,
                'original-value',
                [System.EnvironmentVariableTarget]::Process
            )
            $state = Get-EnvironmentVariableState -Name $variableName
            [System.Environment]::SetEnvironmentVariable(
                $variableName,
                'temporary-value',
                [System.EnvironmentVariableTarget]::Process
            )
            Restore-EnvironmentVariableState -State $state
            $restoredValue = [System.Environment]::GetEnvironmentVariable(
                $variableName,
                [System.EnvironmentVariableTarget]::Process
            )

            if ($restoredValue -cne 'original-value') {
                throw 'The previous process environment value was not restored.'
            }
        }
        finally {
            [System.Environment]::SetEnvironmentVariable(
                $variableName,
                [NullString]::Value,
                [System.EnvironmentVariableTarget]::Process
            )
        }
    }

    Invoke-Check 'environment restoration removes a value that was originally absent' {
        $variableName = "PROJECT_MANAGEMENT_MYSQL_TEST_$([guid]::NewGuid().ToString('N'))"

        try {
            [System.Environment]::SetEnvironmentVariable(
                $variableName,
                [NullString]::Value,
                [System.EnvironmentVariableTarget]::Process
            )
            $state = Get-EnvironmentVariableState -Name $variableName
            if ($state.Existed) { throw 'The fixture variable must start absent.' }
            [System.Environment]::SetEnvironmentVariable(
                $variableName,
                'temporary-value',
                [System.EnvironmentVariableTarget]::Process
            )
            Restore-EnvironmentVariableState -State $state

            if (Test-Path -LiteralPath "Env:$variableName") {
                throw 'An originally absent process environment value was not removed.'
            }
        }
        finally {
            [System.Environment]::SetEnvironmentVariable(
                $variableName,
                [NullString]::Value,
                [System.EnvironmentVariableTarget]::Process
            )
        }
    }

    Invoke-Check 'environment restoration preserves an existing empty value when supported' {
        $variableName = "PROJECT_MANAGEMENT_MYSQL_TEST_$([guid]::NewGuid().ToString('N'))"
        try {
            [Environment]::SetEnvironmentVariable($variableName, '', 'Process')
            # Windows PowerShell 5.1 cannot represent an empty environment value;
            # modern PowerShell can, and it must stay distinct from absence.
            $emptyValueExists = Test-Path -LiteralPath "Env:$variableName"
            $state = Get-EnvironmentVariableState -Name $variableName
            if ($state.Existed -ne $emptyValueExists) { throw 'The initial empty-value existence was lost.' }
            [Environment]::SetEnvironmentVariable($variableName, 'temporary-value', 'Process')
            Restore-EnvironmentVariableState -State $state
            if ((Test-Path -LiteralPath "Env:$variableName") -ne $emptyValueExists) {
                throw 'An existing empty value was confused with an absent variable.'
            }
            if ($emptyValueExists -and [Environment]::GetEnvironmentVariable($variableName, 'Process') -cne '') {
                throw 'The original empty value was not restored.'
            }
        } finally {
            Remove-Item -LiteralPath "Env:$variableName" -ErrorAction SilentlyContinue
        }
    }

    Invoke-Check 'atomic environment writer replaces an existing file completely' {
        $testDirectory = Join-Path `
            ([System.IO.Path]::GetTempPath()) `
            ("setup-mysql-atomic-success-$([guid]::NewGuid().ToString('N'))")
        [void][System.IO.Directory]::CreateDirectory($testDirectory)
        $targetPath = Join-Path $testDirectory '.env'
        $expectedLines = @('FIRST=new', 'SECOND=value')

        try {
            Set-Content -LiteralPath $targetPath -Encoding UTF8 -Value 'ORIGINAL=value'
            Write-EnvironmentFileAtomically -Path $targetPath -Content $expectedLines
            $actualLines = @(Get-Content -LiteralPath $targetPath)

            if (($actualLines.Count -ne $expectedLines.Count) -or
                (($actualLines -join "`n") -cne ($expectedLines -join "`n"))) {
                throw 'The atomically written environment file did not contain the expected content.'
            }

            if (@(Get-ChildItem -LiteralPath $testDirectory -Filter '*.tmp').Count -ne 0) {
                throw 'The successful atomic write left a temporary file behind.'
            }
        }
        finally {
            if ([System.IO.Directory]::Exists($testDirectory)) {
                [System.IO.Directory]::Delete($testDirectory, $true)
            }
        }
    }

    Invoke-Check 'atomic environment writer preserves the old file when replacement fails' {
        $testDirectory = Join-Path `
            ([System.IO.Path]::GetTempPath()) `
            ("setup-mysql-atomic-failure-$([guid]::NewGuid().ToString('N'))")
        [void][System.IO.Directory]::CreateDirectory($testDirectory)
        $targetPath = Join-Path $testDirectory '.env'
        $lock = $null
        $threw = $false

        try {
            Set-Content -LiteralPath $targetPath -Encoding UTF8 -Value 'ORIGINAL=value'
            $originalContent = Get-Content -Raw -LiteralPath $targetPath
            $lock = [System.IO.File]::Open(
                $targetPath,
                [System.IO.FileMode]::Open,
                [System.IO.FileAccess]::Read,
                [System.IO.FileShare]::None
            )

            try {
                Write-EnvironmentFileAtomically -Path $targetPath -Content @('REPLACEMENT=value')
            }
            catch {
                $threw = $true
            }
            finally {
                $lock.Dispose()
                $lock = $null
            }

            if (-not $threw) {
                throw 'Expected the locked destination replacement to fail.'
            }

            $remainingContent = Get-Content -Raw -LiteralPath $targetPath
            if ($remainingContent -cne $originalContent) {
                throw 'The failed atomic write changed the original environment file.'
            }

            if (@(Get-ChildItem -LiteralPath $testDirectory -Filter '*.tmp').Count -ne 0) {
                throw 'The failed atomic write left a temporary file behind.'
            }
        }
        finally {
            if ($null -ne $lock) {
                $lock.Dispose()
            }
            if ([System.IO.Directory]::Exists($testDirectory)) {
                [System.IO.Directory]::Delete($testDirectory, $true)
            }
        }
    }
}

Invoke-Check '.env.example uses generated-secret placeholders and local-service settings' {
    if (-not (Test-Path -LiteralPath $envExamplePath -PathType Leaf)) {
        throw "Expected example environment file was not found: $envExamplePath"
    }

    $exampleLines = @(Get-Content -LiteralPath $envExamplePath)
    $requiredLines = @(
        'REQUIRE_DATABASE=true',
        'DATABASE_DSN=project_app:replace_with_generated_password@tcp(127.0.0.1:3306)/project_management?parseTime=true&charset=utf8mb4&loc=Local',
        'TOKEN_SECRET=replace_with_generated_token_secret',
        'AI_SERVICE_URL=http://127.0.0.1:8090',
        'UPLOAD_DIR=.cache/uploads'
    )

    foreach ($requiredLine in $requiredLines) {
        if ($exampleLines -cnotcontains $requiredLine) {
            throw ".env.example did not contain: $requiredLine"
        }
    }

    if ($exampleLines -match '^MYSQL_ROOT_PASSWORD=') {
        throw '.env.example must not contain a MySQL root password.'
    }
}

Invoke-Check 'setup script exists' {
    if (-not (Test-Path -LiteralPath $setupPath -PathType Leaf)) {
        throw "Expected setup script was not found: $setupPath"
    }
}

if (Test-Path -LiteralPath $setupPath -PathType Leaf) {
    Invoke-Check 'setup script has valid PowerShell syntax' {
        $tokens = $null
        $parseErrors = $null
        [void][System.Management.Automation.Language.Parser]::ParseFile(
            $setupPath,
            [ref]$tokens,
            [ref]$parseErrors
        )

        if ($parseErrors.Count -gt 0) {
            $messages = ($parseErrors | ForEach-Object { $_.Message }) -join '; '
            throw "PowerShell parser errors: $messages"
        }
    }

    Invoke-Check 'existing .env confirmation happens before database changes' {
        $setupSource = Get-Content -Raw -LiteralPath $setupPath
        $confirmationIndex = $setupSource.IndexOf("Type YES to overwrite it", [System.StringComparison]::Ordinal)
        $alterUserIndex = $setupSource.IndexOf("ALTER USER 'project_app'", [System.StringComparison]::Ordinal)
        $migrationIndex = $setupSource.IndexOf('& go run ./cmd/migrate', [System.StringComparison]::Ordinal)

        if (($confirmationIndex -lt 0) -or ($alterUserIndex -lt 0) -or ($migrationIndex -lt 0)) {
            throw 'Could not find the overwrite confirmation, ALTER USER, and migration commands.'
        }

        if (($confirmationIndex -gt $alterUserIndex) -or ($confirmationIndex -gt $migrationIndex)) {
            throw 'The overwrite confirmation must happen before application-user changes and migrations.'
        }
    }

    Invoke-Check 'formal setup preflight checks backend, Go, and migration before changes' {
        $setupSource = Get-Content -Raw -LiteralPath $setupPath
        $backendCheckIndex = $setupSource.IndexOf(
            "Test-Path -LiteralPath `$backendPath -PathType Container",
            [System.StringComparison]::Ordinal
        )
        $goCheckIndex = $setupSource.IndexOf(
            "Get-Command -Name 'go' -CommandType Application",
            [System.StringComparison]::Ordinal
        )
        $migrationCheckIndex = $setupSource.IndexOf(
            "Test-Path -LiteralPath `$migrationPath -PathType Leaf",
            [System.StringComparison]::Ordinal
        )
        $installIndex = $setupSource.IndexOf('--install', [System.StringComparison]::Ordinal)
        $alterUserIndex = $setupSource.IndexOf("ALTER USER 'project_app'", [System.StringComparison]::Ordinal)

        foreach ($checkIndex in @($backendCheckIndex, $goCheckIndex, $migrationCheckIndex)) {
            if (($checkIndex -lt 0) -or ($checkIndex -gt $installIndex) -or
                ($checkIndex -gt $alterUserIndex)) {
                throw 'Backend, Go, and migration preflight checks must all happen before service or database changes.'
            }
        }
    }

    Invoke-Check 'formal setup reuses a valid existing app password before changes' {
        $setupSource = Get-Content -Raw -LiteralPath $setupPath
        $passwordParseIndex = $setupSource.IndexOf(
            'Get-AppPasswordFromEnvFile -Path $envPath',
            [System.StringComparison]::Ordinal
        )
        $serviceChangeIndex = $setupSource.IndexOf('--install', [System.StringComparison]::Ordinal)
        $alterUserIndex = $setupSource.IndexOf("ALTER USER 'project_app'", [System.StringComparison]::Ordinal)

        if (($passwordParseIndex -lt 0) -or ($passwordParseIndex -gt $serviceChangeIndex) -or
            ($passwordParseIndex -gt $alterUserIndex)) {
            throw 'An existing .env password must be validated and reused before service or database changes.'
        }
    }

    Invoke-Check 'formal setup discovers matching services before installation' {
        $setupSource = Get-Content -Raw -LiteralPath $setupPath
        $candidateDiscoveryIndex = $setupSource.IndexOf(
            'Get-MySqlServiceCandidates',
            [System.StringComparison]::Ordinal
        )
        $serviceSelectionIndex = $setupSource.IndexOf(
            'Select-MySqlServiceName',
            [System.StringComparison]::Ordinal
        )
        $installIndex = $setupSource.IndexOf('--install', [System.StringComparison]::Ordinal)

        if (($candidateDiscoveryIndex -lt 0) -or ($serviceSelectionIndex -lt 0) -or
            ($candidateDiscoveryIndex -gt $installIndex) -or
            ($serviceSelectionIndex -gt $installIndex)) {
            throw 'Service candidate discovery and selection must happen before mysqld --install.'
        }
    }

    Invoke-Check 'formal setup restores the caller MYSQL_PWD state' {
        $setupSource = Get-Content -Raw -LiteralPath $setupPath
        $snapshotIndex = $setupSource.IndexOf(
            "Get-EnvironmentVariableState -Name 'MYSQL_PWD'",
            [System.StringComparison]::Ordinal
        )
        $temporaryValueIndex = $setupSource.IndexOf(
            '$env:MYSQL_PWD = $rootPassword',
            [System.StringComparison]::Ordinal
        )
        $restoreIndex = $setupSource.IndexOf(
            'Restore-EnvironmentVariableState -State $mysqlPwdState',
            [System.StringComparison]::Ordinal
        )

        if (($snapshotIndex -lt 0) -or ($temporaryValueIndex -lt 0) -or
            ($restoreIndex -lt 0) -or ($snapshotIndex -gt $temporaryValueIndex) -or
            ($restoreIndex -lt $temporaryValueIndex)) {
            throw 'MYSQL_PWD must be snapshotted before use and restored afterward.'
        }
    }

    Invoke-Check 'formal setup writes .env through the atomic helper' {
        $setupSource = Get-Content -Raw -LiteralPath $setupPath
        if ($setupSource.IndexOf(
                'Write-EnvironmentFileAtomically -Path $envPath -Content $envContent',
                [System.StringComparison]::Ordinal
            ) -lt 0) {
            throw 'The formal setup did not call the atomic environment-file writer.'
        }

        if ($setupSource.IndexOf(
                'Set-Content -LiteralPath $envPath',
                [System.StringComparison]::Ordinal
            ) -ge 0) {
            throw 'The formal setup still writes .env directly with Set-Content.'
        }
    }

    Invoke-Check 'service startup rechecks for a conflicting mysqld process' {
        $setupSource = Get-Content -Raw -LiteralPath $setupPath
        $processCheckText = "Get-Process -Name 'mysqld'"
        $processChecks = [regex]::Matches(
            $setupSource,
            [regex]::Escape($processCheckText)
        )
        $startServiceIndex = $setupSource.IndexOf(
            'Start-Service -Name $serviceName',
            [System.StringComparison]::Ordinal
        )

        if ($processChecks.Count -lt 2) {
            throw 'Expected a second mysqld conflict check immediately before starting an installed service.'
        }

        if (($startServiceIndex -lt 0) -or
            ($processChecks[$processChecks.Count - 1].Index -gt $startServiceIndex)) {
            throw 'The final mysqld conflict check must happen before Start-Service.'
        }
    }

    Invoke-Check 'ValidateOnly reports all fixed MySQL paths and the service name' {
        $output = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $setupPath -ValidateOnly 2>&1
        $exitCode = $LASTEXITCODE
        $outputText = ($output | Out-String)

        if ($exitCode -ne 0) {
            throw "ValidateOnly exited with code ${exitCode}: $outputText"
        }

        $expectedText = @(
            'D:\MySQL\bin\mysqld.exe',
            'D:\MySQL\bin\mysql.exe',
            'D:\MySQL\my.ini',
            'D:\MySQL\Data',
            'Default service name: ProjectManagementMySQL'
        )

        foreach ($expected in $expectedText) {
            if ($outputText.IndexOf($expected, [System.StringComparison]::OrdinalIgnoreCase) -lt 0) {
                throw "ValidateOnly output did not contain: $expected"
            }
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
Write-Host 'All setup-local-mysql tests passed.'
exit 0
