param(
    [switch] $ImportDownload,
    [string] $NodePath = 'node.exe'
)

$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'This helper uses Windows Data Protection.' }
Add-Type -AssemblyName System.Security
$backend = Split-Path -Parent $PSScriptRoot
$localDir = Join-Path $backend '.whisper-test'
$path = Join-Path $localDir 'firebase-admin.dpapi'
$scope = [Security.Cryptography.DataProtectionScope]::CurrentUser
$project = 'whisper-test-4adeb'

function Assert-TestFirebaseAccount($account) {
    if ($account.type -ne 'service_account' -or $account.project_id -cne $project -or
        $account.client_email -notmatch '^[a-z0-9-]+@whisper-test-4adeb\.iam\.gserviceaccount\.com$' -or
        $account.private_key -notlike '-----BEGIN PRIVATE KEY-----*') {
        throw 'Expected a Firebase Admin key for Whisper-Test.'
    }
}

git -C $backend check-ignore -q -- .whisper-test/firebase-admin.dpapi
if ($LASTEXITCODE -ne 0) { throw 'Test credentials must be excluded from Git.' }
if ($ImportDownload) {
    if (Test-Path -LiteralPath $path) { throw 'An encrypted key already exists. Nothing was replaced.' }
    $downloads = Join-Path ([Environment]::GetFolderPath('UserProfile')) 'Downloads'
    $files = @(Get-ChildItem -LiteralPath $downloads -File -Filter "$project*.json")
    if ($files.Count -ne 1) { throw 'Expected a single Whisper-Test Admin download.' }
    try { $account = [IO.File]::ReadAllText($files[0].FullName) | ConvertFrom-Json }
    catch { throw 'Cannot parse the test key.' }
    Assert-TestFirebaseAccount $account
    $credential = $account | Select-Object project_id, client_email, private_key | ConvertTo-Json -Compress
    $bytes = [Text.Encoding]::UTF8.GetBytes($credential)
    try {
        $sealed = [Security.Cryptography.ProtectedData]::Protect($bytes, $null, $scope)
        $null = [IO.Directory]::CreateDirectory($localDir)
        $file = [IO.File]::Open($path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
        try { $file.Write($sealed, 0, $sealed.Length) } finally { $file.Dispose() }
    } finally {
        [Array]::Clear($bytes, 0, $bytes.Length)
        $credential = $account = $null
    }
    Write-Output 'Saved a Windows-protected test credential.'
}

$start = [Diagnostics.ProcessStartInfo]::new()
$start.FileName = (Get-Command -Name $NodePath -CommandType Application | Select-Object -First 1).Source
$start.WorkingDirectory = $PSScriptRoot
$start.Arguments = 'checkTestFirebase.cjs'
$start.UseShellExecute = $false
$start.CreateNoWindow = $true
$start.EnvironmentVariables.Clear()
foreach ($key in 'SystemRoot','TEMP','TMP','USERPROFILE','LOCALAPPDATA','PATH') {
    $start.EnvironmentVariables[$key] = [Environment]::GetEnvironmentVariable($key)
}
$bytes = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($path), $null, $scope)
try {
    $start.EnvironmentVariables['FIREBASE_SERVICE_ACCOUNT_JSON'] = [Text.Encoding]::UTF8.GetString($bytes)
    $proc = [Diagnostics.Process]::Start($start)
} finally {
    [Array]::Clear($bytes, 0, $bytes.Length)
    $start.EnvironmentVariables.Remove('FIREBASE_SERVICE_ACCOUNT_JSON')
}
try {
    $proc.WaitForExit()
    if ($proc.ExitCode -ne 0) { throw 'Whisper-Test Firebase check failed.' }
} finally { $proc.Dispose() }
