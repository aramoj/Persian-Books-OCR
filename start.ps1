$ErrorActionPreference = 'Stop'
$runtime = Join-Path $env:LOCALAPPDATA 'PersianBooksInvoices\app'
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
& robocopy $PSScriptRoot $runtime /E /XD node_modules .git build dist /XF '*.log' /NFL /NDL /NJH /NJS
if ($LASTEXITCODE -gt 7) { throw "App copy failed: $LASTEXITCODE" }
Set-Location -LiteralPath $runtime
$lockHash = (Get-FileHash -LiteralPath '.\package-lock.json' -Algorithm SHA256).Hash
$stamp = Join-Path $runtime '.installed-lock'
if (!(Test-Path -LiteralPath '.\node_modules') -or !(Test-Path -LiteralPath $stamp) -or (Get-Content -LiteralPath $stamp) -ne $lockHash) {
    & npm.cmd ci
    if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed.' }
    Set-Content -LiteralPath $stamp -Value $lockHash
}
& npm.cmd run setup:ocr
if ($LASTEXITCODE -ne 0) { throw 'OCR model setup failed.' }
Write-Host 'Open http://127.0.0.1:3001 after the server reports it is ready.'
& node.exe server.js
if ($LASTEXITCODE -ne 0) { throw 'Server stopped with an error.' }
