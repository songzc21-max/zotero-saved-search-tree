param([string]$Zotero = 'C:\Program Files\Zotero\zotero.exe')
$ErrorActionPreference = 'Stop'
$work = python "$PSScriptRoot\prepare.py"
if ($LASTEXITCODE -ne 0) { throw 'Profile preparation failed' }
Write-Output $work
foreach ($phase in 1, 2) {
    $arguments = @('-no-remote', '-offline', '-profile', ('"' + $work + '\profile"'),
        '-datadir', ('"' + $work + '\data"'), '-ZoteroDebugText')
    $process = Start-Process -FilePath $Zotero -ArgumentList $arguments -PassThru -WindowStyle Hidden -RedirectStandardOutput "$work\out$phase.log" -RedirectStandardError "$work\err$phase.log"
    Write-Output "Test phase $phase PID $($process.Id)"
    $resultPath = "$work\data\result$phase.txt"
    for ($attempt = 0; $attempt -lt 90; $attempt++) {
        if (Test-Path -LiteralPath $resultPath) { break }
        Start-Sleep -Milliseconds 500
    }
    if (!(Test-Path -LiteralPath $resultPath)) {
        Get-CimInstance Win32_Process -Filter "Name='zotero.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains("$work\profile") } | ForEach-Object {
            (Get-Process -Id $_.ProcessId).CloseMainWindow()
        }
        throw "Timeout. See $work\out$phase.log"
    }
    $result = Get-Content -LiteralPath $resultPath -Raw
    Write-Output $result
    Start-Sleep -Seconds 3
    if (!$result.StartsWith('PASS')) { throw "Integration test failed" }
}
