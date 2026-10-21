param(
    [string]$Compiler = $env:INNO_COMPILER,
    [string]$BuildRoot = (Join-Path $env:LOCALAPPDATA 'PersianBooksOCR-build')
)
$ErrorActionPreference = 'Stop'
$source = Split-Path -Parent $PSScriptRoot
$version = (Get-Content -LiteralPath (Join-Path $source 'package.json') -Raw | ConvertFrom-Json).version
$payload = Join-Path $BuildRoot "payload-$version"
$cache = Join-Path $BuildRoot 'downloads'
$output = Join-Path $source 'dist'
if (!$Compiler -or !(Test-Path -LiteralPath $Compiler)) {
    throw 'Inno Setup compiler missing. Install official Inno Setup 7, then pass -Compiler C:\path\ISCC.exe or set INNO_COMPILER.'
}
if (Test-Path -LiteralPath $payload) { throw "Build payload already exists: $payload. Choose a fresh -BuildRoot to avoid stale files." }
New-Item -ItemType Directory -Path $payload, $cache, $output -Force | Out-Null

function Download([string]$url, [string]$target) {
    if (!(Test-Path -LiteralPath $target)) { Invoke-WebRequest $url -OutFile $target -UseBasicParsing }
}

$files = @(
    'package.json', 'package-lock.json', 'server.js', 'README.md', 'LICENSE',
    'THIRD-PARTY-NOTICES.md', 'INSTALL.txt', 'public\invoices.html',
    'public\css\invoices.css', 'public\js\invoices.js',
    'public\icons\book.png', 'public\icons\ocr.png',
    'scripts\pick-path.ps1', 'scripts\setup-ocr.js', 'scripts\launch.vbs',
    'scripts\desktop.ps1', 'scripts\prepare-release.js', 'templates\WorkBook template.xlsx'
)
foreach ($file in $files) {
    $target = Join-Path $payload $file
    New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $source $file) -Destination $target
}
New-Item -ItemType Directory -Path (Join-Path $payload 'src') -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $source 'src\invoices') -Destination (Join-Path $payload 'src\invoices') -Recurse

$nodeVersion = '22.23.3'
$nodeName = "node-v$nodeVersion-win-x64"
$nodeZip = Join-Path $cache "$nodeName.zip"
Download "https://nodejs.org/dist/v$nodeVersion/$nodeName.zip" $nodeZip
$checksums = (Invoke-WebRequest "https://nodejs.org/dist/v$nodeVersion/SHASUMS256.txt" -UseBasicParsing).Content
$expected = ($checksums -split "`n" | Where-Object { $_ -match " $([regex]::Escape($nodeName)).zip\s*$" }) -split '\s+' | Select-Object -First 1
if (!$expected -or (Get-FileHash -LiteralPath $nodeZip -Algorithm SHA256).Hash -ne $expected) { throw 'Bundled Node archive checksum verification failed.' }
$nodeFolder = Join-Path $cache $nodeName
if (!(Test-Path -LiteralPath $nodeFolder)) { Expand-Archive -LiteralPath $nodeZip -DestinationPath $cache }
$node = Join-Path $nodeFolder 'node.exe'
if ((Get-AuthenticodeSignature -LiteralPath $node).Status -ne 'Valid') { throw 'Bundled Node executable signature verification failed.' }
New-Item -ItemType Directory -Path (Join-Path $payload 'runtime'), (Join-Path $payload 'licenses') -Force | Out-Null
Copy-Item -LiteralPath $node -Destination (Join-Path $payload 'runtime\node.exe')
Copy-Item -LiteralPath (Join-Path $nodeFolder 'LICENSE') -Destination (Join-Path $payload 'licenses\Node-LICENSE.txt')
Push-Location -LiteralPath $payload
try {
    & $node (Join-Path $nodeFolder 'node_modules\npm\bin\npm-cli.js') ci --omit=dev --no-fund --no-audit
    if ($LASTEXITCODE -ne 0) { throw 'Locked production dependency installation failed.' }
    & $node 'scripts\setup-ocr.js'
    if ($LASTEXITCODE -ne 0) { throw 'Offline OCR model setup/checksum verification failed.' }
    & $node 'scripts\prepare-release.js' template (Join-Path $payload 'templates\WorkBook template.xlsx')
    if ($LASTEXITCODE -ne 0) { throw 'Release template sanitization failed.' }
    & $node 'scripts\prepare-release.js' licenses $payload
    if ($LASTEXITCODE -ne 0) { throw 'Third-party license collection failed.' }
} finally { Pop-Location }

