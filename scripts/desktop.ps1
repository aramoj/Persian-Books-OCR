$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$root = Split-Path -Parent $PSScriptRoot
$version = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
$port = if ($env:PORT) { [int]$env:PORT } else { 3001 }
if (!$env:PORT) {
    while ($true) {
        $probe = New-Object System.Net.Sockets.TcpClient
        try {
            $portInUse = $probe.ConnectAsync('127.0.0.1', $port).Wait(500)
        } catch [System.AggregateException] {
            if ($_.Exception.InnerException -isnot [System.Net.Sockets.SocketException]) { throw }
            $portInUse = $false
        } finally { $probe.Dispose() }
        if (!$portInUse) { break }
        $existing = $null
        try { $existing = Invoke-RestMethod "http://127.0.0.1:$port/api/config" -TimeoutSec 1 } catch { $existing = $null }
        if ($existing -and $existing.name -eq 'Persian Books-OCR' -and $existing.version -eq $version) { break }
        $port++
        if ($port -gt 65535) { throw 'No available local port for Persian Books-OCR.' }
    }
}
$url = "http://127.0.0.1:$port"
$data = if ($env:INVOICES_DATA_DIR) { $env:INVOICES_DATA_DIR } else { Join-Path $env:LOCALAPPDATA 'PersianBooksInvoices\data' }
$logs = Join-Path (Split-Path -Parent $data) 'logs'
$process = $null
$tray = $null
$monitor = $null
$mutex = New-Object System.Threading.Mutex($false, "Local\PersianBooksOCR-$port")
$ownsMutex = $false

function Open-App {
    if ($env:PERSIAN_OCR_NO_BROWSER -ne '1') { Start-Process $url }
}

try {
    $ownsMutex = $mutex.WaitOne(0)
    if (!$ownsMutex) {
        Open-App
        return
    }
    $listener = New-Object System.Net.Sockets.TcpClient
    try {
        $connected = $listener.ConnectAsync('127.0.0.1', $port).Wait(500)
    } catch [System.AggregateException] {
        if ($_.Exception.InnerException -isnot [System.Net.Sockets.SocketException]) { throw }
        $connected = $false
    } finally { $listener.Dispose() }
    if ($connected) {
        $existing = $null
        try {
            $existing = Invoke-RestMethod "$url/api/config" -TimeoutSec 3
        } catch {
            $existing = $null
        }
        if ($existing -and $existing.name -eq 'Persian Books-OCR' -and $existing.version -eq $version) {
            Open-App
            return
        }
        throw "Port $port is in use by another application. It was left running. Set PORT to an unused port and relaunch."
    }
    $node = Join-Path $root 'runtime\node.exe'
    if (!(Test-Path -LiteralPath $node)) { throw 'The bundled Node runtime is missing. Reinstall the application.' }
    New-Item -ItemType Directory -Path $logs -Force | Out-Null
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
    $stderr = Join-Path $logs "$stamp-error.log"
    $env:INVOICES_DATA_DIR = $data
    $env:PORT = "$port"
    $process = Start-Process -FilePath $node -ArgumentList @(('"' + (Join-Path $root 'server.js') + '"')) -WorkingDirectory $root -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $logs "$stamp-output.log") -RedirectStandardError $stderr
    $ready = $false
    $deadline = (Get-Date).AddSeconds(20)
    do {
        $process.Refresh()
        if ($process.HasExited) { throw "Server startup failed. See $stderr`n$(Get-Content -LiteralPath $stderr -Raw)" }
        try {
            $config = Invoke-RestMethod "$url/api/config" -TimeoutSec 1
            if ($config.name -ne 'Persian Books-OCR' -or $config.version -ne $version -or !$config.engine.ready) {
                throw 'The server returned an unexpected version or missing OCR models. Reinstall the application.'
            }
            $ready = $true
        } catch [System.Net.WebException] {
            if ($_.Exception.Status -notin @('ConnectFailure', 'Timeout')) { throw }
        }
        if (!$ready) { Start-Sleep -Milliseconds 250 }
    } until ($ready -or (Get-Date) -gt $deadline)
    if (!$ready) { throw "Server did not become ready. See $stderr" }
    $tray = New-Object System.Windows.Forms.NotifyIcon
    $tray.Icon = [System.Drawing.SystemIcons]::Application
    $tray.Text = "Persian Books-OCR V$version"
    $menu = New-Object System.Windows.Forms.ContextMenuStrip
    $open = $menu.Items.Add('Open Persian Books-OCR')
    $open.Add_Click({ Open-App })
    $quit = $menu.Items.Add('Quit Persian Books-OCR')
    $quit.Add_Click({
        $answer = [System.Windows.Forms.MessageBox]::Show('Quit the app? Save edits and wait for OCR/uploads to finish first.', 'Persian Books-OCR', 'YesNo', 'Question')
        if ($answer -eq [System.Windows.Forms.DialogResult]::Yes) { [System.Windows.Forms.Application]::ExitThread() }
    })
    $tray.ContextMenuStrip = $menu
    $tray.Add_DoubleClick({ Open-App })
    $tray.Visible = $true
    $monitor = New-Object System.Windows.Forms.Timer
    $monitor.Interval = 2000
    $monitor.Add_Tick({
        $process.Refresh()
        if ($process.HasExited) {
            $monitor.Stop()
            [System.Windows.Forms.MessageBox]::Show("The app server stopped unexpectedly. Restart the app. See $stderr", 'Persian Books-OCR', 'OK', 'Error') | Out-Null
            [System.Windows.Forms.Application]::ExitThread()
        }
    })
    $monitor.Start()
    Open-App
    [System.Windows.Forms.Application]::Run()
} catch {
    [System.Windows.Forms.MessageBox]::Show($_.Exception.Message, "Persian Books-OCR V$version", 'OK', 'Error') | Out-Null
    exit 1
} finally {
    if ($monitor) { $monitor.Stop(); $monitor.Dispose() }
    if ($tray) { $tray.Visible = $false; $tray.Dispose() }
    if ($process) {
        $process.Refresh()
        if (!$process.HasExited) { Stop-Process -Id $process.Id }
    }
    if ($ownsMutex) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
