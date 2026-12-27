param([Parameter(Mandatory=$true)][string]$SdkWheel)
$ErrorActionPreference = 'Stop'
if (-not $env:LOCALAPPDATA) { throw 'This setup requires Windows with LOCALAPPDATA.' }
$wheel = (Resolve-Path -LiteralPath $SdkWheel).Path
if (-not $wheel.EndsWith('.whl', [System.StringComparison]::OrdinalIgnoreCase)) { throw 'Supply a trusted K SDK wheel file.' }
$venv = Join-Path $env:LOCALAPPDATA 'ModelCostTracker\venv'
$python = Join-Path $venv 'Scripts\python.exe'
if (-not (Test-Path -LiteralPath $python)) {
    py -3 -m venv $venv
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the Python environment.' }
}
& $python -m pip install --disable-pip-version-check $wheel
if ($LASTEXITCODE -ne 0) { throw 'Could not install the K SDK.' }
Write-Output 'K setup complete. Open Latest run → K token settings to configure quota monitoring.'
