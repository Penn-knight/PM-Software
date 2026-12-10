[CmdletBinding()]
param([string]$PythonPath = 'python')

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$failures = [System.Collections.Generic.List[string]]::new()
function Invoke-QualityCheck {
    param([string]$Name, [scriptblock]$Action)
    Write-Host "Checking: $Name"
    try {
        & $Action
        $code = $LASTEXITCODE
        if ($code -ne 0) { throw "exit code $code" }
    } catch {
        $failures.Add("${Name}: $_")
        Write-Warning "${Name}: $_"
    }
}

Push-Location $root
try {
    Invoke-QualityCheck 'Quality checker regression tests' { node --test scripts/check-frontend.test.mjs }
    Invoke-QualityCheck 'Frontend syntax and static imports' { node scripts/check-frontend.mjs }
    Invoke-QualityCheck 'All frontend unit tests' {
        $tests = @(Get-ChildItem frontend/tests -Filter '*.test.mjs' | ForEach-Object FullName)
        if (-not $tests.Count) { throw 'No frontend unit tests were discovered.' }
        & node --test @tests
    }
    Invoke-QualityCheck 'Python syntax' { & $PythonPath scripts/check-python.py }
    Invoke-QualityCheck 'AI dependency versions' { & $PythonPath ai-service/check_dependencies.py }
    Invoke-QualityCheck 'PowerShell syntax' { pwsh -NoProfile -File scripts/check-powershell.ps1 }
    if ($IsWindows) {
        Invoke-QualityCheck 'Windows startup tests without services' { pwsh -NoProfile -File scripts/test-powershell.ps1 }
    } else {
        Write-Host 'Windows startup tests run in the separate windows-startup CI job; skipped on this platform.'
    }
    Push-Location backend
    try {
        Invoke-QualityCheck 'Go formatting' {
            $files = @(Get-ChildItem -Recurse -Filter '*.go' | Where-Object FullName -NotMatch '[\\/](\.cache|vendor)[\\/]' | ForEach-Object FullName)
            $unformatted = @(& gofmt -l @files)
            if ($unformatted.Count) { throw "Run gofmt on: $($unformatted -join ', ')" }
        }
        Invoke-QualityCheck 'Go static analysis' { go vet ./... }
        Invoke-QualityCheck 'All Go tests (in-process HTTP fixtures)' { go test ./... -count=1 }
        Invoke-QualityCheck 'Go build' { go build ./... }
    } finally { Pop-Location }
    Invoke-QualityCheck 'AI service tests' { & $PythonPath scripts/run-python-tests.py }
} finally { Pop-Location }
if ($failures.Count) {
    $failures | ForEach-Object { Write-Host "FAILED: $_" }
    exit 1
}
Write-Host 'All configured quality checks passed. Database integration tests require their documented test database configuration.'