$native = Join-Path $payload 'licenses\native-source'
New-Item -ItemType Directory -Path $native -Force | Out-Null
$nativeZip = Join-Path $cache 'vips-dev-x64-web-8.18.7-static.zip'
Download 'https://github.com/libvips/build-win64-mxe/releases/download/v8.18.7/vips-dev-x64-web-8.18.7-static.zip' $nativeZip
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::OpenRead($nativeZip)
try {
    foreach ($name in @('LICENSE', 'README.md')) {
        $entry = $zip.GetEntry("vips-dev-8.18/$name")
        if (!$entry) { throw "Upstream libvips bundle is missing $name" }
        [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $native $name), $true)
    }
} finally { $zip.Dispose() }
Download 'https://raw.githubusercontent.com/gcc-mirror/gcc/master/COPYING3' (Join-Path $native 'GPL-3.0.txt')
Download 'https://raw.githubusercontent.com/gcc-mirror/gcc/master/COPYING3.LIB' (Join-Path $native 'LGPL-3.0.txt')
Download 'https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/main/LICENSE' (Join-Path $payload 'licenses\OCR-models-LICENSE.txt')
Download 'https://github.com/libvips/build-win64-mxe/archive/refs/tags/v8.18.7.zip' (Join-Path $native 'build-win64-mxe-v8.18.7.zip')
Download 'https://github.com/lovell/sharp-libvips/archive/refs/tags/v1.3.4.zip' (Join-Path $native 'sharp-libvips-v1.3.4.zip')
@'
Corresponding native-library source and build instructions

The unmodified Windows DLLs are from the libvips 8.18.7 web/static build.
Build/patch/packaging recipes are included in the two adjacent zip archives.
The exact native component versions are in:
  ../npm/@img/sharp-win32-x64/versions.json
The pinned MXE build environment and complete source download URLs/checksums
for all dependencies are in the upstream build recipes:
  https://github.com/libvips/build-win64-mxe/tree/v8.18.7
  https://github.com/kleisauke/mxe/tree/llvm-mingw-20260924
  https://github.com/lovell/sharp-libvips/tree/v1.3.4
These upstream servers provide equivalent access to corresponding source at
no charge. Follow container/base.Dockerfile, build/ and the MXE src/*.mk
recipes for the original source archives, checksums, patches and build steps.
Main library source: https://github.com/libvips/libvips/tree/v8.18.7

You may modify and replace LGPL-covered libraries. The application does not
prohibit reverse engineering to debug such modifications. Compatible DLLs can
be replaced in node_modules/@img/sharp-win32-x64/lib after quitting the app.
Their LGPL terms apply independently of the application's copyright notice.
'@ | Set-Content -LiteralPath (Join-Path $native 'README.txt') -Encoding UTF8

$metadata = @{ appVersion = $version; nodeVersion = $nodeVersion; platform = 'win32-x64'; builtAt = (Get-Date).ToUniversalTime().ToString('o'); signed = $false }
$metadata | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $payload 'release.json') -Encoding UTF8
& $Compiler '/Q' "/DPayloadDir=$payload" "/DAppVersion=$version" "/DOutputPath=$output" (Join-Path $PSScriptRoot 'installer.iss')
if ($LASTEXITCODE -ne 0) { throw 'Windows installer compilation failed.' }
$installer = Join-Path $output "Persian-Books-OCR-V$version-Setup-x64.exe"
$hash = (Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash.ToLowerInvariant()
"$hash  $(Split-Path -Leaf $installer)" | Set-Content -LiteralPath (Join-Path $output 'SHA256SUMS.txt') -Encoding ASCII
Write-Host "Installer: $installer"
Write-Host "SHA-256: $hash"
