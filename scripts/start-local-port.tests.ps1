$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'setup-local-mysql.helpers.psm1') -Force

if (-not (Get-Command Assert-LocalBackendPortAvailable -ErrorAction SilentlyContinue)) {
    throw 'Missing startup port preflight: duplicate startup still launches a second backend.'
}

$listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
try {
    $listener.Start()
    $port = $listener.LocalEndpoint.Port
    $address = ":$port"
    foreach ($endpoint in @($address, "127.0.0.1:$port")) {
        $caught = ''
        try { Assert-LocalBackendPortAvailable -Address $endpoint }
        catch { $caught = $_.Exception.Message }
        if ($caught -notlike '*already in use*') { throw 'Occupied port must not silently reuse any existing service.' }
        if (-not $listener.Server.IsBound) { throw 'Preflight must never stop the existing listener.' }
    }
    $listener.Stop()
    Assert-LocalBackendPortAvailable -Address $address
    $source = Get-Content (Join-Path $PSScriptRoot 'start-local.ps1') -Raw
    if ($source.IndexOf('Test-LocalBackendAlreadyRunning') -lt 0 -or
        $source.IndexOf('Test-LocalBackendAlreadyRunning') -gt $source.IndexOf('Invoke-LocalBackendProcess')) {
        throw 'Port preflight must run before launching Go.'
    }
    Write-Host 'All 4 manual startup port checks passed.'
}
finally { $listener.Stop() }
