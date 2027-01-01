param(
    [Parameter(Mandatory)][string]$Apk,
    [string]$Sdk = $env:ANDROID_HOME
)
$ErrorActionPreference = "Stop"
if (!$Sdk) { $Sdk = Join-Path $env:LOCALAPPDATA "Android\Sdk" }
$tools = Get-ChildItem -Directory -LiteralPath (Join-Path $Sdk "build-tools") |
    Where-Object { $_.Name -match '^\d+\.\d+\.\d+$' } |
    Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
if (!$tools) { throw "Android Build Tools required" }
$signer = Join-Path $tools.FullName "apksigner.bat"
$aapt = Join-Path $tools.FullName "aapt.exe"
$base = (Resolve-Path "$PSScriptRoot\..\..\backend\releases\whisper-2.1.6.apk").Path
$candidate = (Resolve-Path -LiteralPath $Apk).Path

function Read-WhisperApkIdentity([string]$Path) {
    $cert = & $signer verify --print-certs $Path
    if ($LASTEXITCODE) { throw "APK signature verification failed" }
    $digests = @($cert | Where-Object { $_ -match '^Signer #\d+ certificate SHA-256 digest: [0-9a-fA-F]{64}$' })
    if ($digests.Count -ne 1) { throw "Expected one signing certificate" }
    $info = & $aapt dump badging $Path
    if ($LASTEXITCODE -or $info -contains "application-debuggable" -or
        $info[0] -notmatch "^package: name='com\.whisper\.chat' versionCode='(\d+)' versionName='([^']+)'") {
        throw "Expected a non-debuggable main Whisper APK"
    }
    return @{ Certificate=$digests[0]; Code=[int]$Matches[1]; Version=$Matches[2] }
}

$previous = Read-WhisperApkIdentity $base
$next = Read-WhisperApkIdentity $candidate
if ($next.Certificate -ne $previous.Certificate) { throw "Original signing certificate required" }
if ($next.Code -le $previous.Code) { throw "APK must be newer than the original release" }
$manifest = Get-Content -Raw -LiteralPath "$PSScriptRoot\..\dist\whisper-mls-release.json" | ConvertFrom-Json
if ($manifest.protocol -ne "mls-v1" -or $manifest.project -ne "whisper-8efa4" -or
    $manifest.origin -ne "https://whisper-593j.onrender.com" -or !$manifest.files.'index.html') {
    throw "Expected the verified main MLS build"
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($candidate)
try {
    $sha = [Security.Cryptography.SHA256]::Create()
    foreach ($item in $manifest.files.PSObject.Properties) {
        $entry = $archive.GetEntry("assets/public/" + $item.Name)
        if (!$entry) { throw "Missing release file $($item.Name)" }
        $stream = $entry.Open()
        try { $digest = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace("-", "") }
        finally { $stream.Dispose() }
        if ($digest -ne $item.Value) { throw "Mismatched release file $($item.Name)" }
    }
} finally {
    $archive.Dispose()
    if ($sha) { $sha.Dispose() }
}
Write-Output "Verified main package, signer and MLS web assets"
Write-Output "ANDROID_LATEST_VERSION_CODE=$($next.Code)"
Write-Output "ANDROID_LATEST_VERSION_NAME=$($next.Version)"
Write-Output "ANDROID_UPDATE_SHA256=$((Get-FileHash -LiteralPath $candidate -Algorithm SHA256).Hash)"
