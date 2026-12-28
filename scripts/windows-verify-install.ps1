param(
  [string]$Title = 'Windows installer',
  [switch]$PathCases
)
$ErrorActionPreference = 'Stop'
$rows = [System.Collections.Generic.List[string]]::new()
$script:fails = 0

function Check-File($label, $path) {
  if (-not (Test-Path $path)) {
    $script:fails++
    $rows.Add("| $label | FOUT | ontbreekt | - | - | - | - |")
    return $false
  }
  $sig = Get-AuthenticodeSignature -FilePath $path
  $ts = $sig.TimeStamperCertificate
  $out = & $env:OPS_SIGNTOOL verify /pa /v $path 2>&1 | Out-String
  $st = $LASTEXITCODE
  Write-Host "::group::signtool verify /pa /v $label"; Write-Host $out; Write-Host "::endgroup::"
  $when = ($out -split "`n" | Where-Object { $_ -match 'The signature is timestamped:' } | Select-Object -First 1)
  $ok = ($sig.Status -eq 'Valid') -and ($null -ne $ts) -and ($st -eq 0)
  if (-not $ok) { $script:fails++ }
  $signer = if ($sig.SignerCertificate) { $sig.SignerCertificate.Subject -replace ',.*$', '' } else { 'geen' }
  $tsa = if ($ts) { $ts.Subject -replace ',.*$', '' } else { 'geen' }
  $when = if ($when) { ($when -replace '.*timestamped:\s*', '').Trim() } else { '-' }
  $rows.Add("| $label | $(if ($ok) { 'OK' } else { 'FOUT' }) | $($sig.Status) | $signer | $tsa | $when | $st |")
  return $ok
}

function Assert-Signed($label, $path) {
  if (-not (Check-File $label $path)) { throw "${label}: geen geldige Authenticode-handtekening met tijdstempel, dus niet gestart" }
}

function Write-Summary {
  $md = @("## $Title", "",
          "| bestand | uitkomst | status | ondertekenaar | tijdstempelautoriteit | tijdstempel | signtool exit |",
          "|---|---|---|---|---|---|---|") + $rows
  $md -join "`n" | Tee-Object -FilePath $env:GITHUB_STEP_SUMMARY -Append | Write-Host
}

function Get-UserPath {
  $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment')
  try { $key.GetValue('Path', $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames) } finally { $key.Close() }
}
function Set-UserPath($value) {
  $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
  try {
    if ($null -eq $value) { $key.DeleteValue('Path', $false) }
    else { $key.SetValue('Path', $value, [Microsoft.Win32.RegistryValueKind]::ExpandString) }
  } finally { $key.Close() }
}
function Show-PathState($moment) {
  $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment')
  try {
    $kind = if ($key.GetValueNames() -contains 'Path') { $key.GetValueKind('Path') } else { 'ontbreekt' }
    $value = Get-UserPath
    Write-Host "gebruikers-PATH $($moment): $kind, $(if ($null -eq $value) { 0 } else { $value.Length }) tekens"
  } finally { $key.Close() }
  Get-ChildItem 'HKCU:\Software' -ErrorAction SilentlyContinue | ForEach-Object { Get-ChildItem $_.PSPath -ErrorAction SilentlyContinue } |
    Where-Object { $_.PSChildName -like '* CLI' } |
    ForEach-Object { Write-Host "eigenaarssleutel $($_.Name): PathEntry=$($_.GetValue('PathEntry'))" }
}
function Test-OnUserPath($dir) { @((Get-UserPath) -split ';') -contains $dir }

$setup = Get-ChildItem "$env:GITHUB_WORKSPACE/src-tauri/target/release/bundle/nsis/*-setup.exe" | Select-Object -First 1
if ($null -eq $setup) { throw "geen *-setup.exe gebouwd" }

