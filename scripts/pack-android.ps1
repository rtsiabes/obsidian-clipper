param(
    [string]$EdgePath = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    [string]$SigningKey = (Join-Path $PSScriptRoot '..\.drive-clipper-android.pem')
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$dist = Join-Path $root 'dist'
if (!(Test-Path (Join-Path $dist 'manifest.json'))) { throw 'Run npm run build:chrome first.' }
$temp = Join-Path ([System.IO.Path]::GetTempPath()) ('clipper-android-' + [guid]::NewGuid().ToString())
$stage = Join-Path $temp 'drive-clipper'
New-Item -ItemType Directory -Path $stage | Out-Null
try {
    Copy-Item -Path "$dist\*" -Destination $stage -Recurse
    $path = Join-Path $stage 'manifest.json'
    $manifest = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json
    $manifest.permissions = @($manifest.permissions | Where-Object { $_ -notin @('sidePanel', 'commands', 'contextMenus') })
    $manifest.PSObject.Properties.Remove('commands')
    $manifest.PSObject.Properties.Remove('side_panel')
    $manifest.action = [pscustomobject]@{ default_title = 'Open Web Clipper' }
    [System.IO.File]::WriteAllText($path, ($manifest | ConvertTo-Json -Depth 20), [System.Text.UTF8Encoding]::new($false))
    $arguments = @("--pack-extension=`"$stage`"", "--user-data-dir=`"$temp\profile`"")
    if (!(Test-Path -LiteralPath $SigningKey -PathType Leaf)) { throw 'The original Android signing key is required to preserve the shared extension ID.' }
    $key = (Resolve-Path -LiteralPath $SigningKey).Path
    $arguments += "--pack-extension-key=`"$key`""
    Start-Process -FilePath $EdgePath -ArgumentList $arguments -WindowStyle Hidden -Wait
    if (!(Test-Path -LiteralPath "$stage.crx")) { throw 'Edge failed to create a CRX.' }
    # Check the signed package before replacing the existing installer.
    $package = [System.IO.File]::ReadAllBytes("$stage.crx")
    $headerSize = [BitConverter]::ToInt32($package, 8)
    if (!$manifest.key -or $headerSize -le 0 -or $headerSize -gt ($package.Length - 12)) { throw 'Missing desktop key or invalid CRX header.' }
    $publicKey = [Convert]::FromBase64String($manifest.key)
    $header = [System.Text.Encoding]::GetEncoding(28591).GetString($package, 12, $headerSize)
    if (!$header.Contains([System.Text.Encoding]::GetEncoding(28591).GetString($publicKey))) { throw 'Android signing key does not match the desktop manifest key.' }
    New-Item -ItemType Directory -Path (Join-Path $root 'builds') -Force | Out-Null
    $output = Join-Path $root 'builds\drive-clipper-android.crx'
    Copy-Item -LiteralPath "$stage.crx" -Destination $output -Force
    Get-Item -LiteralPath $output
} finally {
    $tempRoot = [System.IO.Path]::GetFullPath([System.IO.Path]::GetTempPath()).TrimEnd('\') + '\'
    $resolved = (Resolve-Path -LiteralPath $temp).Path
    if ($resolved.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -and (Split-Path -Leaf $resolved) -eq (Split-Path -Leaf $temp)) { Remove-Item -LiteralPath $resolved -Recurse -Force }
}
