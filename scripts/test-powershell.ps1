[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'The local Windows startup tests require Windows. CI runs them in the windows-startup job.' }
$failures = [System.Collections.Generic.List[string]]::new()
# Explicit allowlist: start-local-port.tests.ps1 intentionally binds a port and
# is a separate manual integration check, never part of this service-free gate.
foreach ($name in @(
    'setup-local-mysql.tests.ps1',
    'start-local.tests.ps1',
    'start-local-existing.tests.ps1',
    'backend-process.tests.ps1',
    'start-ai-service.tests.ps1'
)) {
    Write-Host "Testing: $name"
    & pwsh -NoProfile -File (Join-Path $PSScriptRoot $name)
    if ($LASTEXITCODE -ne 0) { $failures.Add($name) }
}
if ($failures.Count) { throw "PowerShell tests failed: $($failures -join ', ')" }
Write-Host 'All service-free Windows startup tests passed. Port-binding integration tests were not run.'
