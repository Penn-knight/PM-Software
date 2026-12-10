$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'setup-local-mysql.helpers.psm1') -Force
$module = Get-Module setup-local-mysql.helpers

# Process doubles only: these tests never launch a backend or touch a listening port.
& $module {
    foreach ($scenario in @('Success', 'Failure', 'CtrlC', 'Interrupted', 'StartFailure')) {
        $fake = [pscustomobject]@{
            StartInfo = [System.Diagnostics.ProcessStartInfo]::new()
            Scenario = $scenario
            HasExited = $false
            ExitCode = 0
            Killed = $false
            Disposed = $false
        }
        $fake | Add-Member ScriptMethod Start {
            return $this.Scenario -ne 'StartFailure'
        }
        $fake | Add-Member ScriptMethod WaitForExit {
            param($timeout)
            if ($this.Scenario -eq 'Interrupted' -and -not $this.Killed) { throw 'Simulated cancellation' }
            $this.HasExited = $true
            if ($this.Scenario -eq 'Failure') { $this.ExitCode = 7 }
            if ($this.Scenario -eq 'CtrlC') { $this.ExitCode = -1073741510 }
            return $true
        }
        $fake | Add-Member ScriptMethod Kill { $this.Killed = $true }
        $fake | Add-Member ScriptMethod Dispose { $this.Disposed = $true }
        $caught = $false
        $result = $null
        try {
            $result = Invoke-OwnedBackendExecutable -ExecutablePath 'C:\test\pm-server.exe' `
                -BackendPath 'C:\test' -ProcessFactory { $fake }
        } catch { $caught = $true }
        if ($caught -ne ($scenario -in @('Interrupted', 'StartFailure'))) { throw "Unexpected exception: $scenario" }
        if (-not $fake.Disposed) { throw "Process not disposed: $scenario" }
        if ($fake.Killed -ne ($scenario -eq 'Interrupted')) { throw "Incorrect owned-process cleanup: $scenario" }
        if ($scenario -in @('Success', 'CtrlC') -and $result -ne 0) { throw "Expected successful exit: $scenario" }
        if ($scenario -eq 'Failure' -and $result -ne 7) { throw 'Backend error code was lost.' }
        if ($fake.StartInfo.UseShellExecute) { throw 'Backend must be started directly.' }
        Write-Host "[PASS] owned process: $scenario"
    }

    # Exercise the real default runner with a fake compiler and a mocked launch.
    $testRoot = Join-Path ([IO.Path]::GetTempPath()) ('backend-runner-' + [guid]::NewGuid().ToString('N'))
    [void][IO.Directory]::CreateDirectory($testRoot)
    $originalLauncher = ${function:Invoke-OwnedBackendExecutable}
    try {
        $compiler = Join-Path $testRoot 'fake-go.ps1'
        $archCheck = if ([System.Environment]::Is64BitOperatingSystem) { 'if ($env:GOARCH -ne "amd64" -or $env:GOOS -ne "windows") { throw "Expected 64-bit windows/amd64 target, got $($env:GOOS)/$($env:GOARCH)" }; ' } else { '' }
        [IO.File]::WriteAllText($compiler, $archCheck + 'if ($args[0] -ne "build" -or $args[1] -ne "-o") { throw "Expected build" }; $global:LASTEXITCODE = 0')
        Set-Item Function:Invoke-OwnedBackendExecutable -Value {
            param($ExecutablePath, $BackendPath)
            if ([IO.Path]::GetFileName($ExecutablePath) -ne 'pm-server.exe') { throw 'Wrong executable.' }
            return 0
        }
        $priorGoArch = [System.Environment]::GetEnvironmentVariable('GOARCH', [System.EnvironmentVariableTarget]::Process)
        Invoke-LocalBackendProcess -Config @{} -GoPath $compiler -BackendPath $testRoot `
            -CachePath (Join-Path $testRoot 'go-build')
        if ([System.Environment]::GetEnvironmentVariable('GOARCH', [System.EnvironmentVariableTarget]::Process) -ne $priorGoArch) {
            throw 'GOARCH was not restored after Invoke-LocalBackendProcess.'
        }
        Write-Host '[PASS] default runner builds 64-bit amd64 on 64-bit Windows and resolves the owned-process launcher'
    } finally {
        Set-Item Function:Invoke-OwnedBackendExecutable -Value $originalLauncher
        # testRoot is a unique directory created by this test under the OS temp directory.
        $resolved = [IO.Path]::GetFullPath($testRoot)
        $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
        if (-not $resolved.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid test cleanup path.' }
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
Write-Host 'All backend process tests passed (no services started).'
