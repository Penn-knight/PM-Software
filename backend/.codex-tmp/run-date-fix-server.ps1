param(
  [int]$Port = 8081
)

$backendRoot = Split-Path -Parent $PSScriptRoot
$projectRoot = Split-Path -Parent $backendRoot
$environment = @{}
Get-Content -LiteralPath (Join-Path $projectRoot '.env') | ForEach-Object {
  if ($_ -match '^\s*([^#][^=]*?)\s*=\s*(.*)\s*$') {
    $environment[$matches[1].Trim()] = $matches[2].Trim().Trim('"').Trim("'")
  }
}
foreach ($name in $environment.Keys) {
  [Environment]::SetEnvironmentVariable($name, $environment[$name], 'Process')
}
$env:BACKEND_ADDR = ":$Port"
Set-Location -LiteralPath $projectRoot
& (Join-Path $backendRoot '.codex-tmp\server-date-fix.exe')
