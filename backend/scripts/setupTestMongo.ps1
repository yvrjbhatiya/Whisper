param([Security.SecureString] $Password)

$ErrorActionPreference = 'Stop'
$backend = Split-Path -Parent $PSScriptRoot
$folder = Join-Path $backend '.whisper-test'
$target = Join-Path $folder 'mongo.env'
if (Test-Path -LiteralPath $target) { throw 'Test configuration already exists. No changes made.' }
git -C $backend check-ignore -q -- .whisper-test/mongo.env
if ($LASTEXITCODE -ne 0) { throw 'Test credentials must be excluded from Git.' }

$lines = @(Get-Content -LiteralPath (Join-Path $backend '.env') | Where-Object { $_ -match '^\s*MONGO\s*=' })
if ($lines.Count -ne 1 -or $lines[0] -notmatch '^\s*MONGO\s*=\s*["'']?mongodb\+srv://[^/]+@(?<cluster>[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+\.mongodb\.net)/(?<db>[^?"''\s]*)') {
    throw 'Expected one Atlas SRV address in backend/.env.'
}
$cluster = $Matches.cluster
if ([uri]::UnescapeDataString($Matches.db) -eq 'whisper_test') { throw 'The test database must be separate.' }
$lines = $null
$Matches = $null
if (!(Test-Path -LiteralPath $folder)) { New-Item -ItemType Directory -Path $folder | Out-Null }
if (!$Password) { $Password = Read-Host 'Enter the Atlas password for whisper_test' -AsSecureString }
if (!$Password.Length) { throw 'Password required.' }
try {
    $encoded = [uri]::EscapeDataString([Net.NetworkCredential]::new('', $Password).Password)
    $line = "MONGO=mongodb+srv://whisper_test:$encoded@$cluster/whisper_test?authSource=admin&retryWrites=true&w=majority"
    $file = [IO.File]::Open($target, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
    try {
        $bytes = [Text.Encoding]::UTF8.GetBytes($line)
        $file.Write($bytes, 0, $bytes.Length)
    } finally { $file.Dispose() }
} finally {
    $bytes = $line = $encoded = $null
    $Password.Dispose()
}
Write-Output 'Test MongoDB settings saved locally. No connection attempted.'
