# Run in an interactive Windows session. Uses only disposable app and WebView2 data.
[CmdletBinding()]
param([ValidateRange(5, 300)][int]$TimeoutSeconds = 60)
$ErrorActionPreference = 'Stop'
$exe = Get-Item -LiteralPath (Join-Path $PSScriptRoot '..\target\release\st-desktop.exe')
$dir = Join-Path ([IO.Path]::GetTempPath()) ("RustyTavern-UI-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $dir | Out-Null
$log = Join-Path $dir 'desktop.log'
$info = New-Object System.Diagnostics.ProcessStartInfo
$info.FileName = $exe.FullName
$info.WorkingDirectory = $dir
$info.Arguments = '--check-ui'
$info.UseShellExecute = $false
$info.RedirectStandardError = $true
$info.CreateNoWindow = $true
$info.WindowStyle = 'Hidden'
$info.EnvironmentVariables['RUSTYTAVERN_DATA'] = Join-Path $dir 'data'
$info.EnvironmentVariables['WEBVIEW2_USER_DATA_FOLDER'] = Join-Path $dir 'webview'
$info.EnvironmentVariables['TEMP'] = $dir
$info.EnvironmentVariables['TMP'] = $dir
Write-Host "RustyTavern $($exe.VersionInfo.ProductVersion) | $log"
$process = [Diagnostics.Process]::Start($info)
try {
    $output = $process.StandardError.ReadToEndAsync()
    $done = $process.WaitForExit($TimeoutSeconds * 1000)
    if (!$done -and !$process.HasExited) {
        $process.Kill()
        $process.WaitForExit()
    }
    if (!$output.Wait(5000)) { throw 'Desktop log did not close.' }
    [IO.File]::WriteAllText($log, $output.Result)
    if (!$done) { throw "WebView2 startup timed out after $TimeoutSeconds seconds. See $log" }
    if ($process.ExitCode -ne 0 -or !$output.Result.Contains('[RustyTavern] UI ready')) {
        throw "UI did not report ready (exit $($process.ExitCode)). See $log"
    }
    Write-Host 'OK - RustyTavern UI ready'
} finally {
    $process.Dispose()
}
