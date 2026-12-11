$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'setup-local-mysql.helpers.psm1') -Force

# Mock both port discovery and HTTP: never start, stop, or contact a real service.
& (Get-Module setup-local-mysql.helpers) {
    $originalAssert = ${function:Assert-LocalBackendPortAvailable}
    try {
        function Assert-LocalBackendPortAvailable {
            param($Address)
            if ($script:scenario -eq 'Free') { return }
            if ($script:scenario -eq 'Invalid') { throw 'BACKEND_ADDR must be valid.' }
            throw 'Port 8080 is already in use. Listener PID(s): 39376.'
        }
        function Invoke-RestMethod {
            param($Uri, $Method, $TimeoutSec, $ErrorAction)
            $script:requests++
            $script:lastUri = $Uri
            if ($Uri -like '*/documents/folders') {
                if ($Method -ne 'Get') { throw 'The folder capability probe must be read-only.' }
                $reply = [System.Net.Http.HttpResponseMessage]::new()
                $reply.StatusCode = if ($script:scenario -eq 'OldBackend') { 404 } else { 401 }
                throw [Microsoft.PowerShell.Commands.HttpResponseException]::new('Folder route probe', $reply)
            }
            if ($script:scenario -eq 'Offline') { throw 'Connection failed.' }
            if ($script:scenario -eq 'Other') { return @{ status = 'ok'; service = 'another-service' } }
            if ($script:scenario -eq 'Unhealthy') { return @{ status = 'failed'; service = 'project-management-api' } }
            if ($script:scenario -eq 'Malformed') { return 'not JSON' }
            return @{ status = 'ok'; service = 'project-management-api' }
        }
        foreach ($scenario in @('Free', 'Healthy', 'OldBackend', 'Other', 'Offline', 'Unhealthy', 'Malformed', 'Invalid')) {
            $script:scenario = $scenario
            $script:requests = 0
            $caught = $null
            $result = $null
            try { $result = Test-LocalBackendAlreadyRunning -Address ':8080' }
            catch { $caught = $_ }
            if ($scenario -eq 'Free' -and ($null -ne $caught -or $result -ne $false -or $script:requests -ne 0)) { throw 'Free port must proceed to normal startup.' }
            if ($scenario -eq 'Healthy' -and ($null -ne $caught -or $result -ne $true -or $script:requests -ne 2)) { throw 'Healthy running backend with the folder API must exit successfully.' }
            if ($scenario -eq 'OldBackend' -and ($null -eq $caught -or $caught.Exception.Message -notlike '*document folders API*Ctrl+C*scripts\start-local.ps1*')) { throw 'Older backend must explain how to update without restarting it.' }
            if ($scenario -notin @('Free', 'Healthy') -and $null -eq $caught) { throw "Must reject $scenario" }
            if ($scenario -eq 'Invalid' -and $script:requests -ne 0) { throw 'Invalid address must not be probed.' }
            if ($scenario -in @('Other', 'Offline', 'Unhealthy', 'Malformed') -and $caught.Exception.Message -notlike '*39376*could not be verified*') { throw 'Conflict diagnostics were lost.' }
            Write-Host "[PASS] existing backend: $scenario"
        }
        $script:scenario = 'Healthy'
        foreach ($address in @('0.0.0.0:8080', '[::]:8080', ':8080')) {
            [void](Test-LocalBackendAlreadyRunning -Address $address)
            if ($script:lastUri -ne 'http://localhost:8080/api/v1/projects/1/documents/folders') { throw "Wrong folder probe URL: $script:lastUri" }
        }
        Write-Host '[PASS] wildcard listener addresses use loopback for health checks'
    }
    finally {
        Set-Item Function:Assert-LocalBackendPortAvailable -Value $originalAssert
        Remove-Item Function:Invoke-RestMethod
    }
}
$source = Get-Content (Join-Path $PSScriptRoot 'start-local.ps1') -Raw
if ($source -notmatch 'if \(Test-LocalBackendAlreadyRunning[^\r\n]+\) \{\s+& [^\r\n]+start-ai-service.ps1[^\r\n]+\s+return\s+\}') { throw 'Healthy backend must check the AI service and return before MySQL or backend startup.' }
if ($source.IndexOf('Test-LocalBackendAlreadyRunning') -gt $source.IndexOf('$serviceCandidates =')) { throw 'Existing backend check must precede service mutations.' }
Write-Host 'All existing-backend tests passed (no services contacted or started).'