function Install-Silently {
  $p = Start-Process -FilePath $setup.FullName -ArgumentList '/S' -Wait -PassThru
  if ($p.ExitCode -ne 0) { throw "stil installeren faalde (exit $($p.ExitCode))" }
  $keys = @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
            'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*')
  $entry = Get-ItemProperty $keys -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName -like 'Open Planner Studio*' } | Select-Object -First 1
  if ($null -eq $entry) { throw "geen Uninstall-sleutel na installeren" }
  $entry.UninstallString.Trim('"')
}

function Uninstall-Silently($uninst) {
  $u = Start-Process -FilePath $uninst -ArgumentList '/S', "_?=$(Split-Path $uninst)" -Wait -PassThru
  if ($u.ExitCode -ne 0) { throw "stil verwijderen faalde (exit $($u.ExitCode))" }
}

try {
  Assert-Signed 'setup.exe (installer)' $setup.FullName
  Show-PathState 'voor installeren'
  $uninst = Install-Silently
  Show-PathState 'na installeren'
  $dir = Split-Path $uninst
  [void](Check-File 'open-planner-studio.exe (geïnstalleerd)' (Join-Path $dir 'open-planner-studio.exe'))
  $cli = Join-Path $dir 'planner-cli.exe'
  Assert-Signed 'planner-cli.exe (geïnstalleerd)' $cli
  node (Join-Path $PSScriptRoot 'check-planner-cli.mjs') $cli
  if ($LASTEXITCODE -ne 0) { throw "planner-cli.exe houdt zich niet aan het launchercontract" }
  if (-not (Test-OnUserPath $dir)) { throw "de installer zette $dir niet in het gebruikers-PATH" }
  Write-Host "gebruikers-PATH bevat $dir"
  Assert-Signed "$(Split-Path $uninst -Leaf) (uninstaller)" $uninst
  Uninstall-Silently $uninst
  Show-PathState 'na verwijderen'
  if (Test-OnUserPath $dir) { throw "verwijderen liet $dir in het gebruikers-PATH staan" }
  Write-Host "verwijderen haalde $dir uit het gebruikers-PATH"

  if ($PathCases) {
    $before = Get-UserPath
    try {
      $uninst = Install-Silently
      Set-UserPath ((@((Get-UserPath) -split ';') | Where-Object { $_ -ne $dir }) -join ';')
      $uninst = Install-Silently
      if (-not (Test-OnUserPath $dir)) { throw "opnieuw installeren zette $dir niet terug in het PATH nadat de persoon het had weggehaald" }
      Uninstall-Silently $uninst
      if (Test-OnUserPath $dir) { throw "verwijderen liet $dir in het PATH staan na opnieuw installeren" }
      Write-Host "opnieuw installeren zet een weggehaalde PATH-regel terug, en verwijderen haalt hem weg"

      Set-UserPath "$before;$dir"
      Uninstall-Silently (Install-Silently)
      if (-not (Test-OnUserPath $dir)) { throw "verwijderen haalde $dir uit het PATH terwijl de persoon het er zelf in had gezet" }
      Write-Host "een PATH-regel die de persoon zelf had, blijft na verwijderen staan"

      $long = (@($before) + (1..60 | ForEach-Object { "C:\ops-path-check\folder-$_" })) -join ';'
      Set-UserPath $long
      $uninst = Install-Silently
      if ((Get-UserPath) -ne $long) { throw "de installer veranderde een PATH van $($long.Length) tekens die hij niet heel kon lezen" }
      Uninstall-Silently $uninst
      if ((Get-UserPath) -ne $long) { throw "verwijderen veranderde een PATH van $($long.Length) tekens die het niet heel kon lezen" }
      Write-Host "een PATH van $($long.Length) tekens blijft onaangeroerd"
    } finally {
      Set-UserPath $before
    }
  }
} finally {
  Write-Summary
}
if ($script:fails -gt 0) { throw "$($script:fails) bestand(en) zonder geldige Authenticode-handtekening met tijdstempel" }
