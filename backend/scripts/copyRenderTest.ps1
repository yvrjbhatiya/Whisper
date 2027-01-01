param([switch] $CheckOnly)

$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Run this from your Windows test account.' }
Add-Type -AssemblyName System.Security
Add-Type -AssemblyName System.Windows.Forms
$backend = Split-Path -Parent $PSScriptRoot
$local = Join-Path $backend '.whisper-test'
$webPath = Join-Path (Split-Path -Parent $backend) 'frontend/.whisper-test/web.json'

function New-TestSettings {
    try {
        $web = [IO.File]::ReadAllText($webPath) | ConvertFrom-Json
        $mongo = [IO.File]::ReadAllText((Join-Path $local 'mongo.env')).Trim()
        $sealed = [IO.File]::ReadAllBytes((Join-Path $local 'firebase-admin.dpapi'))
        $bytes = [Security.Cryptography.ProtectedData]::Unprotect($sealed, $null,
            [Security.Cryptography.DataProtectionScope]::CurrentUser)
        $json = [Text.Encoding]::UTF8.GetString($bytes)
        $admin = $json | ConvertFrom-Json
    } catch {
        throw 'Could not load your local Whisper-Test configuration.'
    } finally {
        if ($bytes) { [Array]::Clear($bytes, 0, $bytes.Length) }
    }
    if ($web.projectId -cne 'whisper-test-4adeb' -or $web.apiKey -cnotmatch '^AIza[\w-]{35}$' -or
        $admin.project_id -cne $web.projectId -or
        $admin.client_email -cnotmatch '^[a-z0-9-]+@whisper-test-4adeb\.iam\.gserviceaccount\.com$' -or
        $admin.private_key -cnotmatch '^-----BEGIN PRIVATE KEY-----\r?\n' -or
        $json -match '[\r\n]' -or
        $mongo -cnotmatch '^MONGO=mongodb\+srv://whisper_test:[a-zA-Z0-9._~%-]+@[a-zA-Z0-9.-]+\.mongodb\.net/whisper_test\?authSource=admin&retryWrites=true&w=majority$') {
        throw 'Test identifiers or credentials do not match. No settings copied.'
    }
    return @(
        'NODE_VERSION=24.22.3'
        'WHISPER_MLS_MODE=required'
        "FIREBASE_WEB_API_KEY=$($web.apiKey)"
        "FIREBASE_SERVICE_ACCOUNT_JSON=$json"
        $mongo
    ) -join [Environment]::NewLine
}

$settings = New-TestSettings
try {
    $payload = New-Object System.Windows.Forms.DataObject
    $payload.SetText($settings, [Windows.Forms.TextDataFormat]::UnicodeText)
    $payload.SetData('ExcludeClipboardContentFromMonitorProcessing', $false,
        [IO.MemoryStream]::new([byte[]](1,0,0,0)))
    if (!$payload.GetDataPresent('ExcludeClipboardContentFromMonitorProcessing') -or
        $payload.GetText([Windows.Forms.TextDataFormat]::UnicodeText) -cne $settings) {
        throw 'Cannot prepare clipboard data.'
    }
    if ($CheckOnly) {
        Write-Output 'Validated five test variables in memory. Clipboard unchanged.'
        return
    }
    if ([Threading.Thread]::CurrentThread.ApartmentState -ne 'STA') {
        throw 'Please run with powershell.exe -STA -File backend\scripts\copyRenderTest.ps1'
    }
    [Windows.Forms.Clipboard]::SetDataObject($payload, $true, 5, 100)
    try {
        Write-Output 'Paste into the Render test service only. Press Enter here after pasting, or wait 90 seconds to clear.'
        $timer = [Diagnostics.Stopwatch]::StartNew()
        while ($timer.Elapsed.TotalSeconds -lt 90) {
            if ([Console]::KeyAvailable -and [Console]::ReadKey($true).Key -eq 'Enter') { break }
            Start-Sleep -Milliseconds 200
        }
    } finally {
        if ([Windows.Forms.Clipboard]::GetText() -ceq $settings) {
            [Windows.Forms.Clipboard]::Clear()
            Write-Output 'Test settings cleared from the clipboard.'
        }
    }
} finally {
    $settings = $payload = $null
}
